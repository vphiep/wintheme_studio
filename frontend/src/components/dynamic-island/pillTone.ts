/** Deep, readable background tone derived from the artwork palette (colour pill views). */
export function deepTone(hex: string, keep = 0.42): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 'rgb(90, 14, 30)';
  const n = parseInt(m[1], 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(c * keep));
  return `rgb(${ch[0]}, ${ch[1]}, ${ch[2]})`;
}
