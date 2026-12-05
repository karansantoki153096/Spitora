import type {
  CurrencyCode,
  Expense,
  ExpenseCategory,
  Member,
  PublicUser,
  RecurrenceFrequency,
  RecurringExpenseRule,
  Settlement,
  Trip,
  TripChatMessage,
  TripTemplateId,
} from '../types/trip.ts';
import { createActivityEntry } from './activity.ts';
import { computeEqualShares } from './ledger.ts';

function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export interface StarterRecurringBill {
  description: string;
  amount: number;
  category: ExpenseCategory;
  frequency: RecurrenceFrequency;
  notes?: string;
}

export interface TripTemplate {
  id: TripTemplateId;
  label: string;
  defaultName: string;
  destination: string;
  emoji: string;
  coverImage: string;
  currency: CurrencyCode;
  suggestedBudget: number;
  durationDays: number;
  tagline: string;
  fallbackGradient: string;
  isRecurringGroup?: boolean;
  starterRecurringBills?: StarterRecurringBill[];
}

export interface CustomGroupTemplateMember {
  name: string;
  email: string;
  phone: string;
  upiId?: string;
}

export interface CustomGroupTemplate {
  id: string;
  name: string;
  destination: string;
  emoji: string;
  currency: CurrencyCode;
  suggestedBudget?: number;
  durationDays: number;
  members: CustomGroupTemplateMember[];
  recurringBills: StarterRecurringBill[];
  createdAt: string;
}

export const CUSTOM_GROUP_TEMPLATES_KEY = 'settletrip_custom_group_templates_v1';

export const MAX_TRIP_EMOJI_LENGTH = 16;
export const MAX_TRIP_COVER_DATA_URL_LENGTH = 460_000;

export const TRIP_TEMPLATES: TripTemplate[] = [
  {
    id: 'goa',
    label: 'Goa',
    defaultName: 'Goa Beach Getaway',
    destination: 'North & South Goa, India',
    emoji: '🏖️',
    coverImage: '/src/assets/images/trip_cover_goa_1795859568188.jpg',
    currency: 'INR',
    suggestedBudget: 40000,
    durationDays: 4,
    tagline: 'Beach shacks, scooters & villa stay',
    fallbackGradient: 'linear-gradient(135deg, #0c4a6e 0%, #0e7490 48%, #c2410c 100%)',
  },
  {
    id: 'manali',
    label: 'Manali',
    defaultName: 'Manali Mountain Escape',
    destination: 'Old Manali & Solang Valley',
    emoji: '🏔️',
    coverImage: '/src/assets/images/trip_cover_manali_1795859569439.jpg',
    currency: 'INR',
    suggestedBudget: 35000,
    durationDays: 5,
    tagline: 'Pine cabins, cafes & mountain cabs',
    fallbackGradient: 'linear-gradient(135deg, #0f172a 0%, #1e3a5f 52%, #047857 100%)',
  },
  {
    id: 'roadtrip',
    label: 'Road Trip',
    defaultName: 'Weekend Road Trip',
    destination: 'Coastal & Hill Highway',
    emoji: '🚗',
    coverImage: '/src/assets/images/trip_cover_roadtrip_1795859570985.jpg',
    currency: 'INR',
    suggestedBudget: 25000,
    durationDays: 3,
    tagline: 'Fuel splits, highway tolls & dhaba stops',
    fallbackGradient: 'linear-gradient(135deg, #1c1917 0%, #7c2d12 52%, #b45309 100%)',
  },
  {
    id: 'flatmates',
    label: 'Flatmates',
    defaultName: 'Flatmates Monthly Ledger',
    destination: 'Shared Apartment',
    emoji: '🏠',
    coverImage: '/src/assets/images/trip_cover_flatmates_1795859571701.jpg',
    currency: 'INR',
    suggestedBudget: 36000,
    durationDays: 30,
    tagline: 'Rent, Wi-Fi, groceries & utilities',
    fallbackGradient: 'linear-gradient(135deg, #1e293b 0%, #334155 50%, #0f766e 100%)',
    isRecurringGroup: true,
    starterRecurringBills: [
      {
        description: 'Weekly Shared Groceries & Milk',
        amount: 2400,
        category: 'Food & Drinks',
        frequency: 'weekly',
        notes: 'Household staples, veggies & water cans',
      },
      {
        description: 'Housekeeping & Utilities Pool',
        amount: 1500,
        category: 'Stay',
        frequency: 'weekly',
        notes: 'Maid, broadband & electricity top-up',
      },
    ],
  },
  {
    id: 'dinner_crew',
    label: 'Dinner Crew',
    defaultName: 'Friday Dinner & Hangout Crew',
    destination: 'Local Cafes & Restaurants',
    emoji: '🍜',
    coverImage: '/src/assets/images/trip_cover_flatmates_1795859571701.jpg',
    currency: 'INR',
    suggestedBudget: 16000,
    durationDays: 30,
    tagline: 'Weekly dinners, coffee runs & movie nights',
    fallbackGradient: 'linear-gradient(135deg, #31102f 0%, #7c2d12 52%, #d97706 100%)',
    isRecurringGroup: true,
    starterRecurringBills: [
      {
        description: 'Friday Group Dinner Tab',
        amount: 3200,
        category: 'Food & Drinks',
        frequency: 'weekly',
        notes: 'Weekly regular friend-group dinner split',
      },
    ],
  },
  {
    id: 'carpool',
    label: 'Carpool Crew',
    defaultName: 'Office Carpool & Fuel Pool',
    destination: 'Daily Commute Route',
    emoji: '🚙',
    coverImage: '/src/assets/images/trip_cover_roadtrip_1795859570985.jpg',
    currency: 'INR',
    suggestedBudget: 12000,
    durationDays: 30,
    tagline: 'Weekly fuel refills, FASTag tolls & parking',
    fallbackGradient: 'linear-gradient(135deg, #0f172a 0%, #1d4ed8 50%, #0ea5e9 100%)',
    isRecurringGroup: true,
    starterRecurringBills: [
      {
        description: 'Weekly Fuel & FASTag Refill',
        amount: 2500,
        category: 'Transport',
        frequency: 'weekly',
        notes: 'Shared weekday commute petrol & toll pass',
      },
    ],
  },
];

