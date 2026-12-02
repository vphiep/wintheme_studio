import { useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { BatteryCharging, Cpu, HardDrive } from 'lucide-react';
import { buildGlassSurfaceStyle } from '../../design-system/materials';
import type { SystemTelemetry, WidgetLayoutItem } from '../../types/liquidGlass';
import { getSpringTransition } from '../animations/motionPresets';

interface GlassWidgetsGridProps {
  widgets: WidgetLayoutItem[];
  telemetry: SystemTelemetry;
  accentHex?: string;
  freePosition?: boolean;
  onPositionChange?: (id: string, x: number, y: number) => void;
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

function CalendarWidgetBody({ accentHex }: { accentHex: string }) {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const today = now.getDate();
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells = Array.from({ length: firstDay + daysInMonth }, (_, i) =>
    i < firstDay ? null : i - firstDay + 1
  );

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-xs font-semibold">
        <span>{now.toLocaleDateString([], { month: 'long', year: 'numeric' })}</span>
        <span className="text-[10px] opacity-65">Today {today}</span>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-[10px] opacity-60">
        {WEEKDAYS.map((d) => (
          <span key={d}>{d}</span>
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
  const reducedMotion = Boolean(useReducedMotion());
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const now = new Date();

  return (
    <div className={freePosition ? 'relative h-full w-full' : 'grid grid-cols-1 gap-4 md:grid-cols-3'}>
      {widgets
        .filter((w) => w.enabled)
        .map((widget) => {
          const style = buildGlassSurfaceStyle(widget.material, {
            radius: 'lg',
            elevated: draggingId === widget.id,
            reflection: true,
            adaptiveTintHex: accentHex,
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
              transition={getSpringTransition('fluid', reducedMotion)}
              style={{
                ...style,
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
              className="cursor-grab p-4 active:cursor-grabbing"
            >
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
                    {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </p>
                  <p className="mt-1.5 text-xs opacity-75">
                    {now.toLocaleDateString([], {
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
                    <BatteryCharging className="mb-1 h-3.5 w-3.5 text-emerald-400" />
                    <p className="font-mono font-semibold">{telemetry.battery_percent ?? 100}%</p>
                    <p className="text-[10px] opacity-65">Power</p>
                  </div>
                </div>
              )}
            </motion.div>
          );
        })}
    </div>
  );
}
