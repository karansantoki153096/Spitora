import type { ExpenseCategory } from '../types/trip.ts';

export interface CategorySuggestion {
  category: ExpenseCategory;
  confidence: 'high' | 'medium';
  matchedKeyword: string;
}

interface CategoryRule {
  category: ExpenseCategory;
  high: RegExp;
  medium: RegExp;
}

const CATEGORY_RULES: CategoryRule[] = [
  {
    category: 'Stay',
    high: /\b(hotel|airbnb|hostel|resort|villa|homestay|motel|oyo|lodge|lodging|check[- ]?in|room rent|rent|apartment|flat rent|bnb|stay|accommodation|cottage|guest ?house|inn)\b/i,
    medium: /\b(night|nights|suite|bed|dorm|deposit|electricity bill|wifi bill|water bill|maintenance)\b/i,
  },
  {
    category: 'Food & Drinks',
    high: /\b(dinner|lunch|breakfast|brunch|supper|cafe|coffee|chai|tea|restaurant|bistro|bar|pub|brewery|drinks|beer|wine|cocktail|pizza|burger|biryani|thali|sushi|ramen|tacos|bakery|dessert|ice ?cream|snacks?|shack|zomato|swiggy|starbucks|mcdonald|kfc|domino|grocer(?:y|ies)|supermarket|blinkit|zepto|instamart|meal|food|buffet|dosa|momos|maggi|dhaba)\b/i,
    medium: /\b(water|soda|juice|smoothie|cake|pastry|sandwich|salad|noodles|curry|grill|bbq|barbecue|kitchen|tiffin|catering)\b/i,
  },
  {
    category: 'Transport',
    high: /\b(uber|ola|rapido|lyft|taxi|cab|auto|rickshaw|flight|airline|indigo|air ?india|vistara|spicejet|train|irctc|metro|subway|bus|volvo|ferry|boat transfer|petrol|diesel|fuel|gas station|gas|toll|fastag|parking|scooty|scooter|bike rental|car rental|zoomcar|airport|shuttle|transfer|chauffeur|driver)\b/i,
    medium: /\b(ride|drop|pickup|pick-up|mileage|highway|expressway|commute|transit|rail|station|terminal|jeep|tempo)\b/i,
  },
  {
    category: 'Activities',
    high: /\b(ticket|tickets|museum|tour|safari|scuba|snorkel|kayak|rafting|paragliding|trek|trekking|hike|hiking|zip ?line|bungee|ski|skiing|snowboard|concert|show|movie|cinema|club|nightclub|entry fee|pass|amusement|theme park|water ?park|boat ride|cruise|spa|massage|yoga|workshop|bowling|arcade|surf|surfing|jetski|jet ?ski|parasail|excursion|sightseeing|fort entry|zoo|aquarium)\b/i,
    medium: /\b(guide|equipment|gear|rental gear|adventure|fun|game|concert|festival|event|pool|beach club)\b/i,
  },
  {
    category: 'Shopping',
    high: /\b(shopping|mall|souvenir|souvenirs|gift|gifts|clothes|clothing|shirt|jacket|shoes|boots|sunglasses|pharmacy|medicine|chemist|medical|sunscreen|toiletries|decathlon|store|market|flea market|boutique|accessories|charger|adapter|sim card|esim|luggage|bag|backpack)\b/i,
    medium: /\b(buy|bought|purchase|merch|essentials|supplies|retail|cosmetics|skincare)\b/i,
  },
];

/**
 * Suggests the best ExpenseCategory from an expense description (and optional notes / receipt text).
 * Returns null when the input is too short or ambiguous.
 */
export function suggestExpenseCategory(
  description: string,
  notes?: string | null
): CategorySuggestion | null {
  const combined = `${description || ''} ${notes || ''}`.trim();
  if (combined.length < 2) return null;

  // High-confidence pass first so specific keywords beat broader terms
  for (const rule of CATEGORY_RULES) {
    const match = combined.match(rule.high);
    if (match) {
      return {
        category: rule.category,
        confidence: 'high',
        matchedKeyword: match[0],
      };
    }
  }

  for (const rule of CATEGORY_RULES) {
    const match = combined.match(rule.medium);
    if (match) {
      return {
        category: rule.category,
        confidence: 'medium',
        matchedKeyword: match[0],
      };
    }
  }

  return null;
}
