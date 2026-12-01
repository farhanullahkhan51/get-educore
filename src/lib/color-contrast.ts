/** Browser-safe colour helpers for readable text on tenant brand colours. */
export const BRAND_DEFAULTS = { primary: "#0f172a", secondary: "#475569", accent: "#c9a24a" } as const;

const DARK_TEXT = "#0f172a";
const LIGHT_TEXT = "#ffffff";

function parseHex(hex: string): [number, number, number] | null {
  const m = hex.trim().replace(/^#/, "");
  const full = m.length === 3 ? m.split("").map((c) => c + c).join("") : m;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number];
}

/** WCAG relative luminance (0 = black, 1 = white). */
export function relativeLuminance(hex: string): number | null {
  const rgb = parseHex(hex);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: number, b: number) {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Dark or white text, whichever reads better on the given background. */
export function getReadableTextColor(bg: string): string {
  const l = relativeLuminance(bg);
  if (l == null) return LIGHT_TEXT;
  const darkL = relativeLuminance(DARK_TEXT)!;
  return contrast(l, darkL) >= contrast(l, 1) ? DARK_TEXT : LIGHT_TEXT;
}
