import { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { GlassCard } from '../components/GlassCard';
import { SafetyBanner } from '../components/SafetyBanner';
import { StatusBadge } from '../components/StatusBadge';
import { useAppStore } from '../stores/useAppStore';
import type { StartMenuConfig, StartMenuLayout } from '../types/theme';

const LAYOUT_OPTIONS: Array<{ value: StartMenuLayout; label: string; desc: string }> = [
  { value: 'more_pins', label: 'More Pins', desc: 'Maximizes pinned app grid and reduces recommendations.' },
  { value: 'default', label: 'Balanced Default', desc: 'Standard Windows 11 Start Menu proportions.' },
  {
    value: 'more_recommendations',
    label: 'More Recommendations',
    desc: 'Expands recently added apps and recent documents.',
  },
];

export function StartMenuPage() {
  const appearance = useAppStore((s) => s.appearance);
  const updateStartMenu = useAppStore((s) => s.updateStartMenu);
  const [draft, setDraft] = useState<StartMenuConfig>(
    appearance?.start_menu ?? { layout: 'more_pins', show_recommendations: false }
  );

  useEffect(() => {
    if (appearance?.start_menu) setDraft(appearance.start_menu);
  }, [appearance]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">Start Menu Customization</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Manage native Windows 11 Start Menu layout density without modifying protected shell files.
          </p>
        </div>

        <button
          onClick={() => void updateStartMenu(draft)}
          className="inline-flex items-center gap-2 rounded-lg bg-cyanaccent-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyanaccent-400"
        >
          <Save className="h-3.5 w-3.5" />
          Apply Start Menu
        </button>
      </div>

      <SafetyBanner
        title="Protected Shell Integrity Enforced"
        description="StartMenuExperienceHost.exe is a protected Windows XAML package. WinTheme Studio uses supported Start_Layout & Start_TrackDocs settings natively; custom translucent Start XAML skins require Windhawk Start Menu Styler."
      />

      <GlassCard className="space-y-4 p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Layout Presets (Windows 11 22H2+)</h2>
          <StatusBadge tone="native" label="NATIVE POLICY" />
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {LAYOUT_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => setDraft({ ...draft, layout: opt.value })}
              className={`rounded-xl border p-4 text-left transition ${
                draft.layout === opt.value
                  ? 'border-cyanaccent-500/50 bg-cyanaccent-500/10'
                  : 'border-white/10 bg-obsidian-950/60 hover:border-white/20'
              }`}
            >
              <p className="text-xs font-semibold text-white">{opt.label}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{opt.desc}</p>
            </button>
          ))}
        </div>

        <label className="flex cursor-pointer items-center justify-between rounded-xl border border-white/10 bg-obsidian-950/60 p-4">
          <div>
            <p className="text-xs font-medium text-slate-100">Show Recently Opened Items & Recommendations</p>
            <p className="mt-0.5 text-[11px] text-slate-400">
              Controls Start_TrackDocs visibility in the Start Menu Recommended feed.
            </p>
          </div>
          <input
            type="checkbox"
            checked={draft.show_recommendations}
            onChange={(e) => setDraft({ ...draft, show_recommendations: e.target.checked })}
            className="h-4 w-4 accent-cyanaccent-500"
          />
        </label>
      </GlassCard>
    </div>
  );
}
