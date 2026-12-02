import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { AppWindow, Search, X } from 'lucide-react';
import { buildGlassSurfaceStyle } from '../../design-system/materials';
import type { InstalledAppShortcut } from '../../types/liquidGlass';
import { getSpringTransition, modalVariants } from '../animations/motionPresets';

interface AppLauncherModalProps {
  open: boolean;
  apps: InstalledAppShortcut[];
  accentHex: string;
  onLaunch: (target: string) => void;
  onClose: () => void;
}

export function AppLauncherModal({
  open,
  apps,
  accentHex,
  onLaunch,
  onClose,
}: AppLauncherModalProps) {
  const reducedMotion = Boolean(useReducedMotion());
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return apps.slice(0, 24);
    return apps.filter((a) => a.name.toLowerCase().includes(q)).slice(0, 24);
  }, [apps, query]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-6 backdrop-blur-md"
          onClick={onClose}
        >
          <motion.div
            variants={modalVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            transition={getSpringTransition('snappy', reducedMotion)}
            onClick={(e) => e.stopPropagation()}
            style={buildGlassSurfaceStyle('thick', {
              radius: 'xl',
              elevated: true,
              reflection: true,
              adaptiveTintHex: accentHex,
            })}
            className="w-full max-w-2xl p-6 shadow-2xl"
          >
            <div className="mb-4 flex items-center gap-3 rounded-2xl border border-white/15 bg-white/5 px-4 py-2.5">
              <Search className="h-4 w-4 opacity-70" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search Windows Start Menu applications..."
                className="flex-1 bg-transparent text-sm text-white placeholder:text-slate-400 focus:outline-none"
              />
              <button onClick={onClose} className="rounded-lg p-1 hover:bg-white/10">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid max-h-80 grid-cols-2 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-3">
              {filtered.map((app) => (
                <button
                  key={app.target}
                  onClick={() => {
                    onLaunch(app.target);
                    onClose();
                  }}
                  className="flex items-center gap-2.5 rounded-2xl border border-white/10 bg-white/5 p-3 text-left text-xs transition hover:border-white/25 hover:bg-white/10"
                >
                  <div
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                    style={{ backgroundColor: `${accentHex}24` }}
                  >
                    <AppWindow className="h-4 w-4" style={{ color: accentHex }} />
                  </div>
                  <span className="truncate font-medium">{app.name}</span>
                </button>
              ))}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
