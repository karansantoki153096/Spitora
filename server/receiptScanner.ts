import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { CurrencyCode, ExpenseCategory } from '../src/types/trip.ts';
import { suggestExpenseCategory } from '../src/utils/categorySuggest.ts';
import { isValidIsoDate } from '../src/utils/dates.ts';
import { roundAmount, SUPPORTED_CURRENCIES } from '../src/utils/ledger.ts';
import {
  MAX_EXPENSE_DESC_LENGTH,
  MAX_MONEY_AMOUNT,
  MAX_NOTES_LENGTH,
} from '../src/utils/validation.ts';

/**
 * Default Gemini model for multimodal receipt extraction.
 * Uses Gemini 4 Neon (`gemini-4-neon`).
 * Override via `GEMINI_RECEIPT_MODEL` (or `RECEIPT_SCAN_MODEL`) in server env.
 */
export const DEFAULT_RECEIPT_SCAN_MODEL = 'gemini-4-neon';
export const RECEIPT_SCAN_MODEL = DEFAULT_RECEIPT_SCAN_MODEL;

const MODEL_ID_RE = /^[a-z0-9][a-z0-9._-]{1,127}$/i;

const VALID_CURRENCIES = new Set<CurrencyCode>(SUPPORTED_CURRENCIES);
const VALID_CATEGORIES: ExpenseCategory[] = [
  'Stay',
  'Food & Drinks',
  'Transport',
  'Activities',
  'Shopping',
  'Other',
];
const VALID_CATEGORY_SET = new Set<ExpenseCategory>(VALID_CATEGORIES);

const MAX_RECEIPT_IMAGE_BYTES = 4 * 1024 * 1024;
const DATA_URL_RE = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i;

export interface ScannedReceipt {
  amount: number | null;
  description: string;
  category: ExpenseCategory;
  categoryReason?: string | null;
  date: string | null;
  notes: string | null;
}

export interface ReceiptScanErrorLog {
  model: string;
  status: number | null;
  code: string | null;
  message: string;
}

export class ReceiptScanConfigError extends Error {
  readonly status = 503;
  constructor(message: string) {
    super(message);
    this.name = 'ReceiptScanConfigError';
  }
}

export class ReceiptScanUpstreamError extends Error {
  readonly status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = 'ReceiptScanUpstreamError';
    this.status = status;
  }
}

/**
 * Resolves the Gemini model ID from `GEMINI_RECEIPT_MODEL` (or fallback
 * `RECEIPT_SCAN_MODEL`), defaulting to `DEFAULT_RECEIPT_SCAN_MODEL` when unset.
 */
export function resolveReceiptScanModel(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env
): string {
  const raw =
    env.GEMINI_RECEIPT_MODEL?.trim() ||
    env.RECEIPT_SCAN_MODEL?.trim() ||
    '';
  if (!raw) {
    return DEFAULT_RECEIPT_SCAN_MODEL;
  }
  const normalized = raw.replace(/^models\//i, '').trim();
  if (!MODEL_ID_RE.test(normalized)) {
    throw new ReceiptScanConfigError(
      'AI receipt scanner model configuration (GEMINI_RECEIPT_MODEL) is invalid.'
    );
  }
  return normalized;
}

/**
 * `thinkingConfig.thinkingLevel` is supported on Gemini 3 and Gemini 4 models.
 * Omit it when an operator overrides `GEMINI_RECEIPT_MODEL` to another family.
 */
export function supportsThinkingLevel(model: string): boolean {
  return /^gemini-(?:3|4)(?:\b|[.-])/i.test(model);
}

function sanitizeLogMessage(text: string): string {
  return text
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED_API_KEY]')
    .replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

export function formatUpstreamGeminiError(
  err: unknown,
  model: string
): ReceiptScanErrorLog {
  const errObj =
    err && typeof err === 'object' ? (err as Record<string, unknown>) : null;
  const nestedError =
    errObj?.error && typeof errObj.error === 'object'
      ? (errObj.error as Record<string, unknown>)
      : null;

  const status =
    typeof errObj?.status === 'number'
      ? errObj.status
      : typeof nestedError?.code === 'number'
      ? nestedError.code
      : null;

  const code =
    typeof errObj?.code === 'string'
      ? errObj.code
      : typeof nestedError?.status === 'string'
      ? nestedError.status
      : typeof errObj?.name === 'string' && errObj.name !== 'Error'
      ? errObj.name
      : null;

  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof nestedError?.message === 'string'
      ? nestedError.message
      : String(err);

  return {
    model,
    status,
    code,
    message: sanitizeLogMessage(rawMessage),
  };
}

export function parseReceiptImageDataUrl(
  raw: unknown
):
  | { valid: true; mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; base64Data: string }
  | { valid: false; error: string } {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { valid: false, error: 'Please attach a receipt photo to scan.' };
  }
  const match = raw.trim().match(DATA_URL_RE);
  if (!match) {
    return {
      valid: false,
      error: 'Receipt image must be a valid JPG, PNG, or WebP photo.',
    };
  }
  const rawMime = match[1].toLowerCase();
  const mimeType: 'image/jpeg' | 'image/png' | 'image/webp' =
    rawMime === 'image/jpg' ? 'image/jpeg' : (rawMime as 'image/jpeg' | 'image/png' | 'image/webp');
  const base64Data = match[2].replace(/\s+/g, '');
  if (!base64Data) {
    return { valid: false, error: 'Receipt image data is empty.' };
  }
  const buffer = Buffer.from(base64Data, 'base64');
  if (buffer.length === 0) {
    return { valid: false, error: 'Receipt image data is empty.' };
  }
  if (buffer.length > MAX_RECEIPT_IMAGE_BYTES) {
    return {
      valid: false,
      error: 'Receipt image must be under 4 MB after compression.',
    };
  }
  return { valid: true, mimeType, base64Data };
}

