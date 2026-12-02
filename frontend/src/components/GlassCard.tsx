import type { ReactNode } from 'react';

interface GlassCardProps {
  children: ReactNode;
  className?: string;
  elevated?: boolean;
}

export function GlassCard({ children, className = '', elevated = false }: GlassCardProps) {
  return (
    <div
      className={`rounded-xl ${
        elevated ? 'glass-surface-elevated' : 'glass-surface'
      } ${className}`}
    >
      {children}
    </div>
  );
}
