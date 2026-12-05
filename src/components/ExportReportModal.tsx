import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  MessageSquareShare,
  Share2,
  Table2,
  X,
} from 'lucide-react';
import type {
  MemberBalance,
  SuggestedTransfer,
  Trip,
} from '../types/trip.ts';
import { formatMoney } from '../utils/ledger.ts';
import {
  buildReportFilename,
  buildTripReportModel,
  createReportFile,
  downloadTripReport,
  generateGroupChatSummary,
  REPORT_SCOPES,
  type ReportFormat,
  type ReportScope,
} from '../utils/reports.ts';
import { Modal } from './Modal.tsx';

interface ExportReportModalProps {
  open: boolean;
  trip: Trip;
  balances: MemberBalance[];
  transfers: SuggestedTransfer[];
  initialScope?: ReportScope;
  onClose: () => void;
  onExported?: (message: string) => void;
}

export function ExportReportModal({
  open,
  trip,
  balances,
  transfers,
  initialScope = 'summary',
  onClose,
  onExported,
}: ExportReportModalProps) {
  const [scope, setScope] = useState<ReportScope>(initialScope);
  const [copiedChat, setCopiedChat] = useState(false);
  const [downloadedFormat, setDownloadedFormat] = useState<ReportFormat | null>(
    null
  );
  const [lastDownloadedFilename, setLastDownloadedFilename] = useState<
    string | null
  >(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const downloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (downloadTimerRef.current) clearTimeout(downloadTimerRef.current);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const [prevOpenKey, setPrevOpenKey] = useState(`${open}-${initialScope}`);
  const currentOpenKey = `${open}-${initialScope}`;
  if (currentOpenKey !== prevOpenKey) {
    setPrevOpenKey(currentOpenKey);
    if (open) {
      setScope(initialScope);
      setCopiedChat(false);
      setDownloadedFormat(null);
      setLastDownloadedFilename(null);
      setExportError(null);
    }
  }

  useEffect(() => {
    if (open) {
      if (downloadTimerRef.current) clearTimeout(downloadTimerRef.current);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    }
  }, [open, initialScope]);

  const model = useMemo(
    () => buildTripReportModel(trip, balances, transfers),
    [trip, balances, transfers]
  );

  const scopeMeta = useMemo(
    () => REPORT_SCOPES.find((item) => item.id === scope) ?? REPORT_SCOPES[0],
    [scope]
  );

  const chatSummary = useMemo(
    () => generateGroupChatSummary(trip, balances, transfers, scope),
    [trip, balances, transfers, scope]
  );

  const previewBaseFilename = useMemo(
    () => buildReportFilename(trip.name, scope, 'pdf').replace(/\.pdf$/, ''),
    [trip.name, scope]
  );

  const canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const previewStats = useMemo(() => {
    if (scope === 'expenses') {
      const topCat = model.categories[0];
      return [
        {
          label: 'Total Spend',
          value: formatMoney(model.totalSpend, model.currency),
        },
        {
          label: 'Expenses',
          value: String(model.expenseCount),
        },
        {
          label: 'Categories',
          value: String(model.categories.length),
        },
        {
          label: 'Top Category',
          value: topCat ? topCat.category : 'None',
        },
      ];
    }

    if (scope === 'settlements') {
      return [
        {
          label: 'To Settle',
          value: formatMoney(model.totalRemainingToSettle, model.currency),
        },
        {
          label: 'Transfers Needed',
          value: String(model.transferCount),
        },
        {
          label: 'Recorded Payments',
          value: String(model.recordedPaymentCount),
        },
        {
          label: 'Already Settled',
          value: formatMoney(model.totalSettled, model.currency),
        },
      ];
    }

    return [
      {
        label: 'Total Spend',
        value: formatMoney(model.totalSpend, model.currency),
      },
      {
        label: 'Avg / Person',
        value: formatMoney(model.averagePerPerson, model.currency),
      },
      {
        label: 'To Settle',
        value: formatMoney(model.totalRemainingToSettle, model.currency),
      },
      {
        label: 'Items / People',
        value: `${model.expenseCount} / ${model.memberCount}`,
      },
    ];
  }, [model, scope]);

  const handleDownload = async (format: ReportFormat) => {
    setExportError(null);
    try {
      const { filename } = await downloadTripReport(
        trip,
        balances,
        transfers,
        scope,
        format
      );
      setDownloadedFormat(format);
      setLastDownloadedFilename(filename);
      onExported?.(`Downloaded ${filename}`);
      if (downloadTimerRef.current) clearTimeout(downloadTimerRef.current);
      downloadTimerRef.current = setTimeout(() => {
        setDownloadedFormat((curr) => (curr === format ? null : curr));
      }, 2400);
    } catch {
      setExportError(
        `Could not generate the ${format.toUpperCase()} report. Please try another format.`
      );
    }
  };

  const handleCopyGroupChat = async () => {
    setExportError(null);
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(chatSummary);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) {
      try {
        const area = document.createElement('textarea');
        area.value = chatSummary;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.top = '0';
        area.style.left = '-9999px';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.focus();
        area.select();
        area.setSelectionRange(0, area.value.length);
        copied = document.execCommand('copy');
        document.body.removeChild(area);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setCopiedChat(true);
      onExported?.(`${scopeMeta.label} copied for group chat`);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedChat(false), 2400);
    } else {
      setExportError(
        'Clipboard access was blocked. You can still select and copy the preview text below.'
      );
    }
  };

  const handleNativeShare = async () => {
    if (!canNativeShare) return;
    setExportError(null);
    try {
      const title = `${trip.name} — ${scopeMeta.label}`;
      if (typeof File === 'function' && typeof navigator.canShare === 'function') {
        const { filename, blob, mimeType } = await createReportFile(
          trip,
          balances,
          transfers,
          scope,
          'pdf'
        );
        const pdfFile = new File([blob], filename, { type: mimeType });
        if (navigator.canShare({ files: [pdfFile] })) {
          await navigator.share({
            title,
            text: chatSummary,
            files: [pdfFile],
          });
          onExported?.(`Shared ${filename}`);
          return;
        }
      }
      await navigator.share({
        title,
        text: chatSummary,
      });
      onExported?.(`Shared ${scopeMeta.label}`);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      setExportError(
        'Unable to open device share sheet. Use Copy or Download instead.'
      );
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="export-report-modal-title"
      maxWidthClass="max-w-2xl"
    >
      <div className="flex flex-col max-h-[88dvh]">
        {/* Header */}
        <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-slate-900/[0.08] dark:border-white/[0.1] flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="export-report-modal-title"
              className="text-lg font-bold tracking-tight text-slate-900 dark:text-white"
            >
              Export &amp; Share Report
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-0.5 truncate">
              {trip.name} · {trip.currency} · {trip.members.length}{' '}
              {trip.members.length === 1 ? 'traveler' : 'travelers'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export modal"
            className="min-h-[44px] min-w-[44px] -mr-2 -mt-1 rounded-full flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.08] transition-colors shrink-0"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="px-5 sm:px-6 py-5 space-y-5 overflow-y-auto">
          {/* Scope Segmented Tabs */}
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
              1. Choose What to Export
            </div>
            <div
              role="tablist"
              aria-label="Report type"
              className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-slate-900/[0.05] dark:bg-white/[0.06] border border-slate-900/[0.06] dark:border-white/[0.08]"
            >
              {REPORT_SCOPES.map((item) => {
                const active = scope === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setScope(item.id);
                      setDownloadedFormat(null);
                      setLastDownloadedFilename(null);
                      setCopiedChat(false);
                      setExportError(null);
                    }}
                    className={`min-h-[44px] px-2.5 sm:px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap ${
                      active
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 shadow-sm'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <span className="hidden sm:inline">{item.label}</span>
                    <span className="sm:hidden">{item.shortLabel}</span>
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-2 leading-relaxed">
              {scopeMeta.description}
            </p>
          </div>

          {/* Live Summary Strip (Single Elevation, Tabular Numerals) */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 py-3.5 px-4 rounded-2xl border border-slate-900/[0.08] dark:border-white/[0.1] bg-white/55 dark:bg-white/[0.03]">
            {previewStats.map((stat) => (
              <div key={stat.label} className="min-w-0">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {stat.label}
                </div>
                <div className="text-sm sm:text-base font-bold text-slate-900 dark:text-white font-mono tabular-nums mt-0.5 truncate">
                  {stat.value}
                </div>
              </div>
            ))}
          </div>

          {exportError && (
            <div
              role="alert"
              className="rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-500/40 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200"
            >
              {exportError}
            </div>
          )}

          {/* Download Formats */}
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2.5">
              2. Download File
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => void handleDownload('pdf')}
                className="group min-h-[76px] p-3.5 rounded-2xl border border-emerald-600/30 dark:border-emerald-400/30 bg-emerald-600 text-white hover:bg-emerald-700 transition-all text-left flex flex-col justify-between gap-2 glass-press"
              >
                <div className="flex items-center justify-between w-full">
                  <FileText className="h-5 w-5 text-emerald-100" aria-hidden="true" />
                  {downloadedFormat === 'pdf' ? (
                    <Check className="h-4 w-4 text-white" aria-hidden="true" />
                  ) : (
                    <Download
                      className="h-4 w-4 text-emerald-100/80 group-hover:translate-y-0.5 transition-transform"
                      aria-hidden="true"
                    />
                  )}
                </div>
                <div>
                  <div className="text-sm font-semibold">
                    {downloadedFormat === 'pdf' ? 'PDF Downloaded' : 'Download PDF'}
                  </div>
                  <div className="text-[11px] text-emerald-100/90 mt-0.5">
                    Formatted report · .pdf
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => void handleDownload('xlsx')}
                className="group min-h-[76px] p-3.5 rounded-2xl border border-slate-900/[0.1] dark:border-white/[0.12] bg-white/75 dark:bg-white/[0.05] hover:bg-white dark:hover:bg-white/[0.09] text-slate-900 dark:text-white transition-all text-left flex flex-col justify-between gap-2 glass-press"
              >
                <div className="flex items-center justify-between w-full">
                  <FileSpreadsheet
                    className="h-5 w-5 text-emerald-700 dark:text-emerald-400"
                    aria-hidden="true"
                  />
                  {downloadedFormat === 'xlsx' ? (
                    <Check
                      className="h-4 w-4 text-emerald-600 dark:text-emerald-400"
                      aria-hidden="true"
                    />
                  ) : (
                    <Download
                      className="h-4 w-4 text-slate-400 group-hover:translate-y-0.5 transition-transform"
                      aria-hidden="true"
                    />
                  )}
                </div>
                <div>
                  <div className="text-sm font-semibold">
                    {downloadedFormat === 'xlsx' ? 'Excel Downloaded' : 'Download Excel'}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    Multi-sheet · .xlsx
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => void handleDownload('csv')}
                className="group min-h-[76px] p-3.5 rounded-2xl border border-slate-900/[0.1] dark:border-white/[0.12] bg-white/75 dark:bg-white/[0.05] hover:bg-white dark:hover:bg-white/[0.09] text-slate-900 dark:text-white transition-all text-left flex flex-col justify-between gap-2 glass-press"
              >
                <div className="flex items-center justify-between w-full">
                  <Table2
                    className="h-5 w-5 text-slate-700 dark:text-slate-300"
                    aria-hidden="true"
                  />
                  {downloadedFormat === 'csv' ? (
                    <Check
                      className="h-4 w-4 text-emerald-600 dark:text-emerald-400"
                      aria-hidden="true"
                    />
                  ) : (
                    <Download
                      className="h-4 w-4 text-slate-400 group-hover:translate-y-0.5 transition-transform"
                      aria-hidden="true"
                    />
                  )}
                </div>
                <div>
                  <div className="text-sm font-semibold">
                    {downloadedFormat === 'csv' ? 'CSV Downloaded' : 'Download CSV'}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Spreadsheet data · .csv
                  </div>
                </div>
              </button>
            </div>
            <div className="mt-2.5 space-y-1 text-[11px] text-slate-500 dark:text-slate-400">
              <p className="leading-relaxed">
                Excel tabs:{' '}
                <span className="text-slate-700 dark:text-slate-300">
                  {scopeMeta.sheetsLabel}
                </span>
              </p>
              <p
                className="font-mono truncate text-slate-600 dark:text-slate-300"
                title={`${previewBaseFilename}.{pdf,xlsx,csv}`}
              >
                {lastDownloadedFilename
                  ? `Saved: ${lastDownloadedFilename}`
                  : `Filename: ${previewBaseFilename}.{pdf,xlsx,csv}`}
              </p>
            </div>
          </div>

          {/* Group Chat Ready Text */}
          <div className="pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <MessageSquareShare className="h-3.5 w-3.5" aria-hidden="true" />
                3. Quick Share in Group Chat
              </div>
              <div className="flex items-center gap-2">
                {canNativeShare && (
                  <button
                    type="button"
                    onClick={() => void handleNativeShare()}
                    className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-full liquid-glass-btn text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap glass-press"
                  >
                    <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Share
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleCopyGroupChat()}
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-xs font-semibold hover:bg-slate-800 dark:hover:bg-slate-100 whitespace-nowrap transition-colors glass-press"
                >
                  {copiedChat ? (
                    <>
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      Copied for Group Chat
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Copy for Group Chat
                    </>
                  )}
                </button>
              </div>
            </div>

            <pre className="w-full max-h-44 overflow-auto rounded-2xl border border-slate-900/[0.08] dark:border-white/[0.1] bg-slate-950/[0.03] dark:bg-black/30 p-3.5 text-xs font-mono text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed select-all">
              {chatSummary}
            </pre>
          </div>
        </div>
      </div>
    </Modal>
  );
}