export const TRIP_EMOJI_CHOICES: string[] = [
  '🏖️',
  '🏔️',
  '🚗',
  '🏠',
  '✈️',
  '🍜',
  '🏕️',
  '🎉',
  '⛵',
  '🎿',
  '🌆',
  '🚙',
];

const VALID_TEMPLATE_IDS = new Set<TripTemplateId>(
  TRIP_TEMPLATES.map((t) => t.id)
);

const PRESET_COVER_PATHS = new Set<string>(
  TRIP_TEMPLATES.map((t) => t.coverImage)
);

const COVER_DATA_URL_REGEX = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;

export function isValidTripTemplateId(value: unknown): value is TripTemplateId {
  return typeof value === 'string' && VALID_TEMPLATE_IDS.has(value as TripTemplateId);
}

export function getTripTemplateById(
  id?: TripTemplateId | string | null
): TripTemplate | undefined {
  if (!id) return undefined;
  return TRIP_TEMPLATES.find((t) => t.id === id);
}

export function getTripCoverFallbackGradient(trip: {
  templateId?: TripTemplateId;
  coverImage?: string;
}): string {
  const byTemplate = getTripTemplateById(trip.templateId);
  if (byTemplate) return byTemplate.fallbackGradient;
  const byCover = TRIP_TEMPLATES.find((t) => t.coverImage === trip.coverImage);
  if (byCover) return byCover.fallbackGradient;
  return 'linear-gradient(135deg, #0f172a 0%, #1e293b 50%, #0f766e 100%)';
}

export function isAllowedTripCoverImage(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (PRESET_COVER_PATHS.has(trimmed)) return true;
  if (trimmed.length > MAX_TRIP_COVER_DATA_URL_LENGTH) return false;
  return COVER_DATA_URL_REGEX.test(trimmed);
}

export function buildRecurringRulesFromBills(params: {
  bills: StarterRecurringBill[];
  members: Member[];
  currency: CurrencyCode;
  startDate: string;
  endDate: string;
}): RecurringExpenseRule[] {
  if (!params.bills.length || !params.members.length) return [];
  const payerId = params.members[0].id;
  const participantIds = params.members.map((m) => m.id);
  const createdAt = new Date().toISOString();

  return params.bills.map((bill) => ({
    id: generateId('rec'),
    description: bill.description,
    amount: bill.amount,
    category: bill.category,
    paidByMemberId: payerId,
    splitMode: 'equal',
    participantIds,
    shares: computeEqualShares(bill.amount, participantIds, params.currency),
    notes: bill.notes,
    frequency: bill.frequency,
    startDate: params.startDate,
    endDate: params.endDate,
    paused: false,
    generatedDates: [],
    createdAt,
  }));
}

export function buildCustomGroupTemplateFromTrip(
  trip: Trip,
  customName?: string
): CustomGroupTemplate {
  const startMs = Date.parse(`${trip.startDate.slice(0, 10)}T00:00:00Z`);
  const endMs = Date.parse(`${trip.endDate.slice(0, 10)}T00:00:00Z`);
  const diffDays =
    Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs
      ? Math.max(1, Math.min(90, Math.round((endMs - startMs) / 86_400_000) + 1))
      : 30;

  return {
    id: generateId('gtpl'),
    name: (customName?.trim() || `${trip.name} Template`).slice(0, 80),
    destination: trip.destination || 'Shared Group',
    emoji: trip.emoji || '🏠',
    currency: trip.currency,
    suggestedBudget: trip.budget?.tripLimit,
    durationDays: diffDays,
    members: trip.members.map((m) => ({
      name: m.name,
      email: m.email,
      phone: m.phone,
      ...(m.paymentHandles?.upiId ? { upiId: m.paymentHandles.upiId } : {}),
    })),
    recurringBills: (trip.recurringExpenses ?? []).map((r) => ({
      description: r.description,
      amount: r.amount,
      category: r.category,
      frequency: r.frequency,
      notes: r.notes,
    })),
    createdAt: new Date().toISOString(),
  };
}