export function mapReceiptCategory(raw: unknown): ExpenseCategory {
  if (typeof raw !== 'string') return 'Other';
  const clean = raw.trim();
  if (VALID_CATEGORY_SET.has(clean as ExpenseCategory)) {
    return clean as ExpenseCategory;
  }
  const lower = clean.toLowerCase();
  if (/(hotel|stay|lodg|airbnb|hostel|resort|motel|room)/.test(lower)) {
    return 'Stay';
  }
  if (/(food|drink|dining|restaurant|cafe|coffee|bar|meal|grocer|lunch|dinner|breakfast)/.test(lower)) {
    return 'Food & Drinks';
  }
  if (/(transport|taxi|uber|lyft|flight|train|bus|fuel|gas|parking|toll|metro|subway)/.test(lower)) {
    return 'Transport';
  }
  if (/(activit|ticket|museum|tour|park|cinema|movie|concert|show|excursion)/.test(lower)) {
    return 'Activities';
  }
  if (/(shop|store|mall|retail|cloth|souvenir|pharmacy|market)/.test(lower)) {
    return 'Shopping';
  }
  return 'Other';
}

export function normalizeScannedReceipt(
  raw: unknown,
  currency: CurrencyCode
): ScannedReceipt {
  const safeCurrency: CurrencyCode = VALID_CURRENCIES.has(currency) ? currency : 'USD';
  const obj =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  let amount: number | null = null;
  if (typeof obj.amount === 'number' && Number.isFinite(obj.amount)) {
    if (obj.amount > 0 && obj.amount <= MAX_MONEY_AMOUNT) {
      const rounded = roundAmount(obj.amount, safeCurrency);
      if (rounded > 0) amount = rounded;
    }
  } else if (typeof obj.amount === 'string') {
    const cleaned = obj.amount.replace(/[^0-9.]/g, '');
    const parsed = Number.parseFloat(cleaned);
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= MAX_MONEY_AMOUNT) {
      const rounded = roundAmount(parsed, safeCurrency);
      if (rounded > 0) amount = rounded;
    }
  }

  const rawDesc = typeof obj.description === 'string' ? obj.description.trim() : '';
  const description = rawDesc.replace(/\s+/g, ' ').slice(0, MAX_EXPENSE_DESC_LENGTH);

  const rawNotes = typeof obj.notes === 'string' ? obj.notes.trim() : '';
  const notes = rawNotes
    ? rawNotes.replace(/\s+/g, ' ').slice(0, MAX_NOTES_LENGTH)
    : null;

  let category = mapReceiptCategory(obj.category);
  let categoryReason: string | null = null;
  const keywordSuggestion = suggestExpenseCategory(description, notes);
  if (category === 'Other' && keywordSuggestion) {
    category = keywordSuggestion.category;
    categoryReason = `Matched "${keywordSuggestion.matchedKeyword}" on receipt`;
  } else if (keywordSuggestion && keywordSuggestion.category === category) {
    categoryReason = `Matched "${keywordSuggestion.matchedKeyword}" on receipt`;
  }

  let date: string | null = null;
  if (typeof obj.date === 'string') {
    const trimmed = obj.date.trim();
    if (isValidIsoDate(trimmed)) {
      date = trimmed;
    }
  }

  return {
    amount,
    description,
    category,
    ...(categoryReason ? { categoryReason } : {}),
    date,
    notes,
  };
}

