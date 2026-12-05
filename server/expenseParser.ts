import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  CurrencyCode,
  ExpenseCategory,
  SplitMode,
} from '../src/types/trip.ts';
import { suggestExpenseCategory } from '../src/utils/categorySuggest.ts';
import { isValidIsoDate } from '../src/utils/dates.ts';
import {
  isSupportedCurrency,
  roundAmount,
  SUPPORTED_CURRENCIES,
} from '../src/utils/ledger.ts';
import {
  MAX_EXPENSE_DESC_LENGTH,
  MAX_MONEY_AMOUNT,
  MAX_NOTES_LENGTH,
} from '../src/utils/validation.ts';
import {
  DEFAULT_RECEIPT_SCAN_MODEL,
  formatUpstreamGeminiError,
  mapReceiptCategory,
  ReceiptScanConfigError,
  ReceiptScanUpstreamError,
  supportsThinkingLevel,
  type ReceiptScanClient,
  type ReceiptScanErrorLog,
} from './receiptScanner.ts';

export const MAX_NL_EXPENSE_INPUT_LENGTH = 500;

export interface NaturalLanguageMemberInput {
  id: string;
  name: string;
}

export interface ParsedNaturalExpense {
  description: string;
  amount: number | null;
  currency: CurrencyCode;
  category: ExpenseCategory;
  paidByMemberId: string | null;
  participantIds: string[];
  excludePayer: boolean;
  splitMode: Extract<SplitMode, 'equal' | 'shares' | 'exact' | 'percentage'>;
  sharesByMember?: Record<string, number>;
  exactAmounts?: Record<string, number>;
  percentages?: Record<string, number>;
  date: string | null;
  notes: string | null;
}

const VALID_CURRENCIES = new Set<CurrencyCode>(SUPPORTED_CURRENCIES);
const MODEL_ID_RE = /^[a-z0-9][a-z0-9._-]{1,127}$/i;

export const DEFAULT_EXPENSE_PARSE_MODEL = DEFAULT_RECEIPT_SCAN_MODEL;

export function resolveExpenseParseModel(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env
): string {
  const raw = env.GEMINI_EXPENSE_MODEL?.trim() || '';
  if (!raw) {
    return DEFAULT_EXPENSE_PARSE_MODEL;
  }
  const normalized = raw.replace(/^models\//i, '').trim();
  if (!MODEL_ID_RE.test(normalized)) {
    throw new ReceiptScanConfigError(
      'AI natural-language expense parser model configuration (GEMINI_EXPENSE_MODEL) is invalid.'
    );
  }
  return normalized;
}

let cachedClient: GoogleGenAI | null = null;
let cachedKey = '';

function getGeminiClient(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env
): GoogleGenAI {
  const apiKey = env.GEMINI_API_KEY?.trim() || '';
  if (!apiKey) {
    throw new ReceiptScanConfigError(
      'AI natural-language expense entry is not configured on this server yet.'
    );
  }
  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedKey = apiKey;
  }
  return cachedClient;
}

/**
 * Matches a spoken/typed member reference ("Raj", "me", "dev", "Ami P.") to a trip member ID.
 */
export function matchMemberReference(
  rawRef: string,
  members: NaturalLanguageMemberInput[],
  currentMemberId?: string | null
): string | null {
  const clean = rawRef.trim().toLowerCase();
  if (!clean) return null;

  if (
    currentMemberId &&
    (clean === 'me' || clean === 'myself' || clean === 'i' || clean === 'self')
  ) {
    return members.some((m) => m.id === currentMemberId) ? currentMemberId : null;
  }

  // Exact ID match
  const byId = members.find((m) => m.id.toLowerCase() === clean);
  if (byId) return byId.id;

  // Exact full name match
  const byFull = members.find((m) => m.name.trim().toLowerCase() === clean);
  if (byFull) return byFull.id;

  // First name exact match
  const byFirst = members.find(
    (m) => m.name.trim().toLowerCase().split(/\s+/)[0] === clean
  );
  if (byFirst) return byFirst.id;

  // Prefix / substring match (only if >= 2 chars)
  if (clean.length >= 2) {
    const byPrefix = members.find((m) =>
      m.name.trim().toLowerCase().startsWith(clean)
    );
    if (byPrefix) return byPrefix.id;

    const byContains = members.find((m) =>
      m.name.trim().toLowerCase().includes(clean)
    );
    if (byContains) return byContains.id;
  }

  return null;
}