export function loadCustomGroupTemplates(): CustomGroupTemplate[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_GROUP_TEMPLATES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is CustomGroupTemplate =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        Array.isArray(item.members)
    );
  } catch {
    return [];
  }
}

export function saveCustomGroupTemplate(
  template: CustomGroupTemplate
): CustomGroupTemplate[] {
  const existing = loadCustomGroupTemplates().filter((t) => t.id !== template.id);
  const next = [template, ...existing].slice(0, 20);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(CUSTOM_GROUP_TEMPLATES_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors.
    }
  }
  return next;
}

export function deleteCustomGroupTemplate(templateId: string): CustomGroupTemplate[] {
  const next = loadCustomGroupTemplates().filter((t) => t.id !== templateId);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(CUSTOM_GROUP_TEMPLATES_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage write errors.
    }
  }
  return next;
}

function isoDateWithOffset(base: Date, offsetDays: number): string {
  const next = new Date(base.getTime() + offsetDays * 86_400_000);
  return next.toISOString().slice(0, 10);
}

/**
 * Builds a realistic sample Goa trip with members (including UPI IDs),
 * multi-category expenses with place pins, starter trip chat, budget, and a partial settlement
 * so new users can immediately explore charts, debt graph, map/timeline, chat, and UPI pay.
 */
