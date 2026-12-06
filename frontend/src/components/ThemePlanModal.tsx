import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, ArrowRight, Check, X } from 'lucide-react';
import { useI18n } from '../localization';
import type { ThemeApplyPlan } from '../types/theme';

interface ThemePlanModalProps {
  plan: ThemeApplyPlan | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (themeId: string) => void;
}

export function ThemePlanModal({ plan, busy, onCancel, onConfirm }: ThemePlanModalProps) {
  const { t } = useI18n();
  return (
    <AnimatePresence>
      {plan && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
        >
          <motion.div
            initial={{ scale: 0.96, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.96, opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="glass-surface-elevated w-full max-w-xl rounded-2xl p-6 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <div>
                <p className="text-xs uppercase tracking-wider text-cyanaccent-400">
                  {t('common:modal.reviewTitle')}
                </p>
                <h3 className="text-lg font-semibold text-white">{plan.theme_name}</h3>
              </div>
              <button
                onClick={onCancel}
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {plan.warnings.length > 0 && (
              <div className="mb-4 space-y-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                {plan.warnings.map((w, i) => (
                  <div key={i} className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
              {plan.changes.map((c, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between rounded-lg border border-white/10 bg-obsidian-950/60 px-3 py-2 text-xs"
                >
                  <div>
                    <span className="text-slate-400">{c.domain} · </span>
                    <span className="font-medium text-slate-100">{c.setting}</span>
                  </div>
                  <div className="flex items-center gap-2 font-mono text-[11px]">
                    <span className="text-slate-400">{c.current_value}</span>
                    <ArrowRight className="h-3 w-3 text-cyanaccent-400" />
                    <span className="text-cyanaccent-400">{c.target_value}</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-5 flex items-center justify-between border-t border-white/10 pt-4">
              <p className="text-[11px] text-slate-400">
                {t('common:modal.backupCreated')}
              </p>
              <div className="flex items-center gap-2">
                <button
                  onClick={onCancel}
                  disabled={busy}
                  className="rounded-lg border border-white/10 px-3.5 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-white/5"
                >
                  {t('common:actions.cancel')}
                </button>
                <button
                  onClick={() => onConfirm(plan.theme_id)}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-cyanaccent-500 px-4 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-cyanaccent-400 disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" />
                  {t('common:modal.confirmApply')}
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
