import type React from 'react';
import type { ReactNode } from 'react';
import { motion, type MotionStyle } from 'framer-motion';
import {
  useResolvedGlassMaterial,
  type GlassMaterialInput,
} from '../../design-system/liquid-glass';
import { useMotionEngine } from '../../animations/motion-provider';
import { accessibleSpring } from '../../animations/reduced-motion';

export interface GlassMenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  badge?: string;
  disabled?: boolean;
  danger?: boolean;
}

export interface GlassMenuProps {
  items: GlassMenuItem[];
  activeId?: string;
  onSelect: (id: string) => void;
  material?: GlassMaterialInput;
  title?: string;
  className?: string;
  style?: MotionStyle & React.CSSProperties;
}

/**
 * Floating Liquid Glass navigation/context menu with spring-gliding capsule selection
 * inspired by Apple Liquid Glass pop-up menus.
 */
export function GlassMenu({
  items,
  activeId,
  onSelect,
  material = 'thin',
  title,
  className = '',
  style,
}: GlassMenuProps) {
  const { getSpring, reducedMotion } = useMotionEngine();
  const resolved = useResolvedGlassMaterial(material);
  const spring = accessibleSpring(getSpring('snappy'), reducedMotion);

  return (
    <div
      role="menu"
      style={{
        ...resolved.containerStyle,
        ...style,
      }}
      className={`lg-surface relative overflow-hidden p-2.5 ${className}`}
    >
      {resolved.renderSpecularLayer && (
        <div
          aria-hidden
          className="lg-specular-layer"
          style={resolved.specularStyle}
        />
      )}
      {resolved.renderEdgeRing && (
        <div
          aria-hidden
          className="lg-edge-ring"
          style={resolved.edgeRingStyle}
        />
      )}

      <div className="relative z-10 flex flex-col gap-1">
        {title && (
          <p
            className="px-3 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-wider"
            style={{ color: resolved.mutedTextColor }}
          >
            {title}
          </p>
        )}

        {items.map((item) => {
          const isActive = item.id === activeId;
          const itemColor = item.danger
            ? resolved.isLightSurface
              ? '#BE123C'
              : '#FDA4AF'
            : resolved.textColor;

          return (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => onSelect(item.id)}
              style={{ color: itemColor }}
              className="group relative flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-xs font-medium transition-opacity disabled:pointer-events-none disabled:opacity-40"
            >
              {isActive && (
                <motion.span
                  layoutId="lg-menu-active-pill"
                  transition={spring}
                  aria-hidden
                  className="pointer-events-none absolute inset-0 rounded-xl"
                  style={{
                    background: resolved.isLightSurface
                      ? 'linear-gradient(145deg, rgba(255,255,255,0.62) 0%, rgba(255,255,255,0.28) 100%)'
                      : 'linear-gradient(145deg, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0.08) 100%)',
                    border: resolved.isLightSurface
                      ? '1px solid rgba(255,255,255,0.8)'
                      : '1px solid rgba(255,255,255,0.3)',
                    boxShadow:
                      'inset 0 1px 1px rgba(255,255,255,0.35), 0 4px 12px rgba(0,0,0,0.12)',
                  }}
                />
              )}

              <span className="relative z-10 flex items-center gap-2.5 truncate">
                {item.icon && (
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center opacity-90">
                    {item.icon}
                  </span>
                )}
                <span className="truncate">{item.label}</span>
              </span>

              {item.badge && (
                <span
                  className="relative z-10 rounded-full px-1.5 py-0.5 text-[10px]"
                  style={{
                    backgroundColor: resolved.isLightSurface
                      ? 'rgba(15,23,42,0.08)'
                      : 'rgba(255,255,255,0.12)',
                    color: resolved.mutedTextColor,
                  }}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
