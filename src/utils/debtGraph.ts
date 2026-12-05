import type {
  CurrencyCode,
  Expense,
  Member,
  MemberBalance,
  Settlement,
  SuggestedTransfer,
} from '../types/trip.ts';
import { fromMinorUnits, toMinorUnits } from './ledger.ts';

export type DebtGraphMode = 'simplified' | 'raw';

export interface DebtGraphNode {
  memberId: string;
  name: string;
  initials: string;
  netBalance: number;
  status: 'creditor' | 'debtor' | 'settled';
  x: number;
  y: number;
  angle: number;
}

export interface DebtGraphEdge {
  id: string;
  fromMemberId: string;
  fromMemberName: string;
  toMemberId: string;
  toMemberName: string;
  amount: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  cx: number;
  cy: number;
  labelX: number;
  labelY: number;
}

export interface DebtGraphModel {
  width: number;
  height: number;
  nodeRadius: number;
  rx: number;
  ry: number;
  nodes: DebtGraphNode[];
  simplifiedEdges: DebtGraphEdge[];
  rawEdges: DebtGraphEdge[];
  rawTransferCount: number;
  simplifiedTransferCount: number;
  transfersSaved: number;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
 * Computes raw pairwise direct debts between pairs of members before
 * multi-party debt simplification. For each pair (A, B), nets A->B against B->A
 * across expenses and completed settlements so each pair has at most one directed edge.
 */
export function computeRawPairwiseTransfers(
  members: Member[],
  expenses: Expense[],
  settlements: Settlement[],
  currency: CurrencyCode
): SuggestedTransfer[] {
  const memberMap = new Map(members.map((m) => [m.id, m]));
  // Signed ledger for sorted pair [a, b] where positive means a owes b
  const pairUnits = new Map<string, number>();

  const addObligation = (debtorId: string, creditorId: string, units: number) => {
    if (!debtorId || !creditorId || debtorId === creditorId || units <= 0) return;
    if (!memberMap.has(debtorId) || !memberMap.has(creditorId)) return;
    const [a, b] = debtorId < creditorId ? [debtorId, creditorId] : [creditorId, debtorId];
    const key = `${a}__${b}`;
    const signed = debtorId === a ? units : -units;
    pairUnits.set(key, (pairUnits.get(key) ?? 0) + signed);
  };

  for (const exp of expenses) {
    const payerId = exp.paidByMemberId;
    if (!memberMap.has(payerId)) continue;
    for (const share of exp.shares) {
      if (share.memberId === payerId) continue;
      const units = toMinorUnits(share.amount, currency);
      if (units > 0) {
        addObligation(share.memberId, payerId, units);
      }
    }
  }

  for (const settlement of settlements) {
    if (settlement.status !== 'completed') continue;
    const units = toMinorUnits(settlement.amount, currency);
    if (units > 0) {
      // Paying from -> to reduces from's obligation to to (equivalent to to -> from offset)
      addObligation(settlement.toMemberId, settlement.fromMemberId, units);
    }
  }

  const transfers: SuggestedTransfer[] = [];
  for (const [key, signedUnits] of pairUnits.entries()) {
    if (signedUnits === 0) continue;
    const [a, b] = key.split('__');
    const fromId = signedUnits > 0 ? a : b;
    const toId = signedUnits > 0 ? b : a;
    const amount = fromMinorUnits(Math.abs(signedUnits), currency);
    if (amount <= 0) continue;
    const fromMember = memberMap.get(fromId);
    const toMember = memberMap.get(toId);
    if (!fromMember || !toMember) continue;
    transfers.push({
      id: `raw_${fromId}_${toId}`,
      fromMemberId: fromId,
      fromMemberName: fromMember.name,
      toMemberId: toId,
      toMemberName: toMember.name,
      amount,
    });
  }

  return transfers.sort((a, b) => b.amount - a.amount || a.id.localeCompare(b.id));
}

function buildEdgesFromTransfers(
  transfers: SuggestedTransfer[],
  nodeMap: Map<string, DebtGraphNode>,
  centerX: number,
  centerY: number,
  nodeRadius: number
): DebtGraphEdge[] {
  const edges: DebtGraphEdge[] = [];

  for (const transfer of transfers) {
    const from = nodeMap.get(transfer.fromMemberId);
    const to = nodeMap.get(transfer.toMemberId);
    if (!from || !to) continue;

    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dist = Math.hypot(dx, dy) || 1;
    const ux = dx / dist;
    const uy = dy / dist;

    // Trim start and end so arrowheads rest cleanly outside node circles
    const startPad = nodeRadius + 4;
    const endPad = nodeRadius + 10;
    const x1 = from.x + ux * startPad;
    const y1 = from.y + uy * startPad;
    const x2 = to.x - ux * endPad;
    const y2 = to.y - uy * endPad;

    // Gentle quadratic curve bowing slightly toward or away from center to prevent label pileup
    const midX = (x1 + x2) / 2;
    const midY = (y1 + y2) / 2;
    const perpX = -uy;
    const perpY = ux;
    // Choose curve offset away from center so chords don't all collide at (centerX, centerY)
    const towardCenterDot = (centerX - midX) * perpX + (centerY - midY) * perpY;
    const curveSign = towardCenterDot >= 0 ? -1 : 1;
    const curveOffset = Math.min(34, Math.max(14, dist * 0.14)) * curveSign;

    const cx = midX + perpX * curveOffset;
    const cy = midY + perpY * curveOffset;

    // Midpoint on quadratic Bezier at t = 0.5
    const labelX = 0.25 * x1 + 0.5 * cx + 0.25 * x2;
    const labelY = 0.25 * y1 + 0.5 * cy + 0.25 * y2;

    edges.push({
      id: transfer.id,
      fromMemberId: transfer.fromMemberId,
      fromMemberName: transfer.fromMemberName,
      toMemberId: transfer.toMemberId,
      toMemberName: transfer.toMemberName,
      amount: transfer.amount,
      x1: Math.round(x1 * 10) / 10,
      y1: Math.round(y1 * 10) / 10,
      x2: Math.round(x2 * 10) / 10,
      y2: Math.round(y2 * 10) / 10,
      cx: Math.round(cx * 10) / 10,
      cy: Math.round(cy * 10) / 10,
      labelX: Math.round(labelX * 10) / 10,
      labelY: Math.round(labelY * 10) / 10,
    });
  }

  return edges;
}

export function buildDebtGraphModel(params: {
  members: Member[];
  balances: MemberBalance[];
  expenses: Expense[];
  settlements: Settlement[];
  simplifiedTransfers: SuggestedTransfer[];
  currency: CurrencyCode;
  width?: number;
  height?: number;
}): DebtGraphModel {
  const count = params.members.length;
  const width = params.width ?? (count >= 10 ? 720 : 640);
  const height = params.height ?? (count >= 10 ? 430 : count >= 7 ? 380 : 340);
  const centerX = width / 2;
  const centerY = height / 2;
  const nodeRadius = count >= 10 ? 19 : 23;

  const balanceMap = new Map(params.balances.map((b) => [b.memberId, b.netBalance]));
  const rx = Math.min(width * 0.34, count >= 10 ? 236 : 216);
  const ry = Math.min(height * 0.34, count >= 10 ? 148 : 114);

  const nodes: DebtGraphNode[] = params.members.map((member, index) => {
    const netBalance = balanceMap.get(member.id) ?? 0;
    const status: DebtGraphNode['status'] =
      netBalance > 0.005 ? 'creditor' : netBalance < -0.005 ? 'debtor' : 'settled';

    let x = centerX;
    let y = centerY;
    let angle = -Math.PI / 2;

    if (count === 2) {
      x = index === 0 ? centerX - rx * 0.72 : centerX + rx * 0.72;
      y = centerY;
      angle = index === 0 ? Math.PI : 0;
    } else if (count > 2) {
      angle = -Math.PI / 2 + (index * 2 * Math.PI) / count;
      x = centerX + Math.cos(angle) * rx;
      y = centerY + Math.sin(angle) * ry;
    }

    return {
      memberId: member.id,
      name: member.name,
      initials: getInitials(member.name),
      netBalance,
      status,
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      angle,
    };
  });

  const nodeMap = new Map(nodes.map((n) => [n.memberId, n]));
  const rawTransfers = computeRawPairwiseTransfers(
    params.members,
    params.expenses,
    params.settlements,
    params.currency
  );

  const simplifiedEdges = buildEdgesFromTransfers(
    params.simplifiedTransfers,
    nodeMap,
    centerX,
    centerY,
    nodeRadius
  );
  const rawEdges = buildEdgesFromTransfers(
    rawTransfers,
    nodeMap,
    centerX,
    centerY,
    nodeRadius
  );

  return {
    width,
    height,
    nodeRadius,
    rx,
    ry,
    nodes,
    simplifiedEdges,
    rawEdges,
    rawTransferCount: rawTransfers.length,
    simplifiedTransferCount: params.simplifiedTransfers.length,
    transfersSaved: Math.max(0, rawTransfers.length - params.simplifiedTransfers.length),
  };
}
