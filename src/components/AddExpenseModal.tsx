import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowRightLeft,
  CalendarClock,
  Camera,
  Check,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Mic,
  MicOff,
  Navigation,
  RefreshCw,
  Repeat,
  Sparkles,
  Upload,
  UserMinus,
  Wand2,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import type {
  CurrencyCode,
  ExchangeRateSource,
  Expense,
  ExpenseCategory,
  ItemizedExtrasSplit,
  Member,
  RecurrenceFrequency,
  SplitMode,
  Trip,
  WeightedSplitKind,
} from '../types/trip.ts';
import { apiFetch, parseJsonSafe } from '../utils/api.ts';
import { previewExpenseBudgetImpact } from '../utils/budget.ts';
import { suggestExpenseCategory } from '../utils/categorySuggest.ts';
import { QUICK_LOCATION_PRESETS } from '../utils/expenseTimeline.ts';
import {
  compressReceiptAttachmentCanvas,
  compressReceiptAttachmentFile,
  compressReceiptCanvas,
  compressReceiptFile,
} from '../utils/image.ts';
import { computeItemizedBill } from '../utils/itemized.ts';
import {
  CURRENCY_META,
  SUPPORTED_CURRENCIES,
  computeEqualShares,
  computeWeightedShares,
  convertExpenseAmount,
  convertSharesToTripCurrency,
  formatCurrencyOption,
  formatExchangeRate,
  formatMoney,
  getDecimals,
  getSuggestedExchangeRate,
  MAX_EXCHANGE_RATE,
  MAX_LEDGER_AMOUNT,
  roundAmount,
  roundExchangeRate,
  validateAndBuildShares,
} from '../utils/ledger.ts';
import {
  addDaysToIsoDate,
  diffIsoDays,
  getLocalDateString,
  isValidIsoDate,
} from '../utils/dates.ts';
import {
  enumerateRecurringDates,
  MAX_RECURRING_SPAN_DAYS,
  RECURRENCE_FREQUENCY_META,
} from '../utils/recurring.ts';
import {
  MAX_EXPENSE_DESC_LENGTH,
  MAX_NOTES_LENGTH,
} from '../utils/validation.ts';
import { ItemizedBillEditor, type DraftLineItem } from './ItemizedBillEditor.tsx';
import { Modal } from './Modal.tsx';

export interface RecurringExpenseDraftConfig {
  frequency: RecurrenceFrequency;
  endDate: string;
  postAllNow: boolean;
}

interface AddExpenseModalProps {
  open: boolean;
  trip?: Trip;
  members: Member[];
  currency: CurrencyCode;
  currentUserId?: string;
  editingExpense: Expense | null;
  onClose: () => void;
  onSave: (expense: Expense, recurring?: RecurringExpenseDraftConfig) => void;
}

const CATEGORIES: ExpenseCategory[] = [
  'Food & Drinks',
  'Stay',
  'Transport',
  'Activities',
  'Shopping',
  'Other',
];