export function buildSampleOnboardingTrip(
  user?: Pick<PublicUser, 'id' | 'name' | 'email' | 'phone'> | null,
  now: Date = new Date()
): Trip {
  const goaTemplate = TRIP_TEMPLATES[0];
  const createdAt = now.toISOString();
  const startDate = isoDateWithOffset(now, -2);
  const endDate = isoDateWithOffset(now, 2);

  const ownerMemberId = generateId('mem');
  const aaravId = generateId('mem');
  const priyaId = generateId('mem');
  const kabirId = generateId('mem');

  const ownerName = user?.name?.trim() || 'You';
  const ownerEmail = user?.email?.trim() || '';
  const ownerPhone = user?.phone?.trim() || '';

  const members: Member[] = [
    {
      id: ownerMemberId,
      ...(user?.id ? { userId: user.id } : {}),
      role: 'owner',
      name: ownerName,
      email: ownerEmail,
      phone: ownerPhone,
      emailConfirmationStatus: 'none',
      paymentHandles: {
        stripeEnabled: true,
        cashEnabled: true,
      },
      createdAt,
    },
    {
      id: aaravId,
      role: 'editor',
      name: 'Aarav Sharma',
      email: 'aarav.sample@settletrip.demo',
      phone: '',
      emailConfirmationStatus: 'none',
      paymentHandles: {
        upiId: 'aarav.sharma@okicici',
        stripeEnabled: true,
        cashEnabled: true,
      },
      createdAt,
    },
    {
      id: priyaId,
      role: 'editor',
      name: 'Priya Nair',
      email: 'priya.sample@settletrip.demo',
      phone: '',
      emailConfirmationStatus: 'none',
      paymentHandles: {
        upiId: 'priya.nair@okaxis',
        stripeEnabled: true,
        cashEnabled: true,
      },
      createdAt,
    },
    {
      id: kabirId,
      role: 'editor',
      name: 'Kabir Mehta',
      email: 'kabir.sample@settletrip.demo',
      phone: '',
      emailConfirmationStatus: 'none',
      paymentHandles: {
        upiId: 'kabir.mehta@ybl',
        stripeEnabled: true,
        cashEnabled: true,
      },
      createdAt,
    },
  ];

  const allIds = members.map((m) => m.id);
  const currency: CurrencyCode = 'INR';

  const expenses: Expense[] = [
    {
      id: generateId('exp'),
      description: 'Anjuna Beach Villa (3 Nights)',
      amount: 16800,
      category: 'Stay',
      paidByMemberId: priyaId,
      splitMode: 'equal',
      participantIds: allIds,
      shares: computeEqualShares(16800, allIds, currency),
      date: startDate,
      notes: 'Poolside 3BHK villa near Anjuna flea market',
      location: {
        name: 'Anjuna Beach Villa',
        address: 'Anjuna, North Goa',
        lat: 15.5736,
        lng: 73.7407,
      },
    },
    {
      id: generateId('exp'),
      description: 'Thalassa Sunset Dinner & Drinks',
      amount: 6400,
      category: 'Food & Drinks',
      paidByMemberId: ownerMemberId,
      splitMode: 'equal',
      participantIds: allIds,
      shares: computeEqualShares(6400, allIds, currency),
      date: isoDateWithOffset(now, -1),
      notes: 'Greek mezze platter, seafood grill & cocktails',
      location: {
        name: 'Thalassa, Siolim',
        address: 'Vaddy, Siolim, North Goa',
        lat: 15.6194,
        lng: 73.7604,
      },
    },
    {
      id: generateId('exp'),
      description: 'Scooter Rentals & Airport Cab',
      amount: 4200,
      category: 'Transport',
      paidByMemberId: aaravId,
      splitMode: 'equal',
      participantIds: allIds,
      shares: computeEqualShares(4200, allIds, currency),
      date: isoDateWithOffset(now, -1),
      notes: '4 scooters for 3 days + Mopa airport taxi',
      location: {
        name: 'Mapusa & Mopa Road',
        address: 'North Goa Transit Hub',
        lat: 15.5937,
        lng: 73.8091,
      },
    },
    {
      id: generateId('exp'),
      description: 'Kayaking & Parasailing at Baga',
      amount: 3600,
      category: 'Activities',
      paidByMemberId: kabirId,
      splitMode: 'equal',
      participantIds: [ownerMemberId, aaravId, kabirId],
      shares: computeEqualShares(3600, [ownerMemberId, aaravId, kabirId], currency),
      date: isoDateWithOffset(now, 0),
      notes: 'Morning water sports session (3 people)',
      location: {
        name: 'Baga Beach Water Sports',
        address: 'Baga, North Goa',
        lat: 15.5553,
        lng: 73.7517,
      },
    },
    {
      id: generateId('exp'),
      description: 'Beach Shack Lunch & Coffee Run',
      amount: 2400,
      category: 'Food & Drinks',
      paidByMemberId: ownerMemberId,
      splitMode: 'equal',
      participantIds: allIds,
      shares: computeEqualShares(2400, allIds, currency),
      date: isoDateWithOffset(now, 0),
      location: {
        name: 'Vagator Cliff Shack',
        address: 'Vagator, North Goa',
        lat: 15.5989,
        lng: 73.7448,
      },
    },
  ];

  const settlements: Settlement[] = [
    {
      id: generateId('set'),
      fromMemberId: kabirId,
      toMemberId: priyaId,
      amount: 2000,
      method: 'upi',
      transactionRef: 'UPI-SAMPLE-4821',
      status: 'completed',
      createdAt,
      note: 'Partial villa share via UPI',
      recordedByUserId: user?.id,
      recordedByName: ownerName,
    },
  ];

  const chatMessages: TripChatMessage[] = [
    {
      id: generateId('chat'),
      authorName: 'Priya Nair',
      body: 'Villa gate code is 4820 and Wi-Fi password is GoaSunset2026. Check-out is 11:00 AM Sunday.',
      pinned: true,
      createdAt: new Date(now.getTime() - 3600_000 * 6).toISOString(),
    },
    {
      id: generateId('chat'),
      authorName: 'Aarav Sharma',
      body: 'Scooters are parked outside the main gate. Added the rental + airport cab bill to Expenses!',
      createdAt: new Date(now.getTime() - 3600_000 * 2).toISOString(),
    },
  ];

  const actor = { name: ownerName, userId: user?.id };
  const activityLog = [
    createActivityEntry({
      action: 'settlement_recorded',
      actor,
      subject: 'Kabir Mehta → Priya Nair',
      amount: 2000,
      currency,
      detail: 'Partial villa share via UPI',
      entityId: settlements[0].id,
      createdAt,
    }),
    createActivityEntry({
      action: 'expense_added',
      actor,
      subject: expenses[0].description,
      amount: expenses[0].amount,
      currency,
      detail: 'Sample trip seeded with 5 expenses so you can explore balances & charts',
      entityId: expenses[0].id,
      createdAt,
    }),
  ];

  return {
    id: generateId('trip'),
    ...(user?.id ? { ownerId: user.id } : {}),
    name: 'Goa Beach Weekend (Sample)',
    destination: goaTemplate.destination,
    emoji: goaTemplate.emoji,
    coverImage: goaTemplate.coverImage,
    templateId: goaTemplate.id,
    startDate,
    endDate,
    currency,
    budget: {
      tripLimit: goaTemplate.suggestedBudget,
      categoryLimits: {
        Stay: 18000,
        'Food & Drinks': 10000,
        Transport: 6000,
        Activities: 6000,
      },
    },
    members,
    expenses,
    settlements,
    activityLog,
    chatMessages,
    createdAt,
  };
}
