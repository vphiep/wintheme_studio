import { useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, CheckCircle2, Loader2, X } from 'lucide-react';
import { useAppStore } from '../stores/useAppStore';
import { Sidebar } from './Sidebar';
import { TitleBar } from './TitleBar';

const SIDEBAR_STORAGE_KEY = 'wintheme.studio.sidebarCollapsed.v1';

function readSavedSidebarCollapsed(): boolean | null {
  try {
    const raw = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
    if (raw === '1') return true;
    if (raw === '0') return false;
    return null;
  } catch {
    return null;
  }
}

function saveSidebarCollapsed(collapsed: boolean) {
  try {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const errorBanner = useAppStore((s) => s.errorBanner);
  const toastMessage = useAppStore((s) => s.toastMessage);
  const busyAction = useAppStore((s) => s.busyAction);
  const clearError = useAppStore((s) => s.clearError);
  const clearToast = useAppStore((s) => s.clearToast);

  const [isCompactViewport, setIsCompactViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1024 : false
  );
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    const saved = typeof window !== 'undefined' ? readSavedSidebarCollapsed() : null;
    if (saved !== null) return saved;
    return typeof window !== 'undefined' ? window.innerWidth < 1024 : false;
  });
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  useEffect(() => {
    const compactMq = window.matchMedia('(max-width: 1023px)');
    const mobileMq = window.matchMedia('(max-width: 639px)');

    const onCompactChange = (ev: MediaQueryListEvent) => {
      setIsCompactViewport(ev.matches);
      if (ev.matches) {
        setSidebarCollapsed(true);
      } else {
        setSidebarCollapsed(readSavedSidebarCollapsed() ?? false);
      }
    };

    const onMobileChange = (ev: MediaQueryListEvent) => {
      setIsMobileViewport(ev.matches);
      if (!ev.matches) setMobileSidebarOpen(false);
    };

    compactMq.addEventListener('change', onCompactChange);
    mobileMq.addEventListener('change', onMobileChange);
    return () => {
      compactMq.removeEventListener('change', onCompactChange);
      mobileMq.removeEventListener('change', onMobileChange);
    };
  }, []);

  const handleToggleSidebar = () => {
    if (isMobileViewport) {
      setMobileSidebarOpen((v) => !v);
      return;
    }
    setSidebarCollapsed((prev) => {
      const next = !prev;
      if (!isCompactViewport) {
        saveSidebarCollapsed(next);
      }
      return next;
    });
  };

  const sidebarOpen = isMobileViewport ? mobileSidebarOpen : !sidebarCollapsed;

  return (
    <div className="studio-shell flex h-screen flex-col">
      <TitleBar sidebarOpen={sidebarOpen} onToggleSidebar={handleToggleSidebar} />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar
          collapsed={sidebarCollapsed}
          mobileOpen={mobileSidebarOpen}
          onToggleCollapse={handleToggleSidebar}
          onCloseMobile={() => setMobileSidebarOpen(false)}
        />

        <main className="relative min-w-0 flex-1 overflow-y-auto">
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
    </div>
  );
}