function createExpenseId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `exp_${crypto.randomUUID()}`;
  }
  return `exp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function createLineItemId(): string {
  return `item_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function AddExpenseModal({
  open,
  trip,
  members,
  currency,
  currentUserId,
  editingExpense,
  onClose,
  onSave,
}: AddExpenseModalProps) {
  const [draftExpenseId, setDraftExpenseId] = useState<string>(() => createExpenseId());
  const [description, setDescription] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [expenseCurrency, setExpenseCurrency] = useState<CurrencyCode>(currency);
  const [exchangeRateInput, setExchangeRateInput] = useState('1');
  const [rateSource, setRateSource] = useState<ExchangeRateSource>('auto');
  const [rateDate, setRateDate] = useState(() => getLocalDateString());
  const [fetchingRate, setFetchingRate] = useState(false);
  const [rateError, setRateError] = useState<string | null>(null);
  const [category, setCategory] = useState<ExpenseCategory>('Food & Drinks');
  const [categoryManuallyPicked, setCategoryManuallyPicked] = useState(false);
  const [paidByMemberId, setPaidByMemberId] = useState('');
  const [splitMode, setSplitMode] = useState<SplitMode>('equal');
  const [participantIds, setParticipantIds] = useState<string[]>([]);
  const [exactAmounts, setExactAmounts] = useState<Record<string, string>>({});
  const [percentages, setPercentages] = useState<Record<string, string>>({});
  const [sharesInputs, setSharesInputs] = useState<Record<string, string>>({});
  const [weightedMode, setWeightedMode] = useState<WeightedSplitKind>('nights');
  const [childWeightInput, setChildWeightInput] = useState('0.5');
  const [nightsInputs, setNightsInputs] = useState<Record<string, string>>({});
  const [adultsInputs, setAdultsInputs] = useState<Record<string, string>>({});
  const [childrenInputs, setChildrenInputs] = useState<Record<string, string>>({});
  const [draftItems, setDraftItems] = useState<DraftLineItem[]>([]);
  const [itemizedTaxInput, setItemizedTaxInput] = useState('');
  const [itemizedTipInput, setItemizedTipInput] = useState('');
  const [itemizedExtrasSplit, setItemizedExtrasSplit] =
    useState<ItemizedExtrasSplit>('proportional');
  const [isRecurring, setIsRecurring] = useState(false);
  const [recurrenceFrequency, setRecurrenceFrequency] =
    useState<RecurrenceFrequency>('daily');
  const [recurrenceEndDate, setRecurrenceEndDate] = useState(() =>
    getLocalDateString()
  );
  const [postAllRecurringNow, setPostAllRecurringNow] = useState(false);
  const [date, setDate] = useState(() => getLocalDateString());
  const [notes, setNotes] = useState('');
  const [locationName, setLocationName] = useState('');
  const [locationAddress, setLocationAddress] = useState('');
  const [locationCoords, setLocationCoords] = useState<{ lat: number; lng: number } | null>(
    null
  );
  const [locatingGps, setLocatingGps] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanningReceipt, setScanningReceipt] = useState(false);
  const [receiptPreview, setReceiptPreview] = useState<string | null>(null);
  const [attachedReceiptUrl, setAttachedReceiptUrl] = useState<string | null>(null);
  const [receiptNotice, setReceiptNotice] = useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [nlPrompt, setNlPrompt] = useState('');
  const [parsingNl, setParsingNl] = useState(false);
  const [nlNotice, setNlNotice] = useState<string | null>(null);
  const [nlError, setNlError] = useState<string | null>(null);
  const [listeningVoice, setListeningVoice] = useState(false);
  const wasOpenRef = useRef(false);
  const rateReqSeqRef = useRef(0);
  const errorRef = useRef<HTMLDivElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const attachPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const cameraCaptureInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const speechRecRef = useRef<{ stop: () => void } | null>(null);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraOpen(false);
  }, []);

  const fetchLiveRate = useCallback(
    async (fromCurr: CurrencyCode, toCurr: CurrencyCode, forDate: string) => {
      if (fromCurr === toCurr) {
        rateReqSeqRef.current += 1;
        setExchangeRateInput('1');
        setRateSource('auto');
        setRateDate(forDate);
        setFetchingRate(false);
        setRateError(null);
        return;
      }

      const seq = ++rateReqSeqRef.current;
      const suggested = getSuggestedExchangeRate(fromCurr, toCurr);
      setExchangeRateInput(formatExchangeRate(suggested));
      setRateSource('fallback');
      setRateDate(forDate);
      setFetchingRate(true);
      setRateError(null);

      try {
        const query = new URLSearchParams({
          from: fromCurr,
          to: toCurr,
        });
        if (isValidIsoDate(forDate)) {
          query.set('date', forDate);
        }
        const res = await apiFetch(`/api/fx/rate?${query.toString()}`, {
          method: 'GET',
        });
        const data = await parseJsonSafe<{
          rate?: number;
          source?: ExchangeRateSource;
          date?: string;
          error?: string;
        }>(res);
        if (seq !== rateReqSeqRef.current) return;

        if (
          res.ok &&
          typeof data?.rate === 'number' &&
          Number.isFinite(data.rate) &&
          data.rate > 0
        ) {
          setExchangeRateInput(formatExchangeRate(data.rate));
          setRateSource(data.source === 'auto' ? 'auto' : 'fallback');
          if (data.date && isValidIsoDate(data.date)) {
            setRateDate(data.date);
          }
          setRateError(null);
        } else {
          setRateSource('fallback');
          setRateError('Using reference rate — you can edit it manually.');
        }
      } catch {
        if (seq !== rateReqSeqRef.current) return;
        setRateSource('fallback');
        setRateError('Using offline reference rate — you can edit it manually.');
      } finally {
        if (seq === rateReqSeqRef.current) {
          setFetchingRate(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      rateReqSeqRef.current += 1;
      setError(null);
      setRateError(null);
      setFetchingRate(false);
      setReceiptNotice(editingExpense?.receiptUrl ? 'Receipt photo attached to this expense' : null);
      setReceiptPreview(editingExpense?.receiptUrl ?? null);
      setAttachedReceiptUrl(editingExpense?.receiptUrl ?? null);
      setScanningReceipt(false);
      setNlPrompt('');
      setNlNotice(null);
      setNlError(null);
      setParsingNl(false);
      setListeningVoice(false);
      speechRecRef.current?.stop();
      speechRecRef.current = null;
      stopCameraStream();
      if (editingExpense) {
        const origCurr =
          editingExpense.originalCurrency &&
          editingExpense.originalCurrency !== currency
            ? editingExpense.originalCurrency
            : currency;
        const isOrigForeign = origCurr !== currency;
        const savedRate =
          isOrigForeign &&
          typeof editingExpense.exchangeRate === 'number' &&
          editingExpense.exchangeRate > 0
            ? editingExpense.exchangeRate
            : getSuggestedExchangeRate(origCurr, currency);

        setDescription(editingExpense.description);
        setExpenseCurrency(origCurr);
        setAmountInput(
          String(
            isOrigForeign && typeof editingExpense.originalAmount === 'number'
              ? editingExpense.originalAmount
              : editingExpense.amount
          )
        );
        setExchangeRateInput(isOrigForeign ? formatExchangeRate(savedRate) : '1');
        setRateSource(
          isOrigForeign
            ? editingExpense.exchangeRateSource ?? 'manual'
            : 'auto'
        );
        setRateDate(editingExpense.exchangeRateDate ?? editingExpense.date);
        setCategory(editingExpense.category);
        setCategoryManuallyPicked(true);
        setPaidByMemberId(editingExpense.paidByMemberId);
        setSplitMode(editingExpense.splitMode);
        setParticipantIds(editingExpense.participantIds);
        setDate(editingExpense.date);
        setNotes(editingExpense.notes ?? '');
        setLocationName(editingExpense.location?.name ?? '');
        setLocationAddress(editingExpense.location?.address ?? '');
        setLocationCoords(
          typeof editingExpense.location?.lat === 'number' &&
            typeof editingExpense.location?.lng === 'number'
            ? { lat: editingExpense.location.lat, lng: editingExpense.location.lng }
            : null
        );

        const exactMap: Record<string, string> = {};
        const pctMap: Record<string, string> = {};
        const shMap: Record<string, string> = {};
        const ntMap: Record<string, string> = {};
        const adMap: Record<string, string> = {};
        const chMap: Record<string, string> = {};
        for (const s of editingExpense.shares) {
          if (isOrigForeign) {
            const origShare =
              typeof s.originalAmount === 'number' && Number.isFinite(s.originalAmount)
                ? s.originalAmount
                : roundAmount(s.amount / savedRate, origCurr);
            exactMap[s.memberId] = String(origShare);
          } else {
            exactMap[s.memberId] = String(s.amount);
          }
          if (typeof s.percentage === 'number') {
            pctMap[s.memberId] = String(s.percentage);
          }
          if (typeof s.shares === 'number') {
            shMap[s.memberId] = String(s.shares);
          }
          if (typeof s.nights === 'number') {
            ntMap[s.memberId] = String(s.nights);
          }
          if (typeof s.adults === 'number') {
            adMap[s.memberId] = String(s.adults);
          }
          if (typeof s.children === 'number') {
            chMap[s.memberId] = String(s.children);
          }
        }
        setExactAmounts(exactMap);
        setPercentages(pctMap);
        setSharesInputs(shMap);
        setWeightedMode(editingExpense.weightedMode ?? 'nights');
        setChildWeightInput(
          typeof editingExpense.childWeight === 'number'
            ? String(editingExpense.childWeight)
            : '0.5'
        );
        setNightsInputs(ntMap);
        setAdultsInputs(adMap);
        setChildrenInputs(chMap);

        if (editingExpense.items && editingExpense.items.length > 0) {
          setDraftItems(
            editingExpense.items.map((item) => ({
              id: item.id,
              name: item.name,
              amountInput: String(item.amount),
              claimedByIds: [...item.claimedByIds],
            }))
          );
          setItemizedTaxInput(
            typeof editingExpense.itemizedTax === 'number' &&
              editingExpense.itemizedTax > 0
              ? String(editingExpense.itemizedTax)
              : ''
          );
          setItemizedTipInput(
            typeof editingExpense.itemizedTip === 'number' &&
              editingExpense.itemizedTip > 0
              ? String(editingExpense.itemizedTip)
              : ''
          );
          setItemizedExtrasSplit(
            editingExpense.itemizedExtrasSplit ?? 'proportional'
          );
        } else {
          setDraftItems([
            {
              id: createLineItemId(),
              name: '',
              amountInput: '',
              claimedByIds: members.map((m) => m.id),
            },
          ]);
          setItemizedTaxInput('');
          setItemizedTipInput('');
          setItemizedExtrasSplit('proportional');
        }
        setIsRecurring(false);
        setRecurrenceFrequency('daily');
        setRecurrenceEndDate(editingExpense.date);
        setPostAllRecurringNow(false);
      } else {
        const today = getLocalDateString();
        const defaultEnd =
          trip?.endDate && isValidIsoDate(trip.endDate) && trip.endDate >= today
            ? trip.endDate
            : addDaysToIsoDate(today, 3);
        const defaultShares: Record<string, string> = {};
        const defaultNights: Record<string, string> = {};
        const defaultAdults: Record<string, string> = {};
        const defaultChildren: Record<string, string> = {};
        for (const m of members) {
          defaultShares[m.id] = '1';
          defaultNights[m.id] = '1';
          defaultAdults[m.id] = '1';
          defaultChildren[m.id] = '0';
        }
        setDraftExpenseId(createExpenseId());
        setDescription('');
        setExpenseCurrency(currency);
        setAmountInput('');
        setExchangeRateInput('1');
        setRateSource('auto');
        setRateDate(today);
        setCategory('Food & Drinks');
        setCategoryManuallyPicked(false);
        setPaidByMemberId(members[0]?.id ?? '');
        setSplitMode('equal');
        setParticipantIds(members.map((m) => m.id));
        setExactAmounts({});
        setPercentages({});
        setSharesInputs(defaultShares);
        setWeightedMode('nights');
        setChildWeightInput('0.5');
        setNightsInputs(defaultNights);
        setAdultsInputs(defaultAdults);
        setChildrenInputs(defaultChildren);
        setDraftItems([
          {
            id: createLineItemId(),
            name: '',
            amountInput: '',
            claimedByIds: members.map((m) => m.id),
          },
        ]);
        setItemizedTaxInput('');
        setItemizedTipInput('');
        setItemizedExtrasSplit('proportional');
        setIsRecurring(false);
        setRecurrenceFrequency('daily');
        setRecurrenceEndDate(defaultEnd);
        setPostAllRecurringNow(false);
        setDate(today);
        setNotes('');
        setLocationName('');
        setLocationAddress('');
        setLocationCoords(null);
      }
    }
    if (!open && wasOpenRef.current) {
      rateReqSeqRef.current += 1;
      speechRecRef.current?.stop();
      speechRecRef.current = null;
      setListeningVoice(false);
      stopCameraStream();
    }
    wasOpenRef.current = open;
  }, [open, editingExpense, members, currency, trip?.endDate, stopCameraStream]);

  useEffect(() => {
    return () => {
      speechRecRef.current?.stop();
      stopCameraStream();
    };
  }, [stopCameraStream]);

  useEffect(() => {
    if (error) {
      errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [error]);

  const scanCompressedReceipt = async (imageDataUrl: string) => {
    setError(null);
    setReceiptNotice(null);
    setReceiptPreview(imageDataUrl);
    setScanningReceipt(true);
    try {
      const res = await apiFetch('/api/receipts/scan', {
        method: 'POST',
        body: JSON.stringify({ imageDataUrl, currency: expenseCurrency }),
      });
      const data = await parseJsonSafe<{
        receipt?: {
          amount: number | null;
          description: string;
          category: ExpenseCategory;
          categoryReason?: string | null;
          date: string | null;
          notes: string | null;
        };
        error?: string;
      }>(res);

      if (!res.ok || !data?.receipt) {
        setError(data?.error || 'Could not scan this receipt. Please try again or enter details manually.');
        return;
      }

      const r = data.receipt;
      const filled: string[] = [];
      if (typeof r.amount === 'number' && Number.isFinite(r.amount) && r.amount > 0) {
        setAmountInput(String(r.amount));
        filled.push('amount');
      }
      if (r.description) {
        setDescription(r.description);
        filled.push('description');
      }
      if (r.category && CATEGORIES.includes(r.category)) {
        setCategory(r.category);
        setCategoryManuallyPicked(true);
        filled.push('category');
      }
      if (r.date && isValidIsoDate(r.date)) {
        setDate(r.date);
        filled.push('date');
      }
      if (r.notes && !notes.trim()) {
        setNotes(r.notes);
      }
      const catHint = r.categoryReason ? ` (${r.categoryReason})` : '';
      setReceiptNotice(
        filled.length > 0
          ? `Receipt scanned — auto-filled ${filled.join(', ')}${catHint}. Review below before saving.`
          : 'Receipt processed. Please review and complete any missing fields below.'
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to reach receipt scanner right now.'
      );
    } finally {
      setScanningReceipt(false);
    }
  };

  const categorySuggestion = useMemo(
    () => suggestExpenseCategory(description, notes),
    [description, notes]
  );

  useEffect(() => {
    if (
      !editingExpense &&
      !categoryManuallyPicked &&
      categorySuggestion &&
      categorySuggestion.confidence === 'high' &&
      categorySuggestion.category !== category
    ) {
      setCategory(categorySuggestion.category);
    }
  }, [editingExpense, categoryManuallyPicked, categorySuggestion, category]);

  const myMemberId = useMemo(() => {
    if (currentUserId) {
      const matched = members.find((m) => m.userId === currentUserId);
      if (matched) return matched.id;
    }
    return paidByMemberId || members[0]?.id || '';
  }, [currentUserId, members, paidByMemberId]);

  const isMeExcluded = Boolean(myMemberId) && !participantIds.includes(myMemberId);

  const handleToggleExcludeMe = () => {
    if (!myMemberId) return;
    setParticipantIds((prev) =>
      prev.includes(myMemberId)
        ? prev.filter((id) => id !== myMemberId)
        : [...prev, myMemberId]
    );
  };

  const handleParseNaturalLanguage = async (textOverride?: string) => {
    const queryText = (textOverride ?? nlPrompt).trim();
    if (!queryText || parsingNl) return;
    setNlError(null);
    setNlNotice(null);
    setError(null);
    setParsingNl(true);
    try {
      const res = await apiFetch('/api/expenses/parse-nl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: queryText,
          currency: expenseCurrency,
          today: date || getLocalDateString(),
          members: members.map((m) => ({ id: m.id, name: m.name })),
        }),
      });
      const data = await parseJsonSafe<{
        expense?: {
          description: string;
          amount: number | null;
          currency: CurrencyCode;
          category: ExpenseCategory;
          paidByMemberId: string | null;
          participantIds: string[];
          excludePayer: boolean;
          splitMode: 'equal' | 'shares' | 'exact' | 'percentage';
          sharesByMember?: Record<string, number>;
          exactAmounts?: Record<string, number>;
          percentages?: Record<string, number>;
          date: string | null;
          notes: string | null;
        };
        error?: string;
      }>(res);

      if (!res.ok || !data?.expense) {
        setNlError(
          data?.error ||
            'Could not parse that sentence. Please edit the fields below directly.'
        );
        return;
      }

      const p = data.expense;
      const filled: string[] = [];
      if (p.description) {
        setDescription(p.description);
        filled.push('description');
      }
      if (typeof p.amount === 'number' && Number.isFinite(p.amount) && p.amount > 0) {
        setAmountInput(String(p.amount));
        filled.push('amount');
      }
      if (p.currency && SUPPORTED_CURRENCIES.includes(p.currency)) {
        if (p.currency !== expenseCurrency) {
          setExpenseCurrency(p.currency);
          void fetchLiveRate(p.currency, currency, p.date || date);
        }
      }
      if (p.category && CATEGORIES.includes(p.category)) {
        setCategory(p.category);
        setCategoryManuallyPicked(true);
        filled.push('category');
      }
      if (p.paidByMemberId && members.some((m) => m.id === p.paidByMemberId)) {
        setPaidByMemberId(p.paidByMemberId);
        filled.push('payer');
      }
      if (Array.isArray(p.participantIds) && p.participantIds.length > 0) {
        setParticipantIds(p.participantIds);
        filled.push(`${p.participantIds.length} split`);
      }
      if (p.splitMode) {
        setSplitMode(p.splitMode);
      }
      if (p.sharesByMember) {
        const next: Record<string, string> = {};
        for (const [k, v] of Object.entries(p.sharesByMember)) {
          next[k] = String(v);
        }
        setSharesInputs((prev) => ({ ...prev, ...next }));
      }
      if (p.exactAmounts) {
        const next: Record<string, string> = {};
        for (const [k, v] of Object.entries(p.exactAmounts)) {
          next[k] = String(v);
        }
        setExactAmounts(next);
      }
      if (p.percentages) {
        const next: Record<string, string> = {};
        for (const [k, v] of Object.entries(p.percentages)) {
          next[k] = String(v);
        }
        setPercentages(next);
      }
      if (p.date && isValidIsoDate(p.date)) {
        setDate(p.date);
      }
      if (p.notes) {
        setNotes(p.notes);
      }
      setNlNotice(
        filled.length > 0
          ? `Pre-filled ${filled.join(', ')} from your note. Review and tap Save.`
          : 'Parsed your note. Review the fields below.'
      );
    } catch (err) {
      setNlError(
        err instanceof Error
          ? err.message
          : 'Unable to reach natural-language parser right now.'
      );
    } finally {
      setParsingNl(false);
    }
  };

  const handleToggleVoiceInput = () => {
    setNlError(null);
    if (listeningVoice) {
      speechRecRef.current?.stop();
      speechRecRef.current = null;
      setListeningVoice(false);
      return;
    }

    type SpeechRecognitionCtor = new () => {
      lang: string;
      interimResults: boolean;
      maxAlternatives: number;
      onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
      onerror: ((ev: { error?: string }) => void) | null;
      onend: (() => void) | null;
      start: () => void;
      stop: () => void;
    };
    const w = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) {
      setNlError(
        'Voice recognition is not supported in this browser. Type your expense above instead.'
      );
      return;
    }

    try {
      const rec = new Ctor();
      rec.lang = navigator.language || 'en-US';
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      let latestTranscript = '';

      rec.onresult = (ev) => {
        const chunks: string[] = [];
        for (let i = 0; i < ev.results.length; i += 1) {
          const item = ev.results[i]?.[0]?.transcript;
          if (item) chunks.push(item);
        }
        latestTranscript = chunks.join(' ').trim();
        if (latestTranscript) {
          setNlPrompt(latestTranscript);
        }
      };
      rec.onerror = (ev) => {
        setListeningVoice(false);
        speechRecRef.current = null;
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          setNlError(
            'Microphone access was denied. Enable mic permissions or type your expense.'
          );
        } else if (ev.error !== 'aborted' && ev.error !== 'no-speech') {
          setNlError('Voice capture failed. Please try again or type instead.');
        }
      };
      rec.onend = () => {
        setListeningVoice(false);
        speechRecRef.current = null;
        if (latestTranscript.trim().length >= 3) {
          void handleParseNaturalLanguage(latestTranscript);
        }
      };
      speechRecRef.current = rec;
      setListeningVoice(true);
      rec.start();
    } catch {
      setListeningVoice(false);
      setNlError('Could not start voice input on this device.');
    }
  };

  const handleReceiptFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setReceiptNotice(null);
    try {
      const [compressed, attachment] = await Promise.all([
        compressReceiptFile(file),
        compressReceiptAttachmentFile(file),
      ]);
      setAttachedReceiptUrl(attachment);
      await scanCompressedReceipt(compressed);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not process the selected receipt image.'
      );
    }
  };

  const handleAttachPhotoOnlyChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    try {
      const attachment = await compressReceiptAttachmentFile(file);
      setAttachedReceiptUrl(attachment);
      setReceiptPreview(attachment);
      setReceiptNotice('Receipt photo attached — will be saved with this expense.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not attach the selected receipt photo.'
      );
    }
  };

  const handleOpenCamera = async () => {
    setError(null);
    setReceiptNotice(null);
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      cameraCaptureInputRef.current?.click();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      });
    } catch {
      cameraCaptureInputRef.current?.click();
    }
  };

  const handleSnapReceiptPhoto = async () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      setError('Camera is still initializing. Please try snapping again.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setError('Could not capture photo from camera.');
      return;
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    stopCameraStream();
    try {
      const compressed = compressReceiptCanvas(canvas);
      const attachment = compressReceiptAttachmentCanvas(canvas);
      setAttachedReceiptUrl(attachment);
      await scanCompressedReceipt(compressed);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not process captured receipt photo.'
      );
    }
  };

  const effectiveExpenseId = editingExpense?.id ?? draftExpenseId;
  const isForeignCurrency = expenseCurrency !== currency;
  const memberOrder = useMemo(() => members.map((m) => m.id), [members]);

  const itemizedCalc = useMemo(() => {
    const parsedTax =
      itemizedTaxInput.trim() === '' ? 0 : parseFloat(itemizedTaxInput);
    const parsedTip =
      itemizedTipInput.trim() === '' ? 0 : parseFloat(itemizedTipInput);
    return computeItemizedBill({
      items: draftItems.map((d) => ({
        id: d.id,
        name: d.name,
        amount: parseFloat(d.amountInput),
        claimedByIds: d.claimedByIds,
      })),
      taxAmount: Number.isFinite(parsedTax) ? parsedTax : NaN,
      tipAmount: Number.isFinite(parsedTip) ? parsedTip : NaN,
      extrasSplit: itemizedExtrasSplit,
      memberOrder,
      currency: expenseCurrency,
      seed: effectiveExpenseId,
    });
  }, [
    draftItems,
    itemizedTaxInput,
    itemizedTipInput,
    itemizedExtrasSplit,
    memberOrder,
    expenseCurrency,
    effectiveExpenseId,
  ]);

  const liveItemizedSum = useMemo(() => {
    const itemsSum = draftItems.reduce((sum, it) => {
      const n = parseFloat(it.amountInput);
      return Number.isFinite(n) && n > 0 ? sum + n : sum;
    }, 0);
    const tax = parseFloat(itemizedTaxInput);
    const tip = parseFloat(itemizedTipInput);
    return roundAmount(
      itemsSum +
        (Number.isFinite(tax) && tax > 0 ? tax : 0) +
        (Number.isFinite(tip) && tip > 0 ? tip : 0),
      expenseCurrency
    );
  }, [draftItems, itemizedTaxInput, itemizedTipInput, expenseCurrency]);

  const numericInputAmount =
    splitMode === 'itemized'
      ? itemizedCalc.valid
        ? itemizedCalc.total
        : liveItemizedSum
      : parseFloat(amountInput);
  const numericExchangeRate = isForeignCurrency
    ? parseFloat(exchangeRateInput)
    : 1;
  const validExchangeRate =
    Number.isFinite(numericExchangeRate) &&
    numericExchangeRate > 0 &&
    numericExchangeRate <= MAX_EXCHANGE_RATE
      ? numericExchangeRate
      : 0;
  const convertedTripAmount =
    Number.isFinite(numericInputAmount) && numericInputAmount > 0
      ? isForeignCurrency
        ? validExchangeRate > 0
          ? convertExpenseAmount(numericInputAmount, validExchangeRate, currency)
          : 0
        : roundAmount(numericInputAmount, currency)
      : 0;

  const previewEqualShares =
    convertedTripAmount > 0 && participantIds.length > 0
      ? computeEqualShares(
          convertedTripAmount,
          participantIds,
          currency,
          effectiveExpenseId
        )
      : [];
  const equalShareMap = new Map(
    previewEqualShares.map((s) => [s.memberId, s.amount])
  );

  const previewOrigEqualShares =
    isForeignCurrency &&
    Number.isFinite(numericInputAmount) &&
    numericInputAmount > 0 &&
    participantIds.length > 0
      ? computeEqualShares(
          numericInputAmount,
          participantIds,
          expenseCurrency,
          effectiveExpenseId
        )
      : [];
  const origEqualShareMap = new Map(
    previewOrigEqualShares.map((s) => [s.memberId, s.amount])
  );

  const parsedChildWeight = useMemo(() => {
    const n = parseFloat(childWeightInput);
    if (!Number.isFinite(n) || n < 0 || n > 1) return 0.5;
    return n;
  }, [childWeightInput]);

  const weightedShareMap = useMemo(() => {
    const out = new Map<string, number>();
    if (convertedTripAmount <= 0 || participantIds.length === 0) return out;
    if (splitMode === 'shares') {
      const entries = participantIds.map((id) => {
        const v = parseFloat(sharesInputs[id] ?? '1');
        const safe = Number.isFinite(v) && v >= 0 ? v : 0;
        return { memberId: id, weight: safe, shares: safe };
      });
      if (entries.reduce((s, e) => s + e.weight, 0) > 0) {
        for (const sh of computeWeightedShares(convertedTripAmount, entries, currency)) {
          out.set(sh.memberId, sh.amount);
        }
      }
    } else if (splitMode === 'weighted') {
      const entries = participantIds.map((id) => {
        if (weightedMode === 'nights') {
          const n = parseFloat(nightsInputs[id] ?? '1');
          const safe = Number.isFinite(n) && n >= 0 ? n : 0;
          return { memberId: id, weight: safe, nights: safe };
        }
        const ad = parseFloat(adultsInputs[id] ?? '1');
        const ch = parseFloat(childrenInputs[id] ?? '0');
        const safeAd = Number.isFinite(ad) && ad >= 0 ? ad : 0;
        const safeCh = Number.isFinite(ch) && ch >= 0 ? ch : 0;
        return {
          memberId: id,
          weight: safeAd + safeCh * parsedChildWeight,
          adults: safeAd,
          children: safeCh,
        };
      });
      if (entries.reduce((s, e) => s + e.weight, 0) > 0) {
        for (const sh of computeWeightedShares(convertedTripAmount, entries, currency)) {
          out.set(sh.memberId, sh.amount);
        }
      }
    }
    return out;
  }, [
    convertedTripAmount,
    participantIds,
    splitMode,
    sharesInputs,
    weightedMode,
    nightsInputs,
    adultsInputs,
    childrenInputs,
    parsedChildWeight,
    currency,
  ]);

  const todayIso = getLocalDateString();
  const recurringPreview = useMemo(() => {
    if (!isRecurring || editingExpense) {
      return null;
    }
    if (!isValidIsoDate(date) || !isValidIsoDate(recurrenceEndDate)) {
      return { valid: false as const, error: 'Select valid start and end dates.' };
    }
    if (recurrenceEndDate < date) {
      return {
        valid: false as const,
        error: 'End date must be on or after the start date.',
      };
    }
    if (diffIsoDays(date, recurrenceEndDate) > MAX_RECURRING_SPAN_DAYS) {
      return {
        valid: false as const,
        error: `Recurring schedules can span at most ${MAX_RECURRING_SPAN_DAYS} days.`,
      };
    }
    const dates = enumerateRecurringDates(
      date,
      recurrenceEndDate,
      recurrenceFrequency
    );
    const dueNowCount = dates.filter((d) => d <= todayIso).length;
    const immediateCount = postAllRecurringNow ? dates.length : dueNowCount;
    return {
      valid: true as const,
      dates,
      totalCount: dates.length,
      dueNowCount,
      immediateCount,
      totalProjectedAmount:
        convertedTripAmount > 0
          ? roundAmount(convertedTripAmount * dates.length, currency)
          : 0,
    };
  }, [
    isRecurring,
    editingExpense,
    date,
    recurrenceEndDate,
    recurrenceFrequency,
    todayIso,
    postAllRecurringNow,
    convertedTripAmount,
    currency,
  ]);

  const handleExpenseCurrencyChange = (nextCurrency: CurrencyCode) => {
    setExpenseCurrency(nextCurrency);
    setError(null);
    void fetchLiveRate(nextCurrency, currency, date);
  };

  const handleDateChange = (nextDate: string) => {
    setDate(nextDate);
    if (isValidIsoDate(nextDate) && recurrenceEndDate < nextDate) {
      setRecurrenceEndDate(addDaysToIsoDate(nextDate, 3));
    }
    if (
      isForeignCurrency &&
      rateSource !== 'manual' &&
      isValidIsoDate(nextDate)
    ) {
      void fetchLiveRate(expenseCurrency, currency, nextDate);
    }
  };

  const toggleParticipant = (memberId: string) => {
    setParticipantIds((prev) =>
      prev.includes(memberId)
        ? prev.filter((id) => id !== memberId)
        : [...prev, memberId]
    );
  };

  const handleAddDraftItem = () => {
    setDraftItems((prev) => [
      ...prev,
      {
        id: createLineItemId(),
        name: '',
        amountInput: '',
        claimedByIds: members.length === 1 ? [members[0].id] : [],
      },
    ]);
  };

  const handleRemoveDraftItem = (itemId: string) => {
    setDraftItems((prev) => prev.filter((it) => it.id !== itemId));
  };

  const handleUpdateDraftItemName = (itemId: string, name: string) => {
    setDraftItems((prev) =>
      prev.map((it) => (it.id === itemId ? { ...it, name } : it))
    );
  };

  const handleUpdateDraftItemAmount = (itemId: string, val: string) => {
    setDraftItems((prev) =>
      prev.map((it) => (it.id === itemId ? { ...it, amountInput: val } : it))
    );
  };

  const handleToggleItemClaimant = (itemId: string, memberId: string) => {
    setDraftItems((prev) =>
      prev.map((it) => {
        if (it.id !== itemId) return it;
        const exists = it.claimedByIds.includes(memberId);
        return {
          ...it,
          claimedByIds: exists
            ? it.claimedByIds.filter((id) => id !== memberId)
            : [...it.claimedByIds, memberId],
        };
      })
    );
  };

  const handleToggleItemClaimAll = (itemId: string) => {
    const allIds = members.map((m) => m.id);
    setDraftItems((prev) =>
      prev.map((it) => {
        if (it.id !== itemId) return it;
        const allSelected =
          allIds.length > 0 && allIds.every((id) => it.claimedByIds.includes(id));
        return {
          ...it,
          claimedByIds: allSelected ? [] : allIds,
        };
      })
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!isValidIsoDate(date.trim())) {
      setError('Please select a valid expense date.');
      return;
    }

    if (!description.trim()) {
      setError('Please enter a short description for this expense.');
      return;
    }

    if (!paidByMemberId) {
      setError('Please choose who paid for this expense.');
      return;
    }

    if (isRecurring && !editingExpense) {
      if (!recurringPreview || !recurringPreview.valid) {
        setError(
          recurringPreview && !recurringPreview.valid
            ? recurringPreview.error
            : 'Please check the recurring schedule dates.'
        );
        return;
      }
    }

    if (isForeignCurrency) {
      if (
        !Number.isFinite(numericExchangeRate) ||
        numericExchangeRate <= 0 ||
        numericExchangeRate > MAX_EXCHANGE_RATE
      ) {
        setError(
          `Please enter a valid positive exchange rate between ${expenseCurrency} and ${currency}.`
        );
        return;
      }
      if (!Number.isFinite(numericInputAmount) || numericInputAmount <= 0) {
        setError(
          splitMode === 'itemized'
            ? 'Please enter at least one priced item.'
            : 'Please enter an amount greater than 0.'
        );
        return;
      }
      if (numericInputAmount > MAX_LEDGER_AMOUNT) {
        setError(
          `Amount cannot exceed ${formatMoney(MAX_LEDGER_AMOUNT, expenseCurrency)}.`
        );
        return;
      }
      if (convertedTripAmount <= 0) {
        setError(
          `Converted amount in ${currency} must be greater than 0. Please check the exchange rate.`
        );
        return;
      }
      if (convertedTripAmount > MAX_LEDGER_AMOUNT) {
        setError(
          `Converted amount cannot exceed ${formatMoney(MAX_LEDGER_AMOUNT, currency)}.`
        );
        return;
      }
    }

    let finalParticipantIds = participantIds;
    let finalShares;
    let itemizedFields: Pick<
      Expense,
      'items' | 'itemizedTax' | 'itemizedTip' | 'itemizedExtrasSplit'
    > = {};

    if (splitMode === 'itemized') {
      if (!itemizedCalc.valid) {
        setError(itemizedCalc.error ?? 'Please review the itemised dishes.');
        return;
      }
      finalParticipantIds = itemizedCalc.participantIds;
      finalShares = isForeignCurrency
        ? convertSharesToTripCurrency(
            itemizedCalc.shares,
            convertedTripAmount,
            currency
          )
        : itemizedCalc.shares;
      itemizedFields = {
        items: itemizedCalc.cleanItems,
        ...(itemizedCalc.taxAmount > 0
          ? { itemizedTax: itemizedCalc.taxAmount }
          : {}),
        ...(itemizedCalc.tipAmount > 0
          ? { itemizedTip: itemizedCalc.tipAmount }
          : {}),
        itemizedExtrasSplit,
      };
    } else {
      const numericExact: Record<string, number> = {};
      const numericPct: Record<string, number> = {};
      const numericShares: Record<string, number> = {};
      const numericNights: Record<string, number> = {};
      const familyMap: Record<string, { adults: number; children: number }> = {};
      for (const id of participantIds) {
        numericExact[id] = parseFloat(exactAmounts[id] || '0');
        numericPct[id] = parseFloat(percentages[id] || '0');
        numericShares[id] = parseFloat(sharesInputs[id] ?? '1');
        numericNights[id] = parseFloat(nightsInputs[id] ?? '1');
        familyMap[id] = {
          adults: parseFloat(adultsInputs[id] ?? '1'),
          children: parseFloat(childrenInputs[id] ?? '0'),
        };
      }

      if (isForeignCurrency && splitMode === 'exact') {
        const origResult = validateAndBuildShares({
          description,
          amount: numericInputAmount,
          paidByMemberId,
          participantIds,
          splitMode: 'exact',
          exactAmounts: numericExact,
          currency: expenseCurrency,
          seed: effectiveExpenseId,
        });
        if (!origResult.valid || !origResult.shares) {
          setError(origResult.error ?? 'Please check the expense details.');
          return;
        }
        finalShares = convertSharesToTripCurrency(
          origResult.shares,
          convertedTripAmount,
          currency
        );
      } else {
        const result = validateAndBuildShares({
          description,
          amount: convertedTripAmount,
          paidByMemberId,
          participantIds,
          splitMode,
          exactAmounts: numericExact,
          percentages: numericPct,
          sharesByMember: numericShares,
          weightedMode,
          nightsByMember: numericNights,
          familyByMember: familyMap,
          childWeight: parsedChildWeight,
          currency,
          seed: effectiveExpenseId,
        });

        if (!result.valid || !result.shares) {
          setError(result.error ?? 'Please check the expense details.');
          return;
        }
        finalShares = result.shares;
      }
    }

    const expense: Expense = {
      id: effectiveExpenseId,
      description: description.trim().slice(0, MAX_EXPENSE_DESC_LENGTH),
      amount: convertedTripAmount,
      ...(isForeignCurrency
        ? {
            originalCurrency: expenseCurrency,
            originalAmount: roundAmount(numericInputAmount, expenseCurrency),
            exchangeRate: roundExchangeRate(numericExchangeRate),
            exchangeRateSource: rateSource,
            exchangeRateDate: isValidIsoDate(rateDate) ? rateDate : date.trim(),
          }
        : {}),
      category,
      paidByMemberId,
      splitMode,
      ...(splitMode === 'weighted'
        ? {
            weightedMode,
            ...(weightedMode === 'family' ? { childWeight: parsedChildWeight } : {}),
          }
        : {}),
      participantIds: finalParticipantIds,
      shares: finalShares,
      ...itemizedFields,
      ...(editingExpense?.recurringRuleId
        ? {
            recurringRuleId: editingExpense.recurringRuleId,
            recurringDate: editingExpense.recurringDate,
          }
        : {}),
      date: date.trim(),
      notes: notes.trim().slice(0, MAX_NOTES_LENGTH) || undefined,
      ...(locationName.trim()
        ? {
            location: {
              name: locationName.trim().slice(0, 120),
              ...(locationAddress.trim()
                ? { address: locationAddress.trim().slice(0, 200) }
                : {}),
              ...(locationCoords ? { lat: locationCoords.lat, lng: locationCoords.lng } : {}),
            },
          }
        : {}),
      ...(attachedReceiptUrl ? { receiptUrl: attachedReceiptUrl } : {}),
      ...(editingExpense?.comments && editingExpense.comments.length > 0
        ? { comments: editingExpense.comments }
        : {}),
      ...(editingExpense?.dispute ? { dispute: editingExpense.dispute } : {}),
    };

    const recurringConfig: RecurringExpenseDraftConfig | undefined =
      isRecurring && !editingExpense
        ? {
            frequency: recurrenceFrequency,
            endDate: recurrenceEndDate.trim(),
            postAllNow: postAllRecurringNow,
          }
        : undefined;

    onSave(expense, recurringConfig);
    onClose();
  };

  const inputSymbol = CURRENCY_META[expenseCurrency]?.symbol ?? '$';
  const inputDecimals = getDecimals(expenseCurrency);
  const amountStep = inputDecimals === 0 ? '1' : '0.01';
  const amountPlaceholder = inputDecimals === 0 ? '0' : '0.00';
  const inputSymbolPadding = inputSymbol.length > 2 ? 'pl-14' : inputSymbol.length > 1 ? 'pl-11' : 'pl-8';

  const budgetImpactAlerts = useMemo(() => {
    const multiplier =
      isRecurring && !editingExpense && recurringPreview?.valid
        ? Math.max(1, recurringPreview.immediateCount)
        : 1;
    const effectivePreviewAmount = convertedTripAmount * multiplier;
    if (
      !trip?.budget ||
      !Number.isFinite(effectivePreviewAmount) ||
      effectivePreviewAmount <= 0
    ) {
      return [];
    }
    return previewExpenseBudgetImpact(trip, {
      amount: effectivePreviewAmount,
      category,
      editingExpenseId: editingExpense?.id ?? null,
    });
  }, [
    trip,
    convertedTripAmount,
    category,
    editingExpense?.id,
    isRecurring,
    editingExpense,
    recurringPreview,
  ]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="expense-modal-title"
      maxWidthClass="max-w-xl"
      backdropClassName="items-end sm:items-center p-0 sm:p-4 bg-slate-900/35 dark:bg-black/60 backdrop-blur-md"
      panelClassName="max-h-[92dvh] flex flex-col liquid-glass-strong rounded-t-[28px] sm:rounded-[26px]"
    >
      <div className="px-5 sm:px-6 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between shrink-0">
        <h2 id="expense-modal-title" className="text-lg font-semibold text-slate-900 dark:text-white">
          {editingExpense ? 'Edit Expense' : 'Add Shared Expense'}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close expense modal"
          className="min-h-[44px] min-w-[44px] -mr-2 inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white glass-press"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <form onSubmit={handleSubmit} noValidate className="flex-1 overflow-y-auto p-6 space-y-5">
        {members.length === 0 ? (
          <div className="p-4 rounded-2xl bg-amber-50/85 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-500/30 text-sm text-amber-800 dark:text-amber-200">
            Please add at least one trip member in Members &amp; Contacts before logging an expense.
          </div>
        ) : (
          <>
            {error && (
              <div
                ref={errorRef}
                role="alert"
                className="p-3.5 rounded-2xl bg-rose-50/90 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-500/30 text-sm text-rose-700 dark:text-rose-300 animate-banner-in"
              >
                {error}
              </div>
            )}

              {/* Quick Natural-Language & Voice Entry */}
              {!editingExpense && (
                <div
                  data-testid="nl-expense-entry"
                  className="liquid-glass-subtle rounded-2xl p-3.5 space-y-2.5 border border-emerald-500/20"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="h-7 w-7 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                        <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </div>
                      <label
                        htmlFor="expense-nl-input"
                        className="text-xs font-semibold text-slate-900 dark:text-white truncate"
                      >
                        Quick Entry (Type or Speak)
                      </label>
                    </div>
                    {listeningVoice && (
                      <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 animate-pulse">
                        Listening…
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="expense-nl-input"
                      data-testid="nl-expense-input"
                      type="text"
                      maxLength={500}
                      value={nlPrompt}
                      onChange={(e) => {
                        setNlPrompt(e.target.value);
                        if (nlError) setNlError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleParseNaturalLanguage();
                        }
                      }}
                      placeholder='e.g. "Dinner 1800 paid by Raj, split with Ami and Dev"'
                      className="flex-1 min-w-0 h-10 px-3 rounded-xl liquid-glass-input text-xs sm:text-sm text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={handleToggleVoiceInput}
                      data-testid="nl-voice-btn"
                      aria-label={
                        listeningVoice ? 'Stop voice input' : 'Speak expense'
                      }
                      title={listeningVoice ? 'Stop voice input' : 'Speak expense'}
                      className={`h-10 w-10 inline-flex items-center justify-center rounded-xl transition-colors shrink-0 glass-press ${
                        listeningVoice
                          ? 'bg-rose-600 text-white'
                          : 'liquid-glass-btn text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {listeningVoice ? (
                        <MicOff className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Mic className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={parsingNl || !nlPrompt.trim()}
                      onClick={() => void handleParseNaturalLanguage()}
                      data-testid="nl-parse-btn"
                      className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl liquid-glass-primary text-white text-xs font-semibold disabled:opacity-50 glass-press shrink-0 whitespace-nowrap"
                    >
                      {parsingNl ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {parsingNl ? 'Parsing…' : 'Fill'}
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                    Uses Google&apos;s Gemini API — your expense text and trip member names are sent to pre-fill fields.
                  </p>
                  {nlNotice && (
                    <p
                      role="status"
                      data-testid="nl-parse-notice"
                      className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300"
                    >
                      {nlNotice}
                    </p>
                  )}
                  {nlError && (
                    <p
                      role="alert"
                      data-testid="nl-parse-error"
                      className="text-[11px] font-medium text-rose-700 dark:text-rose-300"
                    >
                      {nlError}
                    </p>
                  )}
                </div>
              )}

              {/* Receipt Photo Attachment & AI Scanner */}
              <div className="liquid-glass-subtle rounded-2xl p-3.5 space-y-3 border border-emerald-500/15">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="h-8 w-8 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                      <Sparkles className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">
                        Receipt Photo &amp; Smart Scan
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Attach a bill photo privately, or scan via Google&apos;s Gemini API to auto-fill fields
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      ref={attachPhotoInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleAttachPhotoOnlyChange}
                      className="sr-only"
                      aria-label="Attach receipt photo"
                    />
                    <input
                      ref={uploadInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleReceiptFileChange}
                      className="sr-only"
                      aria-label="Upload receipt photo for AI scan"
                    />
                    <input
                      ref={cameraCaptureInputRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={handleReceiptFileChange}
                      className="sr-only"
                      aria-label="Capture receipt photo with camera"
                    />
                    <button
                      type="button"
                      disabled={scanningReceipt}
                      onClick={() => attachPhotoInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press disabled:opacity-60 whitespace-nowrap"
                    >
                      <ImageIcon className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                      {attachedReceiptUrl ? 'Replace Photo' : 'Attach Photo'}
                    </button>
                    <button
                      type="button"
                      disabled={scanningReceipt}
                      onClick={() => void handleOpenCamera()}
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press disabled:opacity-60 whitespace-nowrap"
                    >
                      <Camera className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                      Snap &amp; Scan
                    </button>
                    <button
                      type="button"
                      disabled={scanningReceipt}
                      onClick={() => uploadInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press disabled:opacity-60 whitespace-nowrap"
                    >
                      <Upload className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                      Scan File
                    </button>
                  </div>
                </div>

                {cameraOpen && (
                  <div className="space-y-2.5">
                    <div className="relative rounded-2xl overflow-hidden bg-slate-950 border border-white/15 aspect-[4/3] max-h-64 w-full">
                      <video
                        ref={videoRef}
                        autoPlay
                        playsInline
                        muted
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={stopCameraStream}
                        className="min-h-[36px] px-3.5 rounded-full liquid-glass-btn text-xs font-medium text-slate-700 dark:text-slate-200 glass-press"
                      >
                        Cancel Camera
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSnapReceiptPhoto()}
                        className="inline-flex items-center gap-1.5 min-h-[36px] px-4 rounded-full liquid-glass-primary text-white text-xs font-semibold glass-press"
                      >
                        <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                        Capture &amp; Scan
                      </button>
                    </div>
                  </div>
                )}

                {scanningReceipt && (
                  <div
                    role="status"
                    className="flex items-center gap-2.5 p-2.5 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/50 border border-emerald-200/70 dark:border-emerald-500/25 text-xs font-medium text-emerald-800 dark:text-emerald-200"
                  >
                    <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
                    <span>Reading receipt with AI and filling expense fields...</span>
                  </div>
                )}

                {!scanningReceipt && receiptPreview && (
                  <div className="flex items-center justify-between gap-3 pt-1">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img
                        src={receiptPreview}
                        alt="Attached receipt preview"
                        referrerPolicy="no-referrer"
                        className="h-11 w-11 rounded-lg object-cover border border-slate-200 dark:border-white/15 shrink-0"
                      />
                      <span className="text-xs text-emerald-700 dark:text-emerald-300 font-medium leading-snug">
                        {receiptNotice || 'Receipt photo attached'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setReceiptPreview(null);
                        setAttachedReceiptUrl(null);
                        setReceiptNotice(null);
                      }}
                      aria-label="Remove attached receipt photo"
                      className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-900/5 dark:hover:bg-white/10 shrink-0"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>

              {/* Amount + Currency + Description */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
                <div className="sm:col-span-6">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                      <label
                        htmlFor="expense-amount"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                      >
                        {splitMode === 'itemized' ? 'Bill Total (auto)' : 'Amount'}
                      </label>
                    <label htmlFor="expense-currency" className="sr-only">
                      Expense currency
                    </label>
                  </div>
                  <div className="flex items-stretch gap-2">
                    <div className="relative flex-1 min-w-0">
                      <span className="z-10 pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-sm font-semibold text-slate-500 dark:text-slate-400">
                        {inputSymbol.trim()}
                      </span>
                      <input
                        id="expense-amount"
                        type="number"
                        step={amountStep}
                        min="0"
                        max={MAX_LEDGER_AMOUNT}
                        readOnly={splitMode === 'itemized'}
                        value={
                          splitMode === 'itemized'
                            ? liveItemizedSum > 0
                              ? inputDecimals === 0
                                ? String(Math.round(liveItemizedSum))
                                : liveItemizedSum.toFixed(inputDecimals)
                              : ''
                            : amountInput
                        }
                        onChange={(e) => {
                          if (splitMode !== 'itemized') {
                            setAmountInput(e.target.value);
                          }
                        }}
                        placeholder={amountPlaceholder}
                        className={`w-full h-11 ${inputSymbolPadding} pr-3 rounded-2xl liquid-glass-input font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${
                          splitMode === 'itemized'
                            ? 'opacity-85 cursor-default bg-slate-900/[0.03] dark:bg-white/[0.04]'
                            : ''
                        }`}
                        autoFocus={splitMode !== 'itemized'}
                      />
                    </div>
                    <select
                      id="expense-currency"
                      aria-label="Expense currency"
                      value={expenseCurrency}
                      onChange={(e) =>
                        handleExpenseCurrencyChange(e.target.value as CurrencyCode)
                      }
                      className="h-11 px-2.5 rounded-2xl liquid-glass-input text-xs font-semibold text-slate-800 dark:text-slate-100 shrink-0"
                    >
                      {SUPPORTED_CURRENCIES.map((code) => (
                        <option
                          key={code}
                          value={code}
                          className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                        >
                          {formatCurrencyOption(code)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="sm:col-span-6">
                  <label
                    htmlFor="expense-desc"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    What was this for?
                  </label>
                  <input
                    id="expense-desc"
                    type="text"
                    maxLength={MAX_EXPENSE_DESC_LENGTH}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="e.g. Dinner, Taxi, Hotel stay"
                    className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* Multi-Currency Conversion Bar (shown only when expense currency != trip currency) */}
              {isForeignCurrency && (
                <div className="rounded-2xl border border-emerald-500/25 bg-emerald-50/55 dark:bg-emerald-950/30 p-3.5 space-y-2.5 animate-banner-in">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                      <ArrowRightLeft className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                      <span>
                        Converting {expenseCurrency} to trip currency ({currency})
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        {fetchingRate
                          ? 'Fetching live rate...'
                          : rateSource === 'auto'
                          ? `Live rate${rateDate ? ` · ${rateDate}` : ''}`
                          : rateSource === 'manual'
                          ? 'Manual rate'
                          : 'Reference rate'}
                      </span>
                      <button
                        type="button"
                        disabled={fetchingRate}
                        onClick={() => void fetchLiveRate(expenseCurrency, currency, date)}
                        aria-label="Fetch live exchange rate"
                        title="Fetch live exchange rate"
                        className="inline-flex items-center gap-1 min-h-[28px] px-2.5 rounded-full liquid-glass-btn text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 glass-press disabled:opacity-60"
                      >
                        <RefreshCw
                          className={`h-3 w-3 ${fetchingRate ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        Auto rate
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2">
                      <label
                        htmlFor="expense-fx-rate"
                        className="text-xs font-mono font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap"
                      >
                        1 {expenseCurrency} =
                      </label>
                      <input
                        id="expense-fx-rate"
                        type="number"
                        step="any"
                        min="0"
                        max={MAX_EXCHANGE_RATE}
                        value={exchangeRateInput}
                        onChange={(e) => {
                          rateReqSeqRef.current += 1;
                          setFetchingRate(false);
                          setExchangeRateInput(e.target.value);
                          setRateSource('manual');
                          setRateError(null);
                        }}
                        aria-label={`Exchange rate from ${expenseCurrency} to ${currency}`}
                        className="w-28 h-9 px-2.5 rounded-xl liquid-glass-input font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums"
                      />
                      <span className="text-xs font-mono font-medium text-slate-600 dark:text-slate-300">
                        {currency}
                      </span>
                    </div>

                    <div className="text-xs sm:text-right font-mono tabular-nums">
                      <span className="text-slate-500 dark:text-slate-400">Trip total: </span>
                      <span className="text-sm font-bold text-slate-900 dark:text-white">
                        {convertedTripAmount > 0
                          ? formatMoney(convertedTripAmount, currency)
                          : formatMoney(0, currency)}
                      </span>
                    </div>
                  </div>

                  {rateError && (
                    <p className="text-[11px] text-amber-800 dark:text-amber-300">
                      {rateError}
                    </p>
                  )}
                </div>
              )}

              {/* Paid By + Category + Date */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label
                    htmlFor="expense-payer"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Paid by
                  </label>
                  <select
                    id="expense-payer"
                    value={paidByMemberId}
                    onChange={(e) => setPaidByMemberId(e.target.value)}
                    className="w-full h-11 px-3 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                  >
                    {members.map((m) => (
                      <option key={m.id} value={m.id} className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="expense-category"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Category
                  </label>
                  <select
                    id="expense-category"
                    value={category}
                    onChange={(e) => {
                      setCategory(e.target.value as ExpenseCategory);
                      setCategoryManuallyPicked(true);
                    }}
                    className="w-full h-11 px-3 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                  >
                    {CATEGORIES.map((cat) => (
                      <option key={cat} value={cat} className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                        {cat}
                      </option>
                    ))}
                  </select>
                  {categorySuggestion &&
                    categorySuggestion.category !== category && (
                      <button
                        type="button"
                        data-testid="smart-category-suggestion"
                        onClick={() => {
                          setCategory(categorySuggestion.category);
                          setCategoryManuallyPicked(true);
                        }}
                        className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                      >
                        <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                        Suggest: {categorySuggestion.category}
                      </button>
                    )}
                </div>

                <div>
                  <label
                    htmlFor="expense-date"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Date
                  </label>
                  <input
                    id="expense-date"
                    type="date"
                    value={date}
                    onChange={(e) => handleDateChange(e.target.value)}
                    className="w-full h-11 px-3 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* Recurring Schedule Toggle (New Expense) */}
              {!editingExpense ? (
                <div
                  data-testid="recurring-toggle-section"
                  className="liquid-glass-subtle rounded-2xl p-3.5 space-y-3"
                >
                  <div className="flex items-center justify-between gap-3">
                    <label
                      htmlFor="expense-recurring-toggle"
                      className="flex items-center gap-2.5 cursor-pointer min-w-0"
                    >
                      <div className="h-8 w-8 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                        <Repeat className="h-4 w-4" aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white">
                          Repeat automatically
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Auto-log daily costs like car rentals, scooters, or parking passes
                        </div>
                      </div>
                    </label>
                    <input
                      id="expense-recurring-toggle"
                      type="checkbox"
                      checked={isRecurring}
                      onChange={(e) => {
                        const next = e.target.checked;
                        setIsRecurring(next);
                        if (next && (!isValidIsoDate(recurrenceEndDate) || recurrenceEndDate < date)) {
                          const fallbackEnd =
                            trip?.endDate && isValidIsoDate(trip.endDate) && trip.endDate >= date
                              ? trip.endDate
                              : addDaysToIsoDate(date, 3);
                          setRecurrenceEndDate(fallbackEnd);
                        }
                      }}
                      className="h-4 w-4 rounded border-slate-300 dark:border-white/25 text-emerald-600 focus:ring-emerald-600 shrink-0 cursor-pointer"
                    />
                  </div>

                  {isRecurring && (
                    <div className="space-y-3 pt-2.5 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="recurring-frequency"
                            className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                          >
                            Repeats
                          </label>
                          <select
                            id="recurring-frequency"
                            value={recurrenceFrequency}
                            onChange={(e) =>
                              setRecurrenceFrequency(e.target.value as RecurrenceFrequency)
                            }
                            className="w-full h-10 px-3 rounded-xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                          >
                            {(
                              ['daily', 'every_2_days', 'weekly'] as RecurrenceFrequency[]
                            ).map((freq) => (
                              <option
                                key={freq}
                                value={freq}
                                className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                              >
                                {RECURRENCE_FREQUENCY_META[freq].label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor="recurring-end-date"
                            className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                          >
                            Repeat until
                          </label>
                          <input
                            id="recurring-end-date"
                            type="date"
                            min={date}
                            value={recurrenceEndDate}
                            onChange={(e) => setRecurrenceEndDate(e.target.value)}
                            className="w-full h-10 px-3 rounded-xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-slate-600 dark:text-slate-300">
                          When to post
                        </span>
                        <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-slate-900/[0.05] dark:bg-white/[0.06]">
                          <button
                            type="button"
                            onClick={() => setPostAllRecurringNow(false)}
                            className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                              !postAllRecurringNow
                                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            Auto-post as days arrive
                          </button>
                          <button
                            type="button"
                            onClick={() => setPostAllRecurringNow(true)}
                            className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                              postAllRecurringNow
                                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            Post all days now
                          </button>
                        </div>
                      </div>

                      {recurringPreview && recurringPreview.valid ? (
                        <div
                          data-testid="recurring-schedule-preview"
                          className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-200 bg-white/60 dark:bg-white/[0.04] rounded-xl px-3 py-2"
                        >
                          <CalendarClock
                            className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <span className="font-mono tabular-nums leading-snug">
                            {recurringPreview.totalCount}{' '}
                            {RECURRENCE_FREQUENCY_META[recurrenceFrequency].shortLabel.toLowerCase()}{' '}
                            {recurringPreview.totalCount === 1 ? 'entry' : 'entries'} ({date} to{' '}
                            {recurrenceEndDate})
                            {recurringPreview.totalProjectedAmount > 0
                              ? ` · ${formatMoney(recurringPreview.totalProjectedAmount, currency)} total`
                              : ''}
                            {' · '}
                            {postAllRecurringNow
                              ? `All ${recurringPreview.totalCount} posted immediately`
                              : `${recurringPreview.dueNowCount} due now, ${
                                  recurringPreview.totalCount - recurringPreview.dueNowCount
                                } scheduled`}
                          </span>
                        </div>
                      ) : recurringPreview && !recurringPreview.valid ? (
                        <p className="text-xs text-rose-600 dark:text-rose-400">
                          {recurringPreview.error}
                        </p>
                      ) : null}
                    </div>
                  )}
                </div>
              ) : editingExpense.recurringRuleId ? (
                <div className="flex items-center gap-2 rounded-2xl bg-slate-900/[0.04] dark:bg-white/[0.05] px-3.5 py-2.5 text-xs text-slate-600 dark:text-slate-300">
                  <Repeat className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                  <span>
                    Editing this single occurrence from a recurring schedule. Manage the schedule in the Expenses tab.
                  </span>
                </div>
              ) : null}

              {/* Split Mode + Participants / Itemized Builder */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    {splitMode === 'itemized'
                      ? `Split by item (${itemizedCalc.participantIds.length} claiming)`
                      : `Split between (${participantIds.length} selected)`}
                  </span>
                  {splitMode !== 'itemized' && (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      {myMemberId && (
                        <button
                          type="button"
                          onClick={handleToggleExcludeMe}
                          data-testid="exclude-me-toggle"
                          aria-pressed={isMeExcluded}
                          className={`inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-full font-medium transition-colors glass-press ${
                            isMeExcluded
                              ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-900/5 dark:hover:bg-white/10'
                          }`}
                        >
                          <UserMinus className="h-3.5 w-3.5" aria-hidden="true" />
                          {isMeExcluded ? 'Include me' : 'Exclude me'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setParticipantIds(members.map((m) => m.id))}
                        className="min-h-[34px] px-2.5 rounded-full font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10 glass-press"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={() => setParticipantIds([])}
                        className="min-h-[34px] px-2.5 rounded-full font-medium text-slate-500 dark:text-slate-400 hover:bg-slate-900/5 dark:hover:bg-white/10 glass-press"
                      >
                        Clear
                      </button>
                    </div>
                  )}
                </div>

                {/* Split Mode Segmented Tabs */}
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-1 p-1 liquid-glass-track rounded-2xl mb-3">
                  {(
                    [
                      { id: 'equal', label: 'Equal' },
                      { id: 'exact', label: 'Exact' },
                      { id: 'percentage', label: 'Percent' },
                      { id: 'shares', label: 'Shares' },
                      { id: 'weighted', label: 'Weighted' },
                      { id: 'itemized', label: 'By Item' },
                    ] as { id: SplitMode; label: string }[]
                  ).map((mode) => {
                    const active = splitMode === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        data-testid={`split-mode-${mode.id}`}
                        onClick={() => {
                          setSplitMode(mode.id);
                          setError(null);
                        }}
                        className={`relative min-h-[36px] py-1.5 px-2 rounded-xl text-xs font-medium transition-colors glass-press whitespace-nowrap ${
                          active
                            ? 'text-slate-900 dark:text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="expense-split-pill"
                            aria-hidden="true"
                            transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                            className="absolute inset-0 rounded-xl liquid-glass-thumb"
                          />
                        )}
                        <span className="relative z-10">{mode.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Weighted Mode Controls (Per-Night vs Adults & Children) */}
                {splitMode === 'weighted' && (
                  <div className="mb-3 rounded-2xl liquid-glass-subtle p-3 flex flex-wrap items-center justify-between gap-2.5">
                    <div className="inline-flex items-center gap-1 p-1 rounded-full bg-slate-900/[0.07] dark:bg-white/[0.08]">
                      <button
                        type="button"
                        data-testid="weighted-mode-nights"
                        onClick={() => setWeightedMode('nights')}
                        className={`min-h-[32px] px-3.5 rounded-full text-xs font-semibold transition-all ${
                          weightedMode === 'nights'
                            ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm ring-1 ring-slate-900/10 dark:ring-white/15'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        Per Night
                      </button>
                      <button
                        type="button"
                        data-testid="weighted-mode-family"
                        onClick={() => setWeightedMode('family')}
                        className={`min-h-[32px] px-3.5 rounded-full text-xs font-semibold transition-all ${
                          weightedMode === 'family'
                            ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm ring-1 ring-slate-900/10 dark:ring-white/15'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        Adults &amp; Kids
                      </button>
                    </div>
                    {weightedMode === 'family' && (
                      <div className="flex items-center gap-1.5 text-xs">
                        <label
                          htmlFor="expense-child-weight"
                          className="text-slate-600 dark:text-slate-300 whitespace-nowrap"
                        >
                          Child weight:
                        </label>
                        <select
                          id="expense-child-weight"
                          value={childWeightInput}
                          onChange={(e) => setChildWeightInput(e.target.value)}
                          className="h-8 px-2 rounded-lg liquid-glass-input text-xs font-mono font-semibold text-slate-900 dark:text-slate-100"
                        >
                          <option value="0" className="bg-white dark:bg-slate-900">0× (free)</option>
                          <option value="0.25" className="bg-white dark:bg-slate-900">0.25×</option>
                          <option value="0.5" className="bg-white dark:bg-slate-900">0.5× (half)</option>
                          <option value="0.75" className="bg-white dark:bg-slate-900">0.75×</option>
                          <option value="1" className="bg-white dark:bg-slate-900">1× (full)</option>
                        </select>
                      </div>
                    )}
                  </div>
                )}

                {splitMode === 'itemized' ? (
                  <ItemizedBillEditor
                    items={draftItems}
                    taxInput={itemizedTaxInput}
                    tipInput={itemizedTipInput}
                    extrasSplit={itemizedExtrasSplit}
                    members={members}
                    inputCurrency={expenseCurrency}
                    tripCurrency={currency}
                    exchangeRate={validExchangeRate || 1}
                    calculation={itemizedCalc}
                    onAddItem={handleAddDraftItem}
                    onRemoveItem={handleRemoveDraftItem}
                    onUpdateItemName={handleUpdateDraftItemName}
                    onUpdateItemAmount={handleUpdateDraftItemAmount}
                    onToggleClaimant={handleToggleItemClaimant}
                    onToggleClaimAll={handleToggleItemClaimAll}
                    onChangeTax={setItemizedTaxInput}
                    onChangeTip={setItemizedTipInput}
                    onChangeExtrasSplit={setItemizedExtrasSplit}
                  />
                ) : (
                  /* Member Checkboxes + Live Share Preview */
                  <div className="liquid-glass-subtle rounded-2xl divide-y divide-slate-900/[0.06] dark:divide-white/[0.08] max-h-60 overflow-y-auto">
                    {members.map((member) => {
                      const checked = participantIds.includes(member.id);
                      const equalShare = equalShareMap.get(member.id) ?? 0;
                      const weightedShare = weightedShareMap.get(member.id) ?? 0;

                      return (
                        <div
                          key={member.id}
                          className={`px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                            checked ? 'bg-white/45 dark:bg-white/[0.06]' : 'bg-transparent'
                          }`}
                        >
                          <label className="flex items-center gap-3 cursor-pointer flex-1 min-w-0 py-1">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleParticipant(member.id)}
                              className="h-4 w-4 rounded border-slate-300 dark:border-white/20 text-emerald-600 focus:ring-emerald-600"
                            />
                            <span
                              className={`text-sm truncate ${
                                checked ? 'font-medium text-slate-900 dark:text-white' : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {member.name}
                            </span>
                          </label>

                          {checked && splitMode === 'equal' && (
                            <div className="text-right font-mono tabular-nums shrink-0">
                              <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                                {formatMoney(equalShare, currency)}
                              </span>
                              {isForeignCurrency && (
                                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                  {formatMoney(
                                    origEqualShareMap.get(member.id) ?? 0,
                                    expenseCurrency
                                  )}
                                </div>
                              )}
                            </div>
                          )}

                          {checked && splitMode === 'exact' && (
                            <div className="flex items-center gap-1 shrink-0">
                              <span className="text-xs text-slate-400 dark:text-slate-500 font-mono">
                                {inputSymbol.trim()}
                              </span>
                              <input
                                type="number"
                                step={amountStep}
                                min="0"
                                aria-label={`Exact amount for ${member.name}`}
                                value={exactAmounts[member.id] ?? ''}
                                onChange={(e) =>
                                  setExactAmounts((prev) => ({
                                    ...prev,
                                    [member.id]: e.target.value,
                                  }))
                                }
                                placeholder={amountPlaceholder}
                                className="w-24 h-8 px-2 rounded-lg liquid-glass-input font-mono text-xs text-right tabular-nums text-slate-900 dark:text-slate-100 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                              />
                            </div>
                          )}

                          {checked && splitMode === 'percentage' && (
                            <div className="flex items-center gap-1 shrink-0">
                              <input
                                type="number"
                                step="0.1"
                                min="0"
                                max="100"
                                aria-label={`Percentage for ${member.name}`}
                                value={percentages[member.id] ?? ''}
                                onChange={(e) =>
                                  setPercentages((prev) => ({
                                    ...prev,
                                    [member.id]: e.target.value,
                                  }))
                                }
                                placeholder="0"
                                className="w-20 h-8 px-2 rounded-lg liquid-glass-input font-mono text-xs text-right tabular-nums text-slate-900 dark:text-slate-100 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                              />
                              <span className="text-xs text-slate-400 dark:text-slate-500 font-mono">%</span>
                            </div>
                          )}

                          {checked && splitMode === 'shares' && (
                            <div className="flex items-center gap-2 shrink-0">
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  step="0.5"
                                  min="0"
                                  max="1000"
                                  aria-label={`Shares for ${member.name}`}
                                  value={sharesInputs[member.id] ?? '1'}
                                  onChange={(e) =>
                                    setSharesInputs((prev) => ({
                                      ...prev,
                                      [member.id]: e.target.value,
                                    }))
                                  }
                                  className="w-16 h-8 px-2 rounded-lg liquid-glass-input font-mono text-xs text-right tabular-nums text-slate-900 dark:text-slate-100"
                                />
                                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                  sh
                                </span>
                              </div>
                              {convertedTripAmount > 0 && (
                                <span className="text-xs font-mono tabular-nums font-medium text-slate-700 dark:text-slate-200 min-w-[64px] text-right">
                                  {formatMoney(weightedShare, currency)}
                                </span>
                              )}
                            </div>
                          )}

                          {checked && splitMode === 'weighted' && weightedMode === 'nights' && (
                            <div className="flex items-center gap-2 shrink-0">
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  step="1"
                                  min="0"
                                  max="365"
                                  aria-label={`Nights stayed for ${member.name}`}
                                  value={nightsInputs[member.id] ?? '1'}
                                  onChange={(e) =>
                                    setNightsInputs((prev) => ({
                                      ...prev,
                                      [member.id]: e.target.value,
                                    }))
                                  }
                                  className="w-16 h-8 px-2 rounded-lg liquid-glass-input font-mono text-xs text-right tabular-nums text-slate-900 dark:text-slate-100"
                                />
                                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                  nights
                                </span>
                              </div>
                              {convertedTripAmount > 0 && (
                                <span className="text-xs font-mono tabular-nums font-medium text-slate-700 dark:text-slate-200 min-w-[64px] text-right">
                                  {formatMoney(weightedShare, currency)}
                                </span>
                              )}
                            </div>
                          )}

                          {checked && splitMode === 'weighted' && weightedMode === 'family' && (
                            <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                              <input
                                type="number"
                                step="1"
                                min="0"
                                max="50"
                                aria-label={`Adults for ${member.name}`}
                                value={adultsInputs[member.id] ?? '1'}
                                onChange={(e) =>
                                  setAdultsInputs((prev) => ({
                                    ...prev,
                                    [member.id]: e.target.value,
                                  }))
                                }
                                className="w-12 h-8 px-1.5 rounded-lg liquid-glass-input font-mono text-xs text-right tabular-nums text-slate-900 dark:text-slate-100"
                              />
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                A
                              </span>
                              <input
                                type="number"
                                step="1"
                                min="0"
                                max="50"
                                aria-label={`Children for ${member.name}`}
                                value={childrenInputs[member.id] ?? '0'}
                                onChange={(e) =>
                                  setChildrenInputs((prev) => ({
                                    ...prev,
                                    [member.id]: e.target.value,
                                  }))
                                }
                                className="w-12 h-8 px-1.5 rounded-lg liquid-glass-input font-mono text-xs text-right tabular-nums text-slate-900 dark:text-slate-100"
                              />
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                K
                              </span>
                              {convertedTripAmount > 0 && (
                                <span className="text-xs font-mono tabular-nums font-medium text-slate-700 dark:text-slate-200 min-w-[58px] text-right">
                                  {formatMoney(weightedShare, currency)}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Optional Place Pin for Expense Map & Timeline */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="expense-location-name"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    <MapPin className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    Place Pin (optional)
                  </label>
                  <button
                    type="button"
                    disabled={locatingGps}
                    onClick={() => {
                      if (typeof navigator === 'undefined' || !navigator.geolocation) return;
                      setLocatingGps(true);
                      navigator.geolocation.getCurrentPosition(
                        (pos) => {
                          setLocationCoords({
                            lat: Math.round(pos.coords.latitude * 100000) / 100000,
                            lng: Math.round(pos.coords.longitude * 100000) / 100000,
                          });
                          if (!locationName.trim()) {
                            setLocationName('Current Location');
                          }
                          setLocatingGps(false);
                        },
                        () => {
                          setLocatingGps(false);
                        },
                        { timeout: 6000 }
                      );
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50"
                  >
                    <Navigation className="h-3 w-3" aria-hidden="true" />
                    {locatingGps ? 'Locating…' : 'Use GPS coords'}
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    id="expense-location-name"
                    type="text"
                    maxLength={120}
                    value={locationName}
                    onChange={(e) => setLocationName(e.target.value)}
                    placeholder="e.g. Anjuna Beach, Thalassa"
                    className="w-full h-10 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                  />
                  <input
                    type="text"
                    maxLength={200}
                    value={locationAddress}
                    onChange={(e) => setLocationAddress(e.target.value)}
                    placeholder="Area or address (optional)"
                    aria-label="Place address"
                    className="w-full h-10 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {QUICK_LOCATION_PRESETS.slice(0, 5).map((preset) => (
                    <button
                      key={preset.name}
                      type="button"
                      onClick={() => {
                        setLocationName(preset.name);
                        setLocationAddress(preset.address);
                        setLocationCoords({ lat: preset.lat, lng: preset.lng });
                      }}
                      className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-slate-100 dark:bg-slate-800/90 text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-300 whitespace-nowrap shrink-0 transition-colors"
                    >
                      {preset.name}
                    </button>
                  ))}
                  {locationCoords && (
                    <span className="text-[10.5px] font-mono text-emerald-700 dark:text-emerald-400 whitespace-nowrap shrink-0">
                      ({locationCoords.lat.toFixed(3)}, {locationCoords.lng.toFixed(3)})
                    </span>
                  )}
                </div>
              </div>

              {/* Optional note */}
              <div>
                <label
                  htmlFor="expense-notes"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Notes (optional)
                </label>
                <input
                  id="expense-notes"
                  type="text"
                  maxLength={MAX_NOTES_LENGTH}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Receipt detail or context"
                  className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              {/* Live Budget Threshold Preview (80% / 100%) */}
              {budgetImpactAlerts.length > 0 && (() => {
                const hasOver = budgetImpactAlerts.some(
                  (a) => a.status === 'exceeded'
                );
                return (
                  <div
                    role="status"
                    data-testid="expense-budget-preview"
                    className={`rounded-2xl border px-3.5 py-3 space-y-1.5 text-xs ${
                      hasOver
                        ? 'bg-rose-50/90 dark:bg-rose-950/50 border-rose-200 dark:border-rose-500/35 text-rose-900 dark:text-rose-100'
                        : 'bg-amber-50/90 dark:bg-amber-950/50 border-amber-200 dark:border-amber-500/35 text-amber-950 dark:text-amber-100'
                    }`}
                  >
                    {budgetImpactAlerts.map((alert) => {
                      const isOver = alert.status === 'exceeded';
                      const Icon = isOver ? AlertOctagon : AlertTriangle;
                      return (
                        <div
                          key={alert.id}
                          className="flex items-start gap-2 leading-snug"
                        >
                          <Icon
                            className={`h-3.5 w-3.5 shrink-0 mt-0.5 ${
                              isOver
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-amber-700 dark:text-amber-400'
                            }`}
                            aria-hidden="true"
                          />
                          <span>
                            <strong className="font-semibold">
                              {alert.headline}:
                            </strong>{' '}
                            <span className="font-mono tabular-nums">
                              {alert.detail}
                            </span>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </>
          )}

          <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-5 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press"
            >
              Cancel
            </button>
            {members.length > 0 && (
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 min-h-[44px] px-5 rounded-full liquid-glass-primary text-white text-sm font-semibold glass-press whitespace-nowrap"
              >
                <Check className="h-4 w-4" aria-hidden="true" />
                {editingExpense
                  ? 'Save Changes'
                  : isRecurring
                  ? 'Save Recurring Expense'
                  : 'Save Expense'}
              </button>
            )}
          </div>
        </form>
    </Modal>
  );
}