let cachedClient: GoogleGenAI | null = null;
let cachedKey = '';

function getGeminiClient(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env
): GoogleGenAI {
  const apiKey = env.GEMINI_API_KEY?.trim() || '';
  if (!apiKey) {
    throw new ReceiptScanConfigError(
      'AI receipt scanning is not configured on this server yet.'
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

export interface ReceiptScanClient {
  models: {
    generateContent(
      params: Parameters<GoogleGenAI['models']['generateContent']>[0]
    ): Promise<{ text?: string }>;
  };
}

export async function scanReceiptWithGemini(params: {
  imageDataUrl: string;
  currency: CurrencyCode;
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>;
  client?: ReceiptScanClient;
  onError?: (details: ReceiptScanErrorLog) => void;
}): Promise<ScannedReceipt> {
  const parsedImage = parseReceiptImageDataUrl(params.imageDataUrl);
  if (!parsedImage.valid) {
    throw new ReceiptScanUpstreamError(parsedImage.error, 400);
  }

  const env = params.env ?? process.env;
  const model = resolveReceiptScanModel(env);
  const ai = params.client ?? getGeminiClient(env);
  const safeCurrency: CurrencyCode = VALID_CURRENCIES.has(params.currency)
    ? params.currency
    : 'USD';

  const logUpstreamError = (err: unknown): ReceiptScanErrorLog => {
    const details = formatUpstreamGeminiError(err, model);
    if (params.onError) {
      params.onError(details);
    } else if (env.SETTLETRIP_QUIET_LOGS !== 'true') {
      console.error('[SettleTrip] Gemini receipt scan upstream error:', details);
    }
    return details;
  };

  try {
    const response = await ai.models.generateContent({
      model,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: parsedImage.mimeType,
              data: parsedImage.base64Data,
            },
          },
          {
            text: `Extract the bill or receipt details for a group trip expense tracker (trip currency: ${safeCurrency}). Return the final grand total paid (including tax/tip if printed), a short concise description (merchant name and/or meal/item type, max 60 chars), the best matching category from [Stay, Food & Drinks, Transport, Activities, Shopping, Other], the purchase date in YYYY-MM-DD format if clearly printed, and an optional short note (e.g. receipt currency if different or key items). If a field is not legible on the receipt, omit it.`,
          },
        ],
      },
      config: {
        systemInstruction:
          'You are an accurate receipt and bill OCR extraction engine for a travel expense app. Only extract details visible on the image. Never invent amounts or dates that are not visible.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            amount: {
              type: Type.NUMBER,
              description:
                'Final grand total paid as a positive decimal number without currency symbols.',
            },
            description: {
              type: Type.STRING,
              description:
                'Short concise description such as merchant name or expense title (e.g. "Blue Bottle Coffee", "Airport Taxi").',
            },
            category: {
              type: Type.STRING,
              description:
                'Must be one of: Stay, Food & Drinks, Transport, Activities, Shopping, Other.',
            },
            date: {
              type: Type.STRING,
              description:
                'Transaction date strictly formatted as YYYY-MM-DD if clearly legible on the receipt.',
            },
            notes: {
              type: Type.STRING,
              description:
                'Optional brief note mentioning receipt currency if different or a short summary of items.',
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
        'Could not read text from this receipt photo. Please try a clearer photo.',
        422
      );
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      const cleanedJson = rawText
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      parsedJson = JSON.parse(cleanedJson);
    }

    const receipt = normalizeScannedReceipt(parsedJson, safeCurrency);
    if (!receipt.amount && !receipt.description) {
      throw new ReceiptScanUpstreamError(
        'Could not detect a clear total or merchant on this image. Please try a sharper receipt photo.',
        422
      );
    }
    return receipt;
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
        `AI receipt scanning model "${model}" is unavailable. Update GEMINI_RECEIPT_MODEL on the server or enter the details manually.`,
        503
      );
    }
    if (status === 429 || /RESOURCE_EXHAUSTED/i.test(msg)) {
      throw new ReceiptScanUpstreamError(
        'AI receipt scanner is temporarily busy (rate limit reached). Please try again shortly.',
        429
      );
    }
    if (
      status === 401 ||
      status === 403 ||
      /API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)
    ) {
      throw new ReceiptScanUpstreamError(
        'AI receipt scanning could not authenticate with the Gemini API. Please check the server API key configuration.',
        503
      );
    }
    throw new ReceiptScanUpstreamError(
      'Unable to scan this receipt right now. Please try again or enter the details manually.',
      502
    );
  }
}
