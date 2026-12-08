import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, CheckCircle2, Loader2, X } from 'lucide-react';
import { useAppStore } from '../stores/useAppStore';
import { TitleBar } from './TitleBar';

interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const errorBanner = useAppStore((s) => s.errorBanner);
  const toastMessage = useAppStore((s) => s.toastMessage);
  const busyAction = useAppStore((s) => s.busyAction);
  const clearError = useAppStore((s) => s.clearError);
  const clearToast = useAppStore((s) => s.clearToast);

  return (
    <div className="studio-shell flex h-screen flex-col">
      <TitleBar />

      <main className="relative min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-6xl px-6 py-6">
          {errorBanner && (
            <div className="mb-5 flex items-center justify-between rounded-lg border border-white/25 bg-[var(--surface-2)] px-3.5 py-2.5 text-xs text-[var(--text-primary)]">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
                <span>{errorBanner}</span>
              </div>
              <button
                type="button"
                onClick={clearError}
                className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {children}
        </div>

        <AnimatePresence>
          {(busyAction || toastMessage) && (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 10 }}
              className="studio-popover fixed bottom-5 right-6 z-40 flex items-center gap-2.5 rounded-lg px-3.5 py-2 text-xs text-[var(--text-primary)] shadow-2xl"
            >
              {busyAction ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-white" />
                  <span>{busyAction}</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 text-white" />
                  <span>{toastMessage}</span>
                  <button
                    type="button"
                    onClick={clearToast}
                    className="ml-1.5 text-[var(--text-secondary)] hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </main>
    </div>
  );
}
