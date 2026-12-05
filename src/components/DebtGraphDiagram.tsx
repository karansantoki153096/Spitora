import React, { useMemo, useState } from 'react';
import { ArrowRight, GitBranch, Sparkles } from 'lucide-react';
import type {
  CurrencyCode,
  Expense,
  Member,
  MemberBalance,
  Settlement,
  SuggestedTransfer,
} from '../types/trip';
import { buildDebtGraphModel, type DebtGraphMode } from '../utils/debtGraph';
import { formatMoney } from '../utils/ledger';
import { useI18n } from '../context/I18nContext';

interface DebtGraphDiagramProps {
  members: Member[];
  balances: MemberBalance[];
  expenses: Expense[];
  settlements: Settlement[];
  simplifiedTransfers: SuggestedTransfer[];
  currency: CurrencyCode;
  onSelectTransfer?: (transfer: SuggestedTransfer) => void;
}

export const DebtGraphDiagram: React.FC<DebtGraphDiagramProps> = ({
  members,
  balances,
  expenses,
  settlements,
  simplifiedTransfers,
  currency,
  onSelectTransfer,
}) => {
  const { t } = useI18n();
  const [mode, setMode] = useState<DebtGraphMode>('simplified');
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);

  const model = useMemo(
    () =>
      buildDebtGraphModel({
        members,
        balances,
        expenses,
        settlements,
        simplifiedTransfers,
        currency,
      }),
    [members, balances, expenses, settlements, simplifiedTransfers, currency]
  );

  const activeEdges = mode === 'simplified' ? model.simplifiedEdges : model.rawEdges;

  if (members.length < 2) return null;

  return (
    <section
      aria-label={t('settle.debtGraphTitle')}
      className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5 sm:p-6 shadow-xs"
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <h3 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">
              {t('settle.debtGraphTitle')}
            </h3>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {t('settle.debtGraphSubtitle')}
          </p>
        </div>

        <div className="inline-flex items-center rounded-xl bg-slate-100 dark:bg-slate-800/90 p-1 self-start sm:self-auto shrink-0">
          <button
            type="button"
            onClick={() => setMode('simplified')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
              mode === 'simplified'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {t('settle.simplifiedPlan')} ({model.simplifiedTransferCount})
          </button>
          <button
            type="button"
            onClick={() => setMode('raw')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
              mode === 'raw'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {t('settle.rawDebts')} ({model.rawTransferCount})
          </button>
        </div>
      </div>

      {/* Savings summary & interaction cue */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 mb-3">
        <div className="flex items-center gap-3 flex-wrap">
          {model.transfersSaved > 0 ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              {t('settle.transfersSaved', {
                saved: model.transfersSaved,
                raw: model.rawTransferCount,
                simplified: model.simplifiedTransferCount,
              })}
            </span>
          ) : (
            <span>
              {activeEdges.length === 0
                ? t('settle.allSettled')
                : t('settle.clickNodeHint')}
            </span>
          )}
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500/80" />
            {t('settle.owes')}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500/80" />
            {t('settle.receives')}
          </span>
          {selectedMemberId && (
            <button
              type="button"
              onClick={() => setSelectedMemberId(null)}
              className="text-emerald-600 dark:text-emerald-400 font-semibold hover:underline whitespace-nowrap"
            >
              {t('settle.resetFilter')}
            </button>
          )}
        </div>
      </div>

      <div className="rounded-xl border border-slate-100 dark:border-slate-800/90 bg-slate-50/70 dark:bg-slate-950/60 overflow-hidden">
        <svg
          viewBox={`0 0 ${model.width} ${model.height}`}
          className="w-full h-auto max-h-[420px] select-none"
          role="img"
          aria-label="Member debt transfer network graph"
        >
          <defs>
            <marker
              id="debt-arrow-active"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6.5"
              markerHeight="6.5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#059669" />
            </marker>
            <marker
              id="debt-arrow-raw"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#f59e0b" />
            </marker>
            <marker
              id="debt-arrow-muted"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#94a3b8" />
            </marker>
          </defs>

          {/* Subtle center ring */}
          <ellipse
            cx={model.width / 2}
            cy={model.height / 2}
            rx={model.rx}
            ry={model.ry}
            fill="none"
            stroke="currentColor"
            className="text-slate-200/70 dark:text-slate-800/80"
            strokeDasharray="4 6"
            strokeWidth="1"
          />

          {/* Directed Edges */}
          {activeEdges.map((edge) => {
            const isConnected =
              !selectedMemberId ||
              edge.fromMemberId === selectedMemberId ||
              edge.toMemberId === selectedMemberId;
            const strokeColor = !isConnected
              ? '#94a3b8'
              : mode === 'simplified'
              ? '#059669'
              : '#f59e0b';
            const markerId = !isConnected
              ? 'url(#debt-arrow-muted)'
              : mode === 'simplified'
              ? 'url(#debt-arrow-active)'
              : 'url(#debt-arrow-raw)';
            const labelText = formatMoney(edge.amount, currency);
            const pillWidth = Math.max(54, labelText.length * 7.2 + 14);

            return (
              <g
                key={edge.id}
                opacity={isConnected ? 1 : 0.22}
                className={
                  mode === 'simplified' && onSelectTransfer ? 'cursor-pointer' : undefined
                }
                onClick={() => {
                  if (mode === 'simplified' && onSelectTransfer) {
                    const match = simplifiedTransfers.find((tr) => tr.id === edge.id);
                    if (match) onSelectTransfer(match);
                  }
                }}
              >
                <path
                  d={`M ${edge.x1} ${edge.y1} Q ${edge.cx} ${edge.cy} ${edge.x2} ${edge.y2}`}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={isConnected ? 2.4 : 1.4}
                  strokeDasharray={mode === 'raw' ? '5 4' : undefined}
                  markerEnd={markerId}
                />
                <rect
                  x={edge.labelX - pillWidth / 2}
                  y={edge.labelY - 10}
                  width={pillWidth}
                  height={20}
                  rx={6}
                  className="fill-white dark:fill-slate-900 stroke-slate-200 dark:stroke-slate-700"
                  strokeWidth="1"
                />
                <text
                  x={edge.labelX}
                  y={edge.labelY + 3.5}
                  textAnchor="middle"
                  className="fill-slate-800 dark:fill-slate-100 text-[10.5px] font-mono font-semibold"
                >
                  {labelText}
                </text>
              </g>
            );
          })}

          {/* Member Nodes */}
          {model.nodes.map((node) => {
            const isSelected = selectedMemberId === node.memberId;
            const fillClass =
              node.status === 'creditor'
                ? 'fill-emerald-600 dark:fill-emerald-500'
                : node.status === 'debtor'
                ? 'fill-rose-600 dark:fill-rose-500'
                : 'fill-slate-500 dark:fill-slate-600';
            const r = model.nodeRadius;
            const cosA = Math.cos(node.angle);
            const sinA = Math.sin(node.angle);
            const isLargeGroup = model.nodes.length >= 8;
            const labelDist = r + (isLargeGroup ? 14 : 15);
            const nameX = isLargeGroup ? node.x + cosA * labelDist : node.x;
            const nameY = isLargeGroup
              ? node.y + sinA * labelDist + 3.5
              : node.y >= model.height / 2
              ? node.y + r + 16
              : node.y - r - 8;
            const labelAnchor: 'start' | 'end' | 'middle' = !isLargeGroup
              ? 'middle'
              : cosA > 0.35
              ? 'start'
              : cosA < -0.35
              ? 'end'
              : 'middle';
            const maxChars = isLargeGroup ? 11 : 14;
            const shortName =
              node.name.length > maxChars ? `${node.name.slice(0, maxChars - 2)}…` : node.name;

            return (
              <g
                key={node.memberId}
                onClick={() =>
                  setSelectedMemberId((prev) =>
                    prev === node.memberId ? null : node.memberId
                  )
                }
                className="cursor-pointer"
              >
                {isSelected && (
                  <circle
                    cx={node.x}
                    cy={node.y}
                    r={r + 6}
                    fill="none"
                    stroke="#059669"
                    strokeWidth="2.5"
                    strokeDasharray="3 3"
                  />
                )}
                <circle
                  cx={node.x}
                  cy={node.y}
                  r={r}
                  className={`${fillClass} stroke-white dark:stroke-slate-900`}
                  strokeWidth="2.5"
                />
                <text
                  x={node.x}
                  y={node.y + 4}
                  textAnchor="middle"
                  className={`fill-white font-bold ${isLargeGroup ? 'text-[10.5px]' : 'text-[12px]'}`}
                >
                  {node.initials}
                </text>
                <text
                  x={nameX}
                  y={nameY}
                  textAnchor={labelAnchor}
                  className={`fill-slate-800 dark:fill-slate-200 font-semibold ${isLargeGroup ? 'text-[10px]' : 'text-[11px]'}`}
                >
                  {shortName}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Compact accessible edge legend below SVG */}
      {activeEdges.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600 dark:text-slate-300">
          {activeEdges
            .filter(
              (edge) =>
                !selectedMemberId ||
                edge.fromMemberId === selectedMemberId ||
                edge.toMemberId === selectedMemberId
            )
            .slice(0, 6)
            .map((edge) => (
              <span key={edge.id} className="inline-flex items-center gap-1 tabular-nums">
                <span className="font-medium text-slate-900 dark:text-white">
                  {edge.fromMemberName.split(' ')[0]}
                </span>
                <ArrowRight className="w-3 h-3 text-slate-400" />
                <span className="font-medium text-slate-900 dark:text-white">
                  {edge.toMemberName.split(' ')[0]}
                </span>
                <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                  {formatMoney(edge.amount, currency)}
                </span>
              </span>
            ))}
        </div>
      )}
    </section>
  );
};
