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
    dockMax: 1.48,
  },
  stagger: {
    menuItem: 0.028,
    gridItem: 0.035,
  },
} as const;
