import { useEffect, useRef, useState } from 'react';
import {
  BookmarkPlus,
  ImagePlus,
  Loader2,
  Plus,
  Repeat,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { CurrencyCode, Member, PublicUser, Trip, TripTemplateId } from '../types/trip.ts';
import {
  CURRENCY_META,
  formatMoney,
  getDecimals,
  MAX_LEDGER_AMOUNT,
  roundAmount,
} from '../utils/ledger.ts';
import { getLocalDateString, isValidTripDateRange } from '../utils/dates.ts';
import { compressCoverImageFile } from '../utils/image.ts';
import {
  buildCustomGroupTemplateFromTrip,
  buildRecurringRulesFromBills,
  deleteCustomGroupTemplate,
  getTripCoverFallbackGradient,
  loadCustomGroupTemplates,
  saveCustomGroupTemplate,
  TRIP_EMOJI_CHOICES,
  TRIP_TEMPLATES,
  type CustomGroupTemplate,
  type StarterRecurringBill,
  type TripTemplate,
} from '../utils/tripTemplates.ts';
import {
  MAX_DESTINATION_LENGTH,
  MAX_TRIP_NAME_LENGTH,
} from '../utils/validation.ts';
import { Modal } from './Modal.tsx';

interface NewTripModalProps {
  open: boolean;
  activeTrip?: Trip | null;
  currentUser?: PublicUser | null;
  onClose: () => void;
  onCreateTrip: (trip: Trip) => Promise<void> | void;
  onCreateSampleTrip?: () => Promise<void> | void;
}

function createTripId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `trip_${crypto.randomUUID()}`;
  }
  return `trip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function NewTripModal({
  open,
  activeTrip = null,
  currentUser = null,
  onClose,
  onCreateTrip,
  onCreateSampleTrip,
}: NewTripModalProps) {
  const [selectedTemplateId, setSelectedTemplateId] = useState<TripTemplateId | ''>('');
  const [selectedCustomTemplate, setSelectedCustomTemplate] =
    useState<CustomGroupTemplate | null>(null);
  const [customTemplates, setCustomTemplates] = useState<CustomGroupTemplate[]>([]);
  const [seedRecurringBills, setSeedRecurringBills] = useState(true);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [destination, setDestination] = useState('');
  const [emoji, setEmoji] = useState('');
  const [coverImage, setCoverImage] = useState('');
  const [coverPreviewFailed, setCoverPreviewFailed] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [currency, setCurrency] = useState<CurrencyCode>('USD');
  const [startDate, setStartDate] = useState(() => getLocalDateString());
  const [endDate, setEndDate] = useState(() => getLocalDateString(new Date(), 4));
  const [budgetInput, setBudgetInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [loadingSample, setLoadingSample] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const coverInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setSelectedTemplateId('');
    setSelectedCustomTemplate(null);
    setCustomTemplates(loadCustomGroupTemplates());
    setSeedRecurringBills(true);
    setSavedNotice(null);
    setName('');
    setDestination('');
    setEmoji('');
    setCoverImage('');
    setCoverPreviewFailed(false);
    setUploadingCover(false);
    setCurrency('USD');
    setStartDate(getLocalDateString());
    setEndDate(getLocalDateString(new Date(), 4));
    setBudgetInput('');
    setSubmitting(false);
    setLoadingSample(false);
    setError(null);
  }, [open]);

  const applyTemplate = (tpl: TripTemplate) => {
    setSelectedTemplateId(tpl.id);
    setSelectedCustomTemplate(null);
    setSeedRecurringBills(Boolean(tpl.starterRecurringBills?.length));
    setName(tpl.defaultName);
    setDestination(tpl.destination);
    setEmoji(tpl.emoji);
    setCoverImage(tpl.coverImage);
    setCoverPreviewFailed(false);
    setCurrency(tpl.currency);
    const today = getLocalDateString();
    setStartDate(today);
    setEndDate(getLocalDateString(new Date(), tpl.durationDays));
    setBudgetInput(String(tpl.suggestedBudget));
    setError(null);
  };

  const applyCustomTemplate = (tpl: CustomGroupTemplate) => {
    setSelectedTemplateId('');
    setSelectedCustomTemplate(tpl);
    setSeedRecurringBills(tpl.recurringBills.length > 0);
    setName(tpl.name.replace(/\s+Template$/i, ''));
    setDestination(tpl.destination);
    setEmoji(tpl.emoji);
    setCoverImage('');
    setCoverPreviewFailed(false);
    setCurrency(tpl.currency);
    const today = getLocalDateString();
    setStartDate(today);
    setEndDate(getLocalDateString(new Date(), tpl.durationDays));
    setBudgetInput(tpl.suggestedBudget ? String(tpl.suggestedBudget) : '');
    setError(null);
  };

  const handleSaveCurrentTripAsTemplate = () => {
    if (!activeTrip) return;
    const tpl = buildCustomGroupTemplateFromTrip(activeTrip);
    const next = saveCustomGroupTemplate(tpl);
    setCustomTemplates(next);
    setSavedNotice(`Saved "${tpl.name}" with ${tpl.members.length} members.`);
  };

  const handleUploadCover = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setUploadingCover(true);
    try {
      const compressed = await compressCoverImageFile(file);
      setCoverImage(compressed);
      setCoverPreviewFailed(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to process selected cover photo.'
      );
    } finally {
      setUploadingCover(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || uploadingCover) return;
    const cleanName = name.trim();
    if (!cleanName || cleanName.length > MAX_TRIP_NAME_LENGTH) {
      setError(
        `Please enter a trip name (max ${MAX_TRIP_NAME_LENGTH} characters).`
      );
      return;
    }
    const cleanDest = destination.trim();
    if (cleanDest.length > MAX_DESTINATION_LENGTH) {
      setError(
        `Destination must be at most ${MAX_DESTINATION_LENGTH} characters.`
      );
      return;
    }
    if (!isValidTripDateRange(startDate, endDate)) {
      setError('Please select valid start and end dates (end date must be on or after start date).');
      return;
    }
    let tripBudget: Trip['budget'];
    const trimmedBudget = budgetInput.trim();
    if (trimmedBudget !== '') {
      const parsedBudget = Number(trimmedBudget);
      if (!Number.isFinite(parsedBudget) || parsedBudget <= 0) {
        setError('Trip budget must be a positive number (or leave blank).');
        return;
      }
      if (parsedBudget > MAX_LEDGER_AMOUNT) {
        setError(
          `Trip budget cannot exceed ${formatMoney(MAX_LEDGER_AMOUNT, currency)}.`
        );
        return;
      }
      const roundedBudget = roundAmount(parsedBudget, currency);
      if (roundedBudget <= 0) {
        setError('Trip budget must be greater than zero.');
        return;
      }
      tripBudget = { tripLimit: roundedBudget };
    }

    const createdAtIso = new Date().toISOString();
    const seededMembers: Member[] = [];
    if (selectedCustomTemplate && selectedCustomTemplate.members.length > 0) {
      selectedCustomTemplate.members.forEach((m, idx) => {
        seededMembers.push({
          id: `mem_${Date.now().toString(36)}_${idx}`,
          ...(idx === 0 && currentUser?.id ? { userId: currentUser.id } : {}),
          role: idx === 0 ? 'owner' : 'editor',
          name: m.name,
          email: m.email,
          phone: m.phone,
          emailConfirmationStatus: 'none',
          paymentHandles: {
            ...(m.upiId ? { upiId: m.upiId } : {}),
            cashEnabled: true,
          },
          createdAt: createdAtIso,
        });
      });
    } else if (
      seedRecurringBills &&
      selectedTemplateId &&
      TRIP_TEMPLATES.find((t) => t.id === selectedTemplateId)?.starterRecurringBills?.length &&
      currentUser
    ) {
      seededMembers.push({
        id: `mem_${Date.now().toString(36)}_0`,
        userId: currentUser.id,
        role: 'owner',
        name: currentUser.name,
        email: currentUser.email,
        phone: currentUser.phone,
        emailConfirmationStatus: 'none',
        paymentHandles: { cashEnabled: true },
        createdAt: createdAtIso,
      });
    }

    const activeStarterBills: StarterRecurringBill[] = selectedCustomTemplate
      ? selectedCustomTemplate.recurringBills
      : TRIP_TEMPLATES.find((t) => t.id === selectedTemplateId)?.starterRecurringBills ?? [];

    const recurringExpenses =
      seedRecurringBills && activeStarterBills.length > 0 && seededMembers.length > 0
        ? buildRecurringRulesFromBills({
            bills: activeStarterBills,
            members: seededMembers,
            currency,
            startDate,
            endDate,
          })
        : undefined;

    const newTrip: Trip = {
      id: createTripId(),
      version: 1,
      name: cleanName,
      destination: cleanDest || 'Group Trip',
      ...(emoji.trim() ? { emoji: emoji.trim() } : {}),
      ...(coverImage ? { coverImage } : {}),
      ...(selectedTemplateId ? { templateId: selectedTemplateId } : {}),
      startDate,
      endDate,
      currency,
      ...(tripBudget ? { budget: tripBudget } : {}),
      members: seededMembers,
      expenses: [],
      ...(recurringExpenses && recurringExpenses.length > 0 ? { recurringExpenses } : {}),
      settlements: [],
      createdAt: createdAtIso,
    };

    setError(null);
    setSubmitting(true);
    try {
      await onCreateTrip(newTrip);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to create trip right now.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!submitting && !loadingSample) onClose();
      }}
      labelledBy="new-trip-title"
      maxWidthClass="max-w-lg"
      backdropClassName="items-end sm:items-center p-0 sm:p-4 bg-slate-900/35 dark:bg-black/60 backdrop-blur-md"
      panelClassName="liquid-glass-strong rounded-t-[28px] sm:rounded-[26px] max-h-[92dvh] flex flex-col"
    >
      <div className="px-5 sm:px-6 py-4 border-b border-slate-900/[0.06] dark:border-white/[0.08] flex items-center justify-between shrink-0">
        <div>
          <h2 id="new-trip-title" className="text-lg font-semibold text-slate-900 dark:text-white">
            Create New Trip
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Start from a quick template or customize your own
          </p>
        </div>
        <button
          type="button"
          disabled={submitting || loadingSample}
          onClick={onClose}
          aria-label="Close new trip modal"
          className="min-h-[44px] min-w-[44px] -mr-2 inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white glass-press"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <form onSubmit={handleSubmit} noValidate className="p-5 sm:p-6 space-y-4 overflow-y-auto">
        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-2xl bg-rose-50/90 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-500/30 text-sm text-rose-700 dark:text-rose-300 animate-banner-in"
          >
            {error}
          </div>
        )}

        {/* Quick Templates */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Trip Templates
            </span>
            {onCreateSampleTrip && (
              <button
                type="button"
                disabled={submitting || loadingSample}
                onClick={async () => {
                  setLoadingSample(true);
                  setError(null);
                  try {
                    await onCreateSampleTrip();
                    onClose();
                  } catch (err) {
                    setError(
                      err instanceof Error
                        ? err.message
                        : 'Unable to load sample trip.'
                    );
                  } finally {
                    setLoadingSample(false);
                  }
                }}
                className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                {loadingSample ? 'Loading demo...' : 'Try filled Goa sample'}
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {TRIP_TEMPLATES.map((tpl) => {
              const active = selectedTemplateId === tpl.id;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  data-testid={`trip-template-${tpl.id}`}
                  onClick={() => applyTemplate(tpl)}
                  className={`group relative rounded-2xl overflow-hidden text-left transition-all glass-press border ${
                    active
                      ? 'border-emerald-500 ring-2 ring-emerald-500/35'
                      : 'border-slate-900/[0.08] dark:border-white/[0.1] hover:border-emerald-500/50'
                  }`}
                >
                  <div
                    className="h-14 w-full relative overflow-hidden"
                    style={{ backgroundImage: tpl.fallbackGradient }}
                  >
                    <img
                      src={tpl.coverImage}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/30 to-transparent" />
                    {tpl.isRecurringGroup && (
                      <span className="absolute top-1.5 right-1.5 inline-flex items-center gap-0.5 rounded-full bg-emerald-600/90 px-1.5 py-0.5 text-[9px] font-bold text-white">
                        <Repeat className="h-2.5 w-2.5" aria-hidden="true" />
                        Group
                      </span>
                    )}
                    <div className="absolute bottom-1.5 left-2 right-2 flex items-center gap-1 text-white">
                      <span className="text-sm leading-none" aria-hidden="true">
                        {tpl.emoji}
                      </span>
                      <span className="text-xs font-semibold truncate drop-shadow">
                        {tpl.label}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Starter Recurring Bills toggle for recurring group presets or custom templates */}
          {((selectedTemplateId &&
            (TRIP_TEMPLATES.find((t) => t.id === selectedTemplateId)?.starterRecurringBills
              ?.length ?? 0) > 0) ||
            (selectedCustomTemplate &&
              selectedCustomTemplate.recurringBills.length > 0)) && (
            <label className="flex items-center gap-2 rounded-xl border border-emerald-200/80 dark:border-emerald-900/50 bg-emerald-50/60 dark:bg-emerald-950/30 px-3 py-2 text-xs text-emerald-900 dark:text-emerald-200 cursor-pointer">
              <input
                type="checkbox"
                checked={seedRecurringBills}
                onChange={(e) => setSeedRecurringBills(e.target.checked)}
                className="rounded border-emerald-400 text-emerald-600 focus:ring-emerald-500"
              />
              <Repeat className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>
                Auto-add starter recurring bills (rent, groceries, fuel) for this group
              </span>
            </label>
          )}

          {/* Reusable Saved Group Templates (Flatmates / Regular Friend Groups) */}
          {(customTemplates.length > 0 || activeTrip) && (
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  Saved Group Templates
                </span>
                {activeTrip && (
                  <button
                    type="button"
                    onClick={handleSaveCurrentTripAsTemplate}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap"
                  >
                    <BookmarkPlus className="h-3.5 w-3.5" />
                    Save &ldquo;{activeTrip.name.slice(0, 18)}&rdquo;
                  </button>
                )}
              </div>
              {savedNotice && (
                <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                  {savedNotice}
                </p>
              )}
              {customTemplates.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {customTemplates.map((ct) => {
                    const active = selectedCustomTemplate?.id === ct.id;
                    return (
                      <div
                        key={ct.id}
                        className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 text-xs ${
                          active
                            ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 font-semibold'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => applyCustomTemplate(ct)}
                          className="inline-flex items-center gap-1.5"
                        >
                          <span>{ct.emoji}</span>
                          <span>{ct.name}</span>
                          <span className="text-[10px] text-slate-400">
                            ({ct.members.length})
                          </span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete saved template ${ct.name}`}
                          onClick={() => {
                            setCustomTemplates(deleteCustomGroupTemplate(ct.id));
                            if (selectedCustomTemplate?.id === ct.id) {
                              setSelectedCustomTemplate(null);
                            }
                          }}
                          className="text-slate-400 hover:text-rose-500 ml-0.5"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Cover Photo Preview + Custom Upload */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Cover Photo &amp; Emoji (optional)
            </span>
            <div className="flex items-center gap-2">
              <input
                ref={coverInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleUploadCover}
                className="sr-only"
              />
              <button
                type="button"
                disabled={uploadingCover}
                onClick={() => coverInputRef.current?.click()}
                className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50"
              >
                <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                {uploadingCover ? 'Optimizing...' : 'Upload cover'}
              </button>
              {coverImage && (
                <button
                  type="button"
                  onClick={() => {
                    setCoverImage('');
                    setCoverPreviewFailed(false);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400"
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                  Remove
                </button>
              )}
            </div>
          </div>

          {coverImage && (
            <div
              className="relative h-28 w-full rounded-2xl overflow-hidden border border-slate-900/[0.08] dark:border-white/[0.1]"
              style={{
                backgroundImage: getTripCoverFallbackGradient({
                  templateId: selectedTemplateId || undefined,
                  coverImage,
                }),
              }}
            >
              {!coverPreviewFailed && (
                <img
                  src={coverImage}
                  alt="Selected trip cover preview"
                  referrerPolicy="no-referrer"
                  onError={() => setCoverPreviewFailed(true)}
                  className="h-full w-full object-cover"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-slate-950/25 to-transparent" />
              <div className="absolute bottom-2.5 left-3.5 right-3.5 text-white">
                <div className="text-sm font-bold truncate flex items-center gap-1.5">
                  {emoji && <span aria-hidden="true">{emoji}</span>}
                  <span className="truncate">{name.trim() || 'Your Trip Name'}</span>
                </div>
                <div className="text-[11px] text-white/85 truncate">
                  {destination.trim() || 'Destination'} · {currency}
                </div>
              </div>
            </div>
          )}

          <div className="flex items-center gap-1.5 flex-wrap">
            {TRIP_EMOJI_CHOICES.map((choice) => {
              const selected = emoji === choice;
              return (
                <button
                  key={choice}
                  type="button"
                  onClick={() => setEmoji(selected ? '' : choice)}
                  aria-label={`Select trip emoji ${choice}`}
                  aria-pressed={selected}
                  className={`h-8 w-8 rounded-full inline-flex items-center justify-center text-base transition-all glass-press ${
                    selected
                      ? 'bg-emerald-500/20 ring-2 ring-emerald-500 scale-105'
                      : 'liquid-glass-subtle hover:bg-white/80 dark:hover:bg-white/15'
                  }`}
                >
                  {choice}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label
            htmlFor="new-trip-name"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
          >
            Trip Name
          </label>
          <input
            id="new-trip-name"
            type="text"
            maxLength={MAX_TRIP_NAME_LENGTH}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Goa Beach Weekend"
            className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
            autoFocus
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="new-trip-dest"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Destination
            </label>
            <input
              id="new-trip-dest"
              type="text"
              maxLength={MAX_DESTINATION_LENGTH}
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              placeholder="Goa, India"
              className="w-full h-11 px-3.5 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="new-trip-currency"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Currency
            </label>
            <select
              id="new-trip-currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
              className="w-full h-11 px-3 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
            >
              {(Object.keys(CURRENCY_META) as CurrencyCode[]).map((code) => (
                <option key={code} value={code} className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                  {CURRENCY_META[code].label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="new-trip-start"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Start Date
            </label>
            <input
              id="new-trip-start"
              type="date"
              required
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full h-11 px-3 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label
              htmlFor="new-trip-end"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              End Date
            </label>
            <input
              id="new-trip-end"
              type="date"
              required
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full h-11 px-3 rounded-2xl liquid-glass-input text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <div>
          <div className="flex items-baseline justify-between gap-2 mb-1.5">
            <label
              htmlFor="new-trip-budget"
              className="text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Trip Budget (optional)
            </label>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Alerts at 80% &amp; 100%
            </span>
          </div>
          <div className="relative">
            <span
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-mono font-semibold text-slate-500 dark:text-slate-400"
              aria-hidden="true"
            >
              {(CURRENCY_META[currency]?.symbol ?? '$').trim()}
            </span>
            <input
              id="new-trip-budget"
              type="number"
              inputMode="decimal"
              min="0"
              step={getDecimals(currency) === 0 ? '1' : '0.01'}
              value={budgetInput}
              onChange={(e) => setBudgetInput(e.target.value)}
              placeholder={getDecimals(currency) === 0 ? 'e.g. 50000' : 'e.g. 2000.00'}
              className={`w-full h-11 ${
                (CURRENCY_META[currency]?.symbol ?? '$').trim().length >= 3
                  ? 'pl-14'
                  : (CURRENCY_META[currency]?.symbol ?? '$').trim().length === 2
                  ? 'pl-10'
                  : 'pl-8'
              } pr-3.5 rounded-2xl liquid-glass-input text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100`}
            />
          </div>
        </div>

        <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-900/[0.06] dark:border-white/[0.08]">
          <button
            type="button"
            disabled={submitting || loadingSample}
            onClick={onClose}
            className="min-h-[44px] px-5 rounded-full liquid-glass-btn text-sm font-medium text-slate-700 dark:text-slate-200 glass-press"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || loadingSample || uploadingCover}
            className="inline-flex items-center gap-1.5 min-h-[44px] px-5 rounded-full liquid-glass-primary text-white text-sm font-semibold glass-press whitespace-nowrap disabled:opacity-60"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Plus className="h-4 w-4" aria-hidden="true" />
            )}
            {submitting ? 'Creating...' : 'Create Trip'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
