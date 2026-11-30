# 🌙 Dark theme fix — "Mix 1 · Graphite + Navy" (surgical, tokens only)

The user reports the current dark theme hurts their eyes. Root cause (verified): the dark base is near-black `#020617` with near-pure-white text `#f8fafc`, and the surface levels barely differ from the background (`--color-surface-sunken` is IDENTICAL to `--color-bg`). Near-black + pure-white causes halation/eye strain, and the flat elevation makes cards invisible.

The user has CHOSEN the replacement palette: **Mix 1 — Graphite + Navy** (warm-neutral graphite base with a subtle cool-blue undertone, blue accent kept).

This is a **surgical change: replace ONLY the `.dark { … }` block in `apps/web/src/app/globals.css`**. Every component already uses these semantic tokens, so the new values flow everywhere automatically — do NOT edit any component. Continue on `ux/refresh-v6`.

## 1. Replace the `.dark` block with exactly this

```css
.dark {
  --background: 21 22 28;
  --foreground: 232 232 236;

  /* Semantic Tokens (Dark Mode — Mix 1: Graphite + Navy) */
  --color-bg: #15161c;
  --color-surface: #1e2029;
  --color-surface-raised: #272a35;
  --color-surface-sunken: #0f1015;
  --color-surface-overlay: rgba(0, 0, 0, 0.6);

  --color-border: #2e313c;
  --color-border-subtle: #24262f;
  --color-border-strong: #3a3d4a;
  --color-border-focus: #4f8ff5;

  --color-text-primary: #e8e8ec;
  --color-text-secondary: #a6a8b2;
  --color-text-muted: #74767f;
  --color-text-inverse: #15161c;

  --color-brand: #4f8ff5;
  --color-brand-hover: #6ba1f7;
  --color-brand-subtle: rgba(79, 143, 245, 0.14);
  --color-brand-text: #9cc0fb;

  --color-success: #34d399;
  --color-success-subtle: rgba(52, 211, 153, 0.13);
  --color-success-text: #6ee7b7;

  --color-warning: #fbbf24;
  --color-warning-subtle: rgba(251, 191, 36, 0.13);
  --color-warning-text: #fcd34d;

  --color-danger: #f87171;
  --color-danger-subtle: rgba(248, 113, 113, 0.13);
  --color-danger-text: #fca5a5;

  --color-info: #38bdf8;
  --color-info-subtle: rgba(56, 189, 248, 0.13);
  --color-info-text: #7dd3fc;

  --color-row-hover: rgba(255, 255, 255, 0.04);
  --color-row-stripe: rgba(255, 255, 255, 0.02);
  --color-focus-ring: rgba(79, 143, 245, 0.4);
  --color-skeleton: #272a35;
}
```

## 2. Remove any dark near-black that bypasses the tokens
Grep and fix any component that hardcodes a near-black dark background instead of using the token:
```
grep -rnE "dark:bg-\[#0[0-9a-f]{5}\]|#020617|#0b1329|dark:bg-slate-950|dark:bg-black" apps/web/src --include=*.tsx
```
Replace any hits with the semantic token (`bg-canvas` / `bg-surface` / `bg-surface-sunken`). `app-shell.tsx` and any auth page using `bg-slate-950` / `dark:bg-slate-950` must use `bg-canvas` instead.

## 3. Verify & show before/after (required)
- Run the web app, toggle dark mode, capture screenshots of these pages in the NEW dark theme (keep the OLD for comparison): Dashboard, Invoices list, New Invoice, Trial Balance report, a Practice page, a dialog open. Save to `docs/ui-review-dark/` as `<page>-dark-new.png` (and `<page>-dark-old.png`).
- Contrast: body text on surface >= 4.5:1, cards visibly separate from the background, no pure-white text, no near-black panels. axe-core contrast must pass.
- `lint:tokens` + `next build` pass.

Commit: `fix(ui): dark theme "Graphite + Navy" — lift off near-black, step surfaces, soften text to end eye strain`.

**Apply sections 1 + 2, produce the before/after dark screenshots in `docs/ui-review-dark/`, and report back for the user to confirm on the real app before anything else.**