export function normalizeParsedNaturalExpense(params: {
  raw: unknown;
  defaultCurrency: CurrencyCode;
  members: NaturalLanguageMemberInput[];
  currentMemberId?: string | null;
  originalText: string;
}): ParsedNaturalExpense {
  const safeDefaultCurrency: CurrencyCode = VALID_CURRENCIES.has(params.defaultCurrency)
    ? params.defaultCurrency
    : 'USD';
  const obj =
    params.raw && typeof params.raw === 'object' && !Array.isArray(params.raw)
      ? (params.raw as Record<string, unknown>)
      : {};

  const rawCurrency =
    typeof obj.currency === 'string' ? obj.currency.trim().toUpperCase() : '';
  const currency: CurrencyCode = isSupportedCurrency(rawCurrency)
    ? rawCurrency
    : safeDefaultCurrency;

  let amount: number | null = null;
  if (typeof obj.amount === 'number' && Number.isFinite(obj.amount)) {
    if (obj.amount > 0 && obj.amount <= MAX_MONEY_AMOUNT) {
      const rounded = roundAmount(obj.amount, currency);
      if (rounded > 0) amount = rounded;
    }
  } else if (typeof obj.amount === 'string') {
    const cleaned = obj.amount.replace(/[^0-9.]/g, '');
    const parsed = Number.parseFloat(cleaned);
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= MAX_MONEY_AMOUNT) {
      const rounded = roundAmount(parsed, currency);
      if (rounded > 0) amount = rounded;
    }
  }

  const rawDesc =
    typeof obj.description === 'string' ? obj.description.trim() : '';
  const description = rawDesc
    .replace(/\s+/g, ' ')
    .slice(0, MAX_EXPENSE_DESC_LENGTH);

  const rawNotes = typeof obj.notes === 'string' ? obj.notes.trim() : '';
  const notes = rawNotes
    ? rawNotes.replace(/\s+/g, ' ').slice(0, MAX_NOTES_LENGTH)
    : null;

  let category = mapReceiptCategory(obj.category);
  if (category === 'Other') {
    const suggested = suggestExpenseCategory(description || params.originalText, notes);
    if (suggested) {
      category = suggested.category;
    }
  }

  const paidByRef = typeof obj.paidBy === 'string' ? obj.paidBy : '';
  const paidByMemberId = matchMemberReference(
    paidByRef,
    params.members,
    params.currentMemberId
  );

  const excludePayer = Boolean(obj.excludePayer);
  const allMemberIds = params.members.map((m) => m.id);
  const matchedParticipants: string[] = [];
  const seenParticipants = new Set<string>();

  if (Array.isArray(obj.participants)) {
    for (const ref of obj.participants) {
      if (typeof ref !== 'string') continue;
      const lower = ref.trim().toLowerCase();
      if (lower === 'all' || lower === 'everyone' || lower === 'everybody') {
        for (const id of allMemberIds) {
          if (!seenParticipants.has(id)) {
            seenParticipants.add(id);
            matchedParticipants.push(id);
          }
        }
        continue;
      }
      const matchedId = matchMemberReference(
        ref,
        params.members,
        params.currentMemberId
      );
      if (matchedId && !seenParticipants.has(matchedId)) {
        seenParticipants.add(matchedId);
        matchedParticipants.push(matchedId);
      }
    }
  }

  // Handle explicit exclusions like "exclude me" or "everyone except Raj"
  const excludedIds = new Set<string>();
  if (Array.isArray(obj.excludedParticipants)) {
    for (const ref of obj.excludedParticipants) {
      if (typeof ref !== 'string') continue;
      const matchedId = matchMemberReference(
        ref,
        params.members,
        params.currentMemberId
      );
      if (matchedId) excludedIds.add(matchedId);
    }
  }
  if (excludePayer && paidByMemberId) {
    excludedIds.add(paidByMemberId);
  }

  let participantIds =
    matchedParticipants.length > 0 ? matchedParticipants : [...allMemberIds];

  // If the user explicitly listed "split with Ami and Dev" AND paidBy Raj without excluding Raj,
  // Gemini usually returns Raj + Ami + Dev. Apply exclusions cleanly.
  if (excludedIds.size > 0) {
    const afterExclude = participantIds.filter((id) => !excludedIds.has(id));
    if (afterExclude.length > 0) {
      participantIds = afterExclude;
    }
  }

  // Optional split mode + weights/shares
  const rawSplitMode =
    typeof obj.splitMode === 'string' ? obj.splitMode.trim().toLowerCase() : 'equal';
  let splitMode: ParsedNaturalExpense['splitMode'] = 'equal';
  if (
    rawSplitMode === 'shares' ||
    rawSplitMode === 'exact' ||
    rawSplitMode === 'percentage'
  ) {
    splitMode = rawSplitMode;
  }

  let sharesByMember: Record<string, number> | undefined;
  let exactAmounts: Record<string, number> | undefined;
  let percentages: Record<string, number> | undefined;

  if (Array.isArray(obj.customSplits) && obj.customSplits.length > 0) {
    const map: Record<string, number> = {};
    for (const entry of obj.customSplits) {
      if (!entry || typeof entry !== 'object') continue;
      const rec = entry as Record<string, unknown>;
      const memberRef = typeof rec.member === 'string' ? rec.member : '';
      const val = Number(rec.value);
      const memberId = matchMemberReference(
        memberRef,
        params.members,
        params.currentMemberId
      );
      if (memberId && Number.isFinite(val) && val >= 0) {
        map[memberId] = val;
        if (!participantIds.includes(memberId)) {
          participantIds.push(memberId);
        }
      }
    }
    if (Object.keys(map).length > 0) {
      if (splitMode === 'shares') sharesByMember = map;
      else if (splitMode === 'exact') exactAmounts = map;
      else if (splitMode === 'percentage') percentages = map;
    }
  }

  let date: string | null = null;
  if (typeof obj.date === 'string' && isValidIsoDate(obj.date.trim())) {
    date = obj.date.trim();
  }

  return {
    description,
    amount,
    currency,
    category,
    paidByMemberId,
    participantIds,
    excludePayer,
    splitMode,
    ...(sharesByMember ? { sharesByMember } : {}),
    ...(exactAmounts ? { exactAmounts } : {}),
    ...(percentages ? { percentages } : {}),
    date,
    notes,
  };
}

