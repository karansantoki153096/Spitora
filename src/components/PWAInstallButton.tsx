import { useState } from 'react';
import { Download, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import { Modal } from './Modal.tsx';

interface PWAInstallButtonProps {
  variant?: 'sidebar' | 'topbar';
  onActionComplete?: () => void;
}

export function PWAInstallButton({
  variant = 'sidebar',
  onActionComplete,
}: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  // Suppress completely when already running as an installed standalone PWA
  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) {
        onActionComplete?.();
      }
      return;
    }
    setShowGuideModal(true);
  };

  return (
    <>
      {variant === 'topbar' ? (
        <button
          type="button"
          onClick={() => void handleClick()}
          data-testid="pwa-install-topbar-btn"
          aria-label="Install Splitora App"
          title="Install Splitora for offline access"
          className="hidden xl:inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-full liquid-glass-btn text-xs font-semibold text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap shrink-0"
        >
          <Smartphone className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
          <span>Install App</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void handleClick()}
          data-testid="pwa-install-sidebar-btn"
          className="w-full inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-full liquid-glass-btn text-xs font-semibold text-slate-700 dark:text-slate-200 glass-press whitespace-nowrap"
        >
          {isInstallable ? (
            <Download className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
          ) : (
            <Smartphone className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
          )}
          <span>{isIOS ? 'Install on iPhone / iPad' : 'Install App'}</span>
        </button>
      )}

      <Modal
        open={showGuideModal}
        onClose={() => setShowGuideModal(false)}
        labelledBy="pwa-install-guide-title"
        maxWidthClass="max-w-md"
        panelClassName="liquid-glass-strong rounded-[28px] overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Smartphone className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <h2
              id="pwa-install-guide-title"
              className="text-base font-semibold text-slate-900 dark:text-white"
            >
              {isIOS ? 'Install on iPhone / iPad' : 'Install Splitora App'}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setShowGuideModal(false)}
            aria-label="Close install instructions"
            className="min-h-[40px] min-w-[40px] -mr-2 inline-flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-white/70 dark:hover:bg-white/10"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-sm text-slate-700 dark:text-slate-200">
          {isIOS ? (
            <ol className="space-y-2.5 list-decimal list-inside text-sm leading-relaxed">
              <li>
                Tap the <strong className="font-semibold text-slate-900 dark:text-white inline-flex items-center gap-1"><Share className="h-3.5 w-3.5 inline" aria-hidden="true" /> Share</strong> button in the Safari toolbar.
              </li>
              <li>
                Scroll down and tap <strong className="font-semibold text-slate-900 dark:text-white">Add to Home Screen</strong>.
              </li>
              <li>
                Tap <strong className="font-semibold text-slate-900 dark:text-white">Add</strong> to launch Splitora as a standalone app.
              </li>
            </ol>
          ) : (
            <ol className="space-y-2.5 list-decimal list-inside text-sm leading-relaxed">
              <li>
                Open Splitora directly in Chrome, Edge, or Brave (outside an embedded preview frame).
              </li>
              <li>
                Click the <strong className="font-semibold text-slate-900 dark:text-white">Install</strong> icon in the browser address bar or select <strong className="font-semibold text-slate-900 dark:text-white">Install Splitora</strong> from the browser menu.
              </li>
            </ol>
          )}

          <div className="rounded-2xl liquid-glass-subtle p-3.5 flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300">
            <WifiOff className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Once installed, you can open Splitora without a signal, log expenses offline, and your changes sync automatically as soon as you reconnect.
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              setShowGuideModal(false);
              onActionComplete?.();
            }}
            className="w-full min-h-[44px] rounded-full bg-slate-900/95 dark:bg-white dark:text-slate-950 text-white text-sm font-semibold glass-press"
          >
            Got it
          </button>
        </div>
      </Modal>
    </>
  );
}
