import { useEffect, useState, type CSSProperties } from 'react';

/* Controls of the player's settings sheet and of the Personalization Studio. */

/** A grid of buttons to choose one of many from. */
export function Choices<T extends string>({
  name,
  value,
  values,
  onChange,
  label,
  disabled,
}: {
  name: string;
  value: T;
  values: readonly T[];
  onChange: (v: T) => void;
  label: (v: T) => string;
  disabled: boolean;
}) {
  return (
    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
      {values.map((id) => (
        <button
          key={id}
          type="button"
          data-fs-choice={name}
          data-fs-option={id}
          aria-pressed={value === id}
          disabled={disabled}
          onClick={() => onChange(id)}
          className={`rounded-xl border px-2.5 py-1.5 text-left text-[12px] font-medium transition ${
            value === id
              ? 'border-white/50 bg-white/[0.22] text-white shadow'
              : 'border-white/10 bg-white/[0.05] text-white/65 hover:bg-white/[0.12] hover:text-white'
          }`}
        >
          {label(id)}
        </button>
      ))}
    </div>
  );
}

interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

/**
 * iOS-style segmented control: equal segments, one thumb sliding under the selected one.
 * The thumb moves with a CSS transform (not a shared-layout animation, which kept the sheet
 * from ever being removed after its exit animation).
 */
export function Segmented<T extends string>({
  name,
  value,
  onChange,
  options,
  disabled = false,
  wide = false,
}: {
  name: string;
  value: T;
  onChange: (v: T) => void;
  options: readonly SegmentOption<T>[];
  disabled?: boolean;
  /** Fills the width it is given instead of keeping room for its labels. */
  wide?: boolean;
}) {
  const index = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div
      role="radiogroup"
      data-fs-segmented={name}
      aria-disabled={disabled || undefined}
      className={`relative grid rounded-[9px] bg-white/[0.1] p-[2px] ${wide ? 'w-full' : 'shrink-0'} ${disabled ? 'opacity-50' : ''}`}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(${wide ? 0 : 74}px, 1fr))` }}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute bottom-[2px] left-[2px] top-[2px] rounded-[7px] bg-[#636366] shadow-[0_3px_8px_rgba(0,0,0,0.25),0_1px_1px_rgba(0,0,0,0.2)] transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]"
        style={{
          width: `calc((100% - 4px) / ${options.length})`,
          transform: `translateX(${index * 100}%)`,
        }}
      />
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            data-fs-option={o.value}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={`relative min-w-0 rounded-[7px] ${wide ? 'px-1' : 'px-3'} py-[5px] text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
              active ? 'text-white' : 'text-white/70 hover:text-white'
            }`}
          >
            <span className="block truncate">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Thin Apple-style slider: filled track in the accent, large white knob. */
export function Slider({
  value,
  min,
  max,
  step = 1,
  onChange,
  accent,
  label,
  name = 'blur',
  disabled = false,
  rest,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  accent: string;
  label: string;
  name?: string;
  disabled?: boolean;
  /** Marked on the track: the value of the design. */
  rest?: number;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  const at = rest === undefined ? null : ((rest - min) / (max - min)) * 100;
  return (
    <span className={`relative block ${disabled ? 'opacity-40' : ''}`}>
      <style>{`
