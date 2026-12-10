# ADR 004: Cookie-Persisted Theme & `useEffectsBudget()`

- **Status**: Accepted (Phase 0)
- **Context**: Strict CSP forbids `'unsafe-inline'` scripts, and first paint must never flash between dark ("show time") and light ("house lights up") themes.
- **Decision**:
  - `src/app/layout.tsx` reads the `sjbit_theme` cookie server-side and renders `data-theme` directly on `<html>`, falling back to CSS `@media (prefers-color-scheme: light)` on first visit.
  - `ThemeToggle` uses `document.startViewTransition` with CSS transition fallback and updates `sjbit_theme` cookie.
  - `useEffectsBudget()` defaults to `'lite'` on SSR to avoid hydration mismatch, computes `'full' | 'lite' | 'static'` on the client (respecting `prefers-reduced-motion`, `saveData`, WebGL, hardware hints, and dev-only `?fx=`), and gates motion/3D/video effects.
