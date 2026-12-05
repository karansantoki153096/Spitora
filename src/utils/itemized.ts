import type {
  CurrencyCode,
  ExpenseLineItem,
  ExpenseShare,
  ItemizedExtrasSplit,
} from '../types/trip.ts';
import {
  computeEqualShares,
  formatMoney,
  fromMinorUnits,
  MAX_LEDGER_AMOUNT,
  roundAmount,
  toMinorUnits,
} from './ledger.ts';

export const MAX_LINE_ITEMS = 100;
export const MAX_LINE_ITEM_NAME_LENGTH = 120;

export interface MemberItemBreakdown {
  memberId: string;
  itemsSubtotal: number;
  extrasShare: number;
  totalShare: number;
  claimedItems: {
    itemId: string;
    name: string;
    shareAmount: number;
    splitCount: number;
  }[];
}

export interface ItemizedCalculationResult {
  valid: boolean;
  error?: string;
  subtotal: number;
  taxAmount: number;
  tipAmount: number;
  total: number;
  participantIds: string[];
  shares: ExpenseShare[];
  cleanItems: ExpenseLineItem[];
  memberBreakdowns: MemberItemBreakdown[];
}

export function computeItemizedBill(params: {
  items: ExpenseLineItem[];
  taxAmount?: number;
  tipAmount?: number;
  extrasSplit?: ItemizedExtrasSplit;
  memberOrder: string[];
  currency: CurrencyCode;
  seed?: string;
}): ItemizedCalculationResult {
  const {
    items,
    taxAmount = 0,
    tipAmount = 0,
    extrasSplit = 'proportional',
    memberOrder,
    currency,
    seed = 'itemized',
  } = params;

  const validMemberSet = new Set(memberOrder);
  const emptyResult = (error: string): ItemizedCalculationResult => ({
    valid: false,
    error,
    subtotal: 0,
    taxAmount: 0,
    tipAmount: 0,
    total: 0,
    participantIds: [],
    shares: [],
    cleanItems: [],
    memberBreakdowns: [],
  });

  if (!Array.isArray(items) || items.length === 0) {
    return emptyResult('Add at least one dish or item to split this bill.');
  }
  if (items.length > MAX_LINE_ITEMS) {
    return emptyResult(`A single bill can have at most ${MAX_LINE_ITEMS} items.`);
  }

  if (!Number.isFinite(taxAmount) || taxAmount < 0 || taxAmount > MAX_LEDGER_AMOUNT) {
    return emptyResult('Tax must be a valid non-negative amount.');
  }
  if (!Number.isFinite(tipAmount) || tipAmount < 0 || tipAmount > MAX_LEDGER_AMOUNT) {
    return emptyResult('Tip must be a valid non-negative amount.');
  }

  const cleanTax = roundAmount(taxAmount, currency);
  const cleanTip = roundAmount(tipAmount, currency);
  const taxUnits = toMinorUnits(cleanTax, currency);
  const tipUnits = toMinorUnits(cleanTip, currency);

  const memberItemUnits = new Map<string, number>();
  const memberClaimedDetails = new Map<
    string,
    { itemId: string; name: string; shareAmount: number; splitCount: number }[]
  >();
  const cleanItems: ExpenseLineItem[] = [];
  const seenItemIds = new Set<string>();
  let subtotalUnits = 0;

  for (let i = 0; i < items.length; i++) {
    const raw = items[i];
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!name) {
      return emptyResult(`Please enter a name for item #${i + 1}.`);
    }
    if (name.length > MAX_LINE_ITEM_NAME_LENGTH) {
      return emptyResult(
        `Item "${name.slice(0, 30)}..." must be at most ${MAX_LINE_ITEM_NAME_LENGTH} characters.`
      );
    }

    const rawAmount = Number(raw.amount);
    if (!Number.isFinite(rawAmount) || rawAmount <= 0 || rawAmount > MAX_LEDGER_AMOUNT) {
      return emptyResult(`Please enter a valid price greater than 0 for "${name}".`);
    }
    const roundedItemAmount = roundAmount(rawAmount, currency);
    const itemUnits = toMinorUnits(roundedItemAmount, currency);
    if (itemUnits <= 0) {
      return emptyResult(`Price for "${name}" must be greater than 0.`);
    }

    const itemId =
      typeof raw.id === 'string' && raw.id.trim() && !seenItemIds.has(raw.id.trim())
        ? raw.id.trim().slice(0, 80)
        : `item_${i + 1}`;
    seenItemIds.add(itemId);

    const uniqueClaimants: string[] = [];
    const seenClaimants = new Set<string>();
    for (const cid of raw.claimedByIds ?? []) {
      if (validMemberSet.has(cid) && !seenClaimants.has(cid)) {
        seenClaimants.add(cid);
        uniqueClaimants.push(cid);
      }
    }
    if (uniqueClaimants.length === 0) {
      return emptyResult(`Select at least one person who had "${name}".`);
    }

    // Order claimants consistently with trip member order
    const orderedClaimants = memberOrder.filter((id) => seenClaimants.has(id));
    const itemShares = computeEqualShares(
      roundedItemAmount,
      orderedClaimants,
      currency,
      `${seed}:${itemId}`
    );

    subtotalUnits += itemUnits;
    cleanItems.push({
      id: itemId,
      name,
      amount: roundedItemAmount,
      claimedByIds: orderedClaimants,
    });

    for (const share of itemShares) {
      const units = toMinorUnits(share.amount, currency);
      memberItemUnits.set(
        share.memberId,
        (memberItemUnits.get(share.memberId) ?? 0) + units
      );
      const list = memberClaimedDetails.get(share.memberId) ?? [];
      list.push({
        itemId,
        name,
        shareAmount: share.amount,
        splitCount: orderedClaimants.length,
      });
      memberClaimedDetails.set(share.memberId, list);
    }
  }

  const totalUnits = subtotalUnits + taxUnits + tipUnits;
  const totalAmount = fromMinorUnits(totalUnits, currency);
  if (totalAmount > MAX_LEDGER_AMOUNT) {
    return emptyResult(
      `Bill total cannot exceed ${formatMoney(MAX_LEDGER_AMOUNT, currency)}.`
    );
  }

  const participantIds = memberOrder.filter((id) => memberItemUnits.has(id));
  const extrasUnits = taxUnits + tipUnits;
  const memberExtrasUnits = new Map<string, number>();

  if (extrasUnits > 0 && participantIds.length > 0) {
    if (extrasSplit === 'equal') {
      const equalExtras = computeEqualShares(
        fromMinorUnits(extrasUnits, currency),
        participantIds,
        currency,
        `${seed}:extras`
      );
      for (const s of equalExtras) {
        memberExtrasUnits.set(s.memberId, toMinorUnits(s.amount, currency));
      }
    } else {
      // Proportional to each person's claimed dish subtotal using largest-remainder integer math
      const scaled = participantIds.map((memberId) => {
        const base = memberItemUnits.get(memberId) ?? 0;
        const exact = subtotalUnits > 0 ? (extrasUnits * base) / subtotalUnits : 0;
        const floored = Math.floor(exact);
        return {
          memberId,
          floored,
          fraction: exact - floored,
        };
      });
      let remainder =
        extrasUnits - scaled.reduce((sum, entry) => sum + entry.floored, 0);
      const byFraction = [...scaled].sort((a, b) => b.fraction - a.fraction);
      const bump = new Set<string>();
      for (let i = 0; i < byFraction.length && remainder > 0; i++) {
        bump.add(byFraction[i].memberId);
        remainder--;
      }
      for (const entry of scaled) {
        memberExtrasUnits.set(
          entry.memberId,
          entry.floored + (bump.has(entry.memberId) ? 1 : 0)
        );
      }
    }
  }

  const shares: ExpenseShare[] = [];
  const memberBreakdowns: MemberItemBreakdown[] = [];

  for (const memberId of participantIds) {
    const itemsU = memberItemUnits.get(memberId) ?? 0;
    const extrasU = memberExtrasUnits.get(memberId) ?? 0;
    const totalU = itemsU + extrasU;
    const shareAmt = fromMinorUnits(totalU, currency);
    shares.push({
      memberId,
      amount: shareAmt,
    });
    memberBreakdowns.push({
      memberId,
      itemsSubtotal: fromMinorUnits(itemsU, currency),
      extrasShare: fromMinorUnits(extrasU, currency),
      totalShare: shareAmt,
      claimedItems: memberClaimedDetails.get(memberId) ?? [],
    });
  }

  return {
    valid: true,
    subtotal: fromMinorUnits(subtotalUnits, currency),
    taxAmount: cleanTax,
    tipAmount: cleanTip,
    total: totalAmount,
    participantIds,
    shares,
    cleanItems,
    memberBreakdowns,
  };
}

