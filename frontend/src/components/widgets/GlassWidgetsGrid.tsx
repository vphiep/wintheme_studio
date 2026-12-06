import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Battery, BatteryCharging, Cpu, HardDrive, Plug } from 'lucide-react';
import { useMotionEngine } from '../../animations/motion-provider';
import { accessibleSpring } from '../../animations/reduced-motion';
import { useLiquidGlass } from '../../design-system/liquid-glass';
import { useI18n } from '../../localization';
import type { SystemTelemetry, WidgetLayoutItem } from '../../types/liquidGlass';

interface GlassWidgetsGridProps {
  widgets: WidgetLayoutItem[];
  telemetry: SystemTelemetry;
  accentHex?: string;
  freePosition?: boolean;
  onPositionChange?: (id: string, x: number, y: number) => void;
}

function CalendarWidgetBody({ accentHex }: { accentHex: string }) {
  const { locale, formatDate, t } = useI18n();
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const today = now.getDate();
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells = Array.from({ length: firstDay + daysInMonth }, (_, i) =>
    i < firstDay ? null : i - firstDay + 1
  );

  const weekdays = useMemo(() => {
    const formatter = new Intl.DateTimeFormat(locale, { weekday: 'short' });
    // 2024-01-07 is Sunday
    return Array.from({ length: 7 }, (_, i) => formatter.format(new Date(2024, 0, 7 + i)));
  }, [locale]);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-xs font-semibold">
        <span>{formatDate(now, { month: 'long', year: 'numeric' })}</span>
        <span className="text-[10px] opacity-65">
          {t('common:widgets.today', { day: today })}
        </span>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-[10px] opacity-60">
        {weekdays.map((d, i) => (
          <span key={i}>{d}</span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-[11px]">
        {cells.map((day, idx) => (
          <span
            key={idx}
            style={
              day === today
                ? { backgroundColor: accentHex, color: '#fff', fontWeight: 700 }
                : undefined
            }
            className={`flex h-6 items-center justify-center rounded-lg ${
              day === null ? 'opacity-0' : day === today ? 'shadow' : 'opacity-85 hover:bg-white/10'
            }`}
          >
            {day ?? ''}
          </span>
        ))}
      </div>
    </div>
  );
}

export function GlassWidgetsGrid({
  widgets,
  telemetry,
  accentHex = '#0A84FF',
  freePosition = false,
  onPositionChange,
}: GlassWidgetsGridProps) {
  const { formatTime, formatDate, t } = useI18n();
  const { getSpring, reducedMotion } = useMotionEngine();
  const { resolveMaterial } = useLiquidGlass();
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const now = new Date();
  const dragSpring = accessibleSpring(getSpring('smooth'), reducedMotion);

  return (
    <div className={freePosition ? 'relative h-full w-full' : 'grid grid-cols-1 gap-4 md:grid-cols-3'}>
      {widgets
        .filter((w) => w.enabled)
        .map((widget) => {
          const resolved = resolveMaterial({
            preset: widget.material,
            borderRadius: 22,
            tint: accentHex,
            shadowIntensity: draggingId === widget.id ? 0.56 : 0.34,
          });

          return (
            <motion.div
              key={widget.id}
              drag={!reducedMotion}
              dragMomentum={false}
              dragSnapToOrigin={!freePosition}
              onDragStart={() => setDraggingId(widget.id)}
              onDragEnd={(_, info) => {
                setDraggingId(null);
                if (freePosition && onPositionChange) {
                  onPositionChange(
                    widget.id,
                    Math.max(12, Math.round(widget.x + info.offset.x)),
                    Math.max(56, Math.round(widget.y + info.offset.y))
                  );
                }
              }}
              whileDrag={{ scale: 1.03, zIndex: 25 }}
              transition={dragSpring}
              style={{
                ...resolved.containerStyle,
                color: resolved.textColor,
                ...(freePosition
                  ? {
                      position: 'absolute',
                      left: widget.x,
                      top: widget.y,
                      width: widget.width,
                    }
                  : {}),
                willChange: 'transform',
              }}
              className="lg-surface relative cursor-grab overflow-hidden p-4 active:cursor-grabbing"
            >
              {resolved.renderSpecularLayer && (
                <div aria-hidden className="lg-specular-layer" style={resolved.specularStyle} />
              )}
              {resolved.renderEdgeRing && (
                <div aria-hidden className="lg-edge-ring" style={resolved.edgeRingStyle} />
              )}
              <div className="relative z-10">
              <div className="mb-2.5 flex items-center justify-between">
                <span className="text-[11px] font-medium uppercase tracking-wider opacity-70">
                  {widget.title}
                </span>
                <span className="rounded-md border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] capitalize opacity-75">
                  {widget.material}
                </span>
              </div>

              {widget.kind === 'clock' && (
                <div>
                  <p className="text-4xl font-semibold tracking-tight">
                    {formatTime(now, { hour: '2-digit', minute: '2-digit' })}
                  </p>
                  <p className="mt-1.5 text-xs opacity-75">
                    {formatDate(now, {
                      weekday: 'long',
                      month: 'short',
                      day: 'numeric',
                    })}
                  </p>
                </div>
              )}

              {widget.kind === 'calendar' && <CalendarWidgetBody accentHex={accentHex} />}

              {widget.kind === 'system' && (
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div className="rounded-xl border border-white/10 bg-white/5 p-2.5">
                    <Cpu className="mb-1 h-3.5 w-3.5" style={{ color: accentHex }} />
                    <p className="font-mono font-semibold">{telemetry.cpu_usage_percent.toFixed(0)}%</p>
                    <p className="text-[10px] opacity-65">CPU</p>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-white/5 p-2.5">
                    <HardDrive className="mb-1 h-3.5 w-3.5 text-sky-400" />
                    <p className="font-mono font-semibold">{telemetry.memory_usage_percent.toFixed(0)}%</p>
                    <p className="text-[10px] opacity-65">RAM</p>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-white/5 p-2.5">
                    {typeof telemetry.battery_percent !== 'number' ? (
                      <Plug className="mb-1 h-3.5 w-3.5 text-emerald-400" />
                    ) : telemetry.on_ac_power ? (
                      <BatteryCharging className="mb-1 h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Battery className="mb-1 h-3.5 w-3.5 text-emerald-400" />
                    )}
                    <p className="font-mono font-semibold">
                      {typeof telemetry.battery_percent === 'number' ? `${Math.round(telemetry.battery_percent)}%` : 'AC'}
                    </p>
                    <p className="text-[10px] opacity-65">{t('common:widgets.power')}</p>
                  </div>
                </div>
              )}
              </div>
            </motion.div>
          );
        })}
    </div>
  );
}
