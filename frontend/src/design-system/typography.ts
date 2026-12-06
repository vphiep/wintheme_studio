import type React from 'react';
import type { MotionStyle } from 'framer-motion';

export type TypographyTokenName =
  | 'display-large'
  | 'display-medium'
  | 'heading-large'
  | 'heading-medium'
  | 'body-large'
  | 'body-medium'
  | 'body-small'
  | 'caption'
  | 'micro-label';

export const FONT_STACK_UI =
  '"Be Vietnam Pro", "Segoe UI Variable Text", "Segoe UI Variable", "Segoe UI", "Noto Sans", "Noto Sans SC", system-ui, sans-serif';

export const TYPOGRAPHY_TOKENS: Record<
  TypographyTokenName,
  MotionStyle & React.CSSProperties
> = {
  'display-large': {
    fontFamily: FONT_STACK_UI,
    fontSize: '44px',
    lineHeight: '1.08',
    letterSpacing: '-0.03em',
    fontWeight: 600,
    fontVariantNumeric: 'tabular-nums',
  },
  'display-medium': {
    fontFamily: FONT_STACK_UI,
    fontSize: '30px',
    lineHeight: '1.14',
    letterSpacing: '-0.025em',
    fontWeight: 600,
    fontVariantNumeric: 'tabular-nums',
  },
  'heading-large': {
    fontFamily: FONT_STACK_UI,
    fontSize: '20px',
    lineHeight: '1.25',
    letterSpacing: '-0.018em',
    fontWeight: 600,
  },
  'heading-medium': {
    fontFamily: FONT_STACK_UI,
    fontSize: '15px',
    lineHeight: '1.32',
    letterSpacing: '-0.01em',
    fontWeight: 600,
  },
  'body-large': {
    fontFamily: FONT_STACK_UI,
    fontSize: '14px',
    lineHeight: '1.48',
    letterSpacing: '-0.005em',
    fontWeight: 400,
  },
  'body-medium': {
    fontFamily: FONT_STACK_UI,
    fontSize: '12.5px',
    lineHeight: '1.45',
    letterSpacing: '0em',
    fontWeight: 500,
  },
  'body-small': {
    fontFamily: FONT_STACK_UI,
    fontSize: '11.5px',
    lineHeight: '1.42',
    letterSpacing: '0.005em',
    fontWeight: 400,
  },
  caption: {
    fontFamily: FONT_STACK_UI,
    fontSize: '11px',
    lineHeight: '1.35',
    letterSpacing: '0.01em',
    fontWeight: 500,
  },
  'micro-label': {
    fontFamily: FONT_STACK_UI,
    fontSize: '10px',
    lineHeight: '1.25',
    letterSpacing: '0.06em',
    fontWeight: 600,
    textTransform: 'uppercase',
  },
};
