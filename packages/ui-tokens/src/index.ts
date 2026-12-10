/** Same values as tokens.css, for code that cannot read CSS variables (three.js, emails, PDFs). */
export const palette = {
  dark: { bg: '#070B1F', surface: '#0F1633', ink: '#F4F1E8', muted: '#9AA1BD', gold: '#D4A64A', gold2: '#F2D58A', crimson: '#C8453B', emerald: '#2FBF8F' },
  light: { bg: '#FAF7EF', surface: '#FFFFFF', ink: '#14204A', muted: '#4F587A', gold: '#D4A64A', gold2: '#F2D58A', crimson: '#A8342B', emerald: '#12704F' },
} as const;

export const stageEase = [0.22, 1, 0.36, 1] as const;
export const radius = { card: 16, pill: 999 } as const;
export const spacingUnit = 8;
export const maxWidth = 1200;
export const iconStroke = 1.5;