.fs-slider { -webkit-appearance: none; appearance: none; background: transparent; height: 28px; }
.fs-slider:focus { outline: none; }
.fs-slider::-webkit-slider-runnable-track { height: 4px; border-radius: 9999px; background: var(--fs-track); }
.fs-slider::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: 24px; height: 24px; margin-top: -10px; border-radius: 9999px; background: #fff; box-shadow: 0 2px 6px rgba(0,0,0,0.35), 0 0 0 0.5px rgba(0,0,0,0.08); transition: transform .12s ease; }
.fs-slider:active::-webkit-slider-thumb { transform: scale(1.08); }
.fs-slider:focus-visible::-webkit-slider-thumb { box-shadow: 0 0 0 3px rgba(255,255,255,0.35), 0 2px 6px rgba(0,0,0,0.35); }
`}</style>
      {at !== null && (
        // The knob is 24 px wide and stays inside the track.
        <span aria-hidden className="pointer-events-none absolute top-[5px] h-[18px] w-px bg-white/30" style={{ left: `calc(12px + (100% - 24px) * ${at / 100})` }} />
      )}
      <input
        type="range"
        data-fs-slider={name}
        aria-label={label}
        disabled={disabled}
        className="fs-slider relative block w-full"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={
          {
            '--fs-track': `linear-gradient(90deg, ${accent} 0%, ${accent} ${pct}%, rgba(255,255,255,0.18) ${pct}%, rgba(255,255,255,0.18) 100%)`,
          } as CSSProperties
        }
      />
    </span>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  accent,
  name,
  disabled = false,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  accent: string;
  name: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      data-fs-toggle-for={name}
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="relative h-[26px] w-[44px] shrink-0 rounded-full transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50 disabled:opacity-40"
      style={{ background: checked ? accent : 'rgba(255,255,255,0.18)' }}
    >
      <span
        aria-hidden
        className="absolute left-[2px] top-[2px] h-[22px] w-[22px] rounded-full bg-white shadow-[0_2px_5px_rgba(0,0,0,0.35)] transition-transform duration-200 ease-[cubic-bezier(0.32,0.72,0,1)]"
        style={{ transform: checked ? 'translateX(18px)' : undefined }}
      />
    </button>
  );
}

/** The number beside a slider; can be typed. */
export function NumberField({
  value,
  unit,
  onCommit,
  label,
  name,
  disabled = false,
}: {
  value: number;
  unit: string;
  onCommit: (v: number) => void;
  label: string;
  name: string;
  disabled?: boolean;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Number(text.replace(',', '.'));
    if (text.trim() !== '' && Number.isFinite(n) && n !== value) onCommit(n);
    else setText(String(value));
  };
  return (
    <span className="flex shrink-0 items-baseline rounded-[8px] bg-white/[0.07] px-2 py-[3px] text-[12.5px] tabular-nums text-white/85 focus-within:bg-white/[0.14]">
      <input
        type="text"
        inputMode="decimal"
        data-fs-number={name}
        aria-label={label}
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') {
            e.stopPropagation();
            setText(String(value));
          }
        }}
        className="w-[4ch] bg-transparent text-right outline-none"
      />
      {unit && <span className="pl-[2px] text-white/45">{unit}</span>}
    </span>
  );
}

const SWATCHES = ['#FFFFFF', '#FF6B6B', '#FF9F45', '#FFD166', '#5CE1A5', '#5EC8FF', '#6E8BFF', '#B26BFF', '#FF7AC6'];

/** Swatches, any colour through the system's picker, and "automatic" where the setting has it. */
export function ColorField({
  value,
  rest,
  onChange,
  label,
  name,
  autoLabel,
  pickLabel,
  disabled = false,
}: {
  value: string | null;
  rest: string;
  onChange: (v: string | null) => void;
  label: string;
  name: string;
  /** Given when the colour may be left to the player. */
  autoLabel?: string;
  pickLabel: string;
  disabled?: boolean;
}) {
  const own = value !== null && !SWATCHES.includes(value);
  return (
    <div data-fs-color={name} role="group" aria-label={label} className={`flex flex-wrap items-center gap-[7px] ${disabled ? 'pointer-events-none opacity-40' : ''}`}>
      {autoLabel && (
        <button
          type="button"
          data-fs-color-auto
          aria-pressed={value === null}
          onClick={() => onChange(null)}
          className={`h-6 rounded-full px-2.5 text-[11.5px] font-medium transition ${value === null ? 'bg-white/25 text-white' : 'bg-white/[0.08] text-white/60 hover:bg-white/15'}`}
        >
          {autoLabel}
        </button>
      )}
      {SWATCHES.map((c) => (
        <button
          key={c}
          type="button"
          data-fs-swatch={c}
          aria-label={c}
          aria-pressed={value === c}
          onClick={() => onChange(c)}
          className={`h-[22px] w-[22px] rounded-full ring-offset-2 ring-offset-[#1c1c20] transition hover:scale-110 ${value === c ? 'ring-2 ring-white/90' : 'ring-1 ring-white/15 ring-offset-0'}`}
          style={{ background: c }}
        />
      ))}
      <label
        title={pickLabel}
        className={`relative h-[22px] w-[22px] cursor-pointer overflow-hidden rounded-full ring-offset-2 ring-offset-[#1c1c20] focus-within:ring-2 focus-within:ring-white/70 ${own ? 'ring-2 ring-white/90' : 'ring-1 ring-white/25 ring-offset-0'}`}
        style={{ background: own ? value : 'conic-gradient(#ff5f5f, #ffd75f, #6dff8a, #5fd4ff, #8a6dff, #ff5fd0, #ff5f5f)' }}
      >
        <input
          type="color"
          data-fs-color-input={name}
          aria-label={`${label}: ${pickLabel}`}
          value={(value ?? rest).toLowerCase()}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      </label>
    </div>
  );
}