export async function parseNaturalLanguageExpenseWithGemini(params: {
  text: string;
  currency: CurrencyCode;
  members: NaturalLanguageMemberInput[];
  currentMemberId?: string | null;
  todayDate?: string;
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>;
  client?: ReceiptScanClient;
  onError?: (details: ReceiptScanErrorLog) => void;
}): Promise<ParsedNaturalExpense> {
  const cleanText = params.text.trim();
  if (!cleanText || cleanText.length < 2) {
    throw new ReceiptScanUpstreamError(
      'Please enter or dictate an expense phrase to parse.',
      400
    );
  }
  if (cleanText.length > MAX_NL_EXPENSE_INPUT_LENGTH) {
    throw new ReceiptScanUpstreamError(
      `Expense prompt must be at most ${MAX_NL_EXPENSE_INPUT_LENGTH} characters.`,
      400
    );
  }

  const env = params.env ?? process.env;
  const model = resolveExpenseParseModel(env);
  const ai = params.client ?? getGeminiClient(env);
  const safeCurrency: CurrencyCode = VALID_CURRENCIES.has(params.currency)
    ? params.currency
    : 'USD';

  const memberNamesList =
    params.members.length > 0
      ? params.members.map((m) => m.name).join(', ')
      : 'None';
  const currentMemberName = params.currentMemberId
    ? params.members.find((m) => m.id === params.currentMemberId)?.name ?? null
    : null;
  const todayIso =
    params.todayDate && isValidIsoDate(params.todayDate)
      ? params.todayDate
      : new Date().toISOString().slice(0, 10);

  const logUpstreamError = (err: unknown): ReceiptScanErrorLog => {
    const details = formatUpstreamGeminiError(err, model);
    if (params.onError) {
      params.onError(details);
    } else if (env.SETTLETRIP_QUIET_LOGS !== 'true') {
      console.error('[SettleTrip] Gemini NL expense parse upstream error:', details);
    }
    return details;
  };

  try {
    const response = await ai.models.generateContent({
      model,
      contents: `Parse this natural-language trip expense into structured fields.
Input: "${cleanText}"
Trip default currency: ${safeCurrency}
Today's date: ${todayIso}
Trip members: ${memberNamesList}
Current signed-in member ("me" / "I"): ${currentMemberName ?? 'Unknown'}

Rules:
- Extract a concise title/description (e.g. "Dinner", "Airport Uber", "Beach Shack Drinks").
- Extract the total numeric amount.
- Detect currency if explicitly mentioned (e.g., INR/Rs/₹, USD/$, EUR/€, GBP/£, JPY/¥, THB/฿, AED, CAD, AUD, SGD, CHF); otherwise use ${safeCurrency}.
- Pick the best category from: Stay, Food & Drinks, Transport, Activities, Shopping, Other.
- Identify "paidBy" from the trip members list (match names like "Raj" to the exact trip member name).
- Identify "participants": if the user says "paid by Raj, split with Ami and Dev", include Raj, Ami, and Dev unless they say "for Ami and Dev only" / "exclude me" / "exclude Raj".
- If the user mentions excluding someone (e.g. "exclude me", "without Dev"), list them in "excludedParticipants".
- If the user mentions shares/ratios (e.g. "2 shares for Raj, 1 for Ami"), set splitMode="shares" and populate customSplits.
- If the user mentions relative dates ("yesterday", "today"), resolve to YYYY-MM-DD relative to ${todayIso}.`,
      config: {
        systemInstruction:
          'You are a precise structured expense parser for a group travel expense app. Return clean JSON matching the schema. Never invent amounts that were not stated.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            description: {
              type: Type.STRING,
              description: 'Concise expense title (e.g. "Dinner", "Scooty Rental").',
            },
            amount: {
              type: Type.NUMBER,
              description: 'Positive numeric total amount without currency symbol.',
            },
            currency: {
              type: Type.STRING,
              description: '3-letter ISO currency code (e.g. INR, USD, EUR).',
            },
            category: {
              type: Type.STRING,
              description:
                'Must be one of: Stay, Food & Drinks, Transport, Activities, Shopping, Other.',
            },
            paidBy: {
              type: Type.STRING,
              description: 'Name of the member who paid, matching the trip members list.',
            },
            participants: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Names of members sharing this expense.',
            },
            excludedParticipants: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Names of members explicitly excluded from this expense.',
            },
            excludePayer: {
              type: Type.BOOLEAN,
              description: 'True only if the payer explicitly paid solely for others.',
            },
            splitMode: {
              type: Type.STRING,
              description: 'One of: equal, shares, exact, percentage.',
            },
            customSplits: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  member: { type: Type.STRING },
                  value: { type: Type.NUMBER },
                },
              },
              description: 'Optional per-member share ratio, exact amount, or percentage.',
            },
            date: {
              type: Type.STRING,
              description: 'Optional expense date formatted as YYYY-MM-DD.',
            },
            notes: {
              type: Type.STRING,
              description: 'Optional brief note extracted from the phrase.',
            },
          },
          required: ['description', 'category'],
        },
        ...(supportsThinkingLevel(model)
          ? {
              thinkingConfig: {
                thinkingLevel: ThinkingLevel.LOW,
              },
            }
          : {}),
      },
    });

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      throw new ReceiptScanUpstreamError(
        'Could not understand that expense phrase. Try including an item and amount like "Dinner 1800 paid by Raj".',
        422
      );
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      const cleaned = rawText
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      parsedJson = JSON.parse(cleaned);
    }

    const parsed = normalizeParsedNaturalExpense({
      raw: parsedJson,
      defaultCurrency: safeCurrency,
      members: params.members,
      currentMemberId: params.currentMemberId,
      originalText: cleanText,
    });

    if (!parsed.description && !parsed.amount) {
      throw new ReceiptScanUpstreamError(
        'Could not extract an expense title or amount from that text.',
        422
      );
    }

    return parsed;
  } catch (err) {
    if (
      err instanceof ReceiptScanConfigError ||
      err instanceof ReceiptScanUpstreamError
    ) {
      throw err;
    }

    const details = logUpstreamError(err);
    const status = details.status ?? 502;
    const msg = details.message;

    if (
      status === 404 ||
      /NOT_FOUND|model.*not found|not supported for generateContent/i.test(msg)
    ) {
      throw new ReceiptScanUpstreamError(
        `AI expense parser model "${model}" is unavailable. Update GEMINI_EXPENSE_MODEL on the server or fill in the fields manually.`,
        503
      );
    }
    if (status === 429 || /RESOURCE_EXHAUSTED/i.test(msg)) {
      throw new ReceiptScanUpstreamError(
        'AI expense parser is temporarily busy (rate limit reached). Please try again shortly.',
        429
      );
    }
    if (
      status === 401 ||
      status === 403 ||
      /API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)
    ) {
      throw new ReceiptScanUpstreamError(
        'AI expense parser could not authenticate with the Gemini API. Please check the server API key configuration.',
        503
      );
    }
    throw new ReceiptScanUpstreamError(
      'Unable to parse this expense right now. Please try again or fill in the fields below.',
      502
    );
  }
}
