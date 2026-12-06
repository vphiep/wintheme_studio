export const motionTokens = {
  opacityDuration: {
    fast: 0.14,
    normal: 0.22,
    slow: 0.34,
  },
  easing: {
    standard: [0.22, 1, 0.36, 1] as const,
  },
  scale: {
    hover: 1.018,
    press: 0.972,
    drag: 1.03,
    focus: 1.01,
    dockMax: 1.48,
  },
  interaction: {
    entrance: { opacity: 1, y: 0, scale: 1 },
    exit: { opacity: 0, y: -6, scale: 0.985 },
    hover: { scale: 1.018 },
    press: { scale: 0.972 },
    expansion: { scale: 1, opacity: 1 },
    collapse: { scale: 0.96, opacity: 0 },
    drag: { scale: 1.03 },
    focus: { scale: 1.01 },
  },
  stagger: {
    menuItem: 0.028,
    gridItem: 0.035,
  },
} as const;