/**
 * Scales an itemized bill (dishes + tax + tip) into a target currency while
 * guaranteeing the minor-unit sum of items + tax + tip equals targetTotal.
 */
export function scaleItemizedBill(params: {
  items: ExpenseLineItem[];
  taxAmount?: number;
  tipAmount?: number;
  targetTotal: number;
  targetCurrency: CurrencyCode;
}): {
  items: ExpenseLineItem[];
  itemizedTax?: number;
  itemizedTip?: number;
} {
  const { items, taxAmount = 0, tipAmount = 0, targetTotal, targetCurrency } = params;
  const totalUnits = toMinorUnits(targetTotal, targetCurrency);
  const hasTax = typeof taxAmount === 'number' && taxAmount > 0;
  const hasTip = typeof tipAmount === 'number' && tipAmount > 0;

  type Slot = { kind: 'item' | 'tax' | 'tip'; index: number; raw: number };
  const slots: Slot[] = items.map((item, idx) => ({
    kind: 'item',
    index: idx,
    raw: Math.max(0, item.amount),
  }));
  if (hasTax) slots.push({ kind: 'tax', index: -1, raw: taxAmount });
  if (hasTip) slots.push({ kind: 'tip', index: -1, raw: tipAmount });

  const baseSum = slots.reduce((s, slot) => s + slot.raw, 0);
  const scaled = slots.map((slot) => {
    const proportion = baseSum > 0 ? slot.raw / baseSum : 1 / Math.max(1, slots.length);
    const exact = totalUnits * proportion;
    const floored = Math.floor(exact);
    return { slot, floored, fraction: exact - floored };
  });

  // Ensure every line item gets at least 1 minor unit if possible
  for (const entry of scaled) {
    if (entry.slot.kind === 'item' && entry.floored < 1 && totalUnits >= items.length) {
      entry.floored = 1;
      entry.fraction = 0;
    }
  }

  let diff = totalUnits - scaled.reduce((s, e) => s + e.floored, 0);
  if (diff > 0) {
    const byFrac = [...scaled].sort((a, b) => b.fraction - a.fraction);
    for (let i = 0; i < byFrac.length && diff > 0; i++) {
      byFrac[i].floored += 1;
      diff--;
    }
  } else if (diff < 0) {
    const byLargest = [...scaled].sort((a, b) => b.floored - a.floored);
    for (let i = 0; i < byLargest.length && diff < 0; i++) {
      const minKeep = byLargest[i].slot.kind === 'item' ? 1 : 0;
      const take = Math.min(-diff, Math.max(0, byLargest[i].floored - minKeep));
      byLargest[i].floored -= take;
      diff += take;
    }
  }

  const nextItems = items.map((item) => ({ ...item }));
  let nextTax: number | undefined;
  let nextTip: number | undefined;

  for (const entry of scaled) {
    const amt = fromMinorUnits(entry.floored, targetCurrency);
    if (entry.slot.kind === 'item') {
      nextItems[entry.slot.index] = {
        ...nextItems[entry.slot.index],
        amount: amt,
      };
    } else if (entry.slot.kind === 'tax' && amt > 0) {
      nextTax = amt;
    } else if (entry.slot.kind === 'tip' && amt > 0) {
      nextTip = amt;
    }
  }

  return {
    items: nextItems,
    itemizedTax: nextTax,
    itemizedTip: nextTip,
  };
}
