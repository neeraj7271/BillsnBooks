# 🎨 Theme refresh — Light "Cool Graphite" + Dark "Graphite + Navy" + elevation (no more boxed-in UI)

The user finalized both palettes. Two problems to fix together:
1. **Dark theme hurts the eyes** — near-black `#020617` base + pure-white text + flat elevation where `--color-surface-sunken` equals `--color-bg`.
2. **The whole app looks "bordered"/boxed-in** — every card, panel and section draws a hard 1px `border` on a flat background, so the UI reads as a grid of outlined rectangles instead of lifted surfaces. Modern finance dashboards (Linear, Stripe, Mercury, Vercel) separate surfaces by **elevation** (a lighter card fill + a soft shadow + a faint lit top edge), not by outlining everything.

So this is **tokens + a scoped card-elevation pass** — NOT tokens-only. Continue on `ux/refresh-v6`.

- Sections 1–2: replace the two token blocks (palettes + new shadow/elevation tokens).
- Section 3: wire shadows into Tailwind + switch the card pattern from *outline* to *lift*, and sweep ad-hoc bordered cards.
- Section 4: remove hardcoded colors that bypass tokens.
- Section 5: verify with before/after screenshots in both modes.

---

## 1. Replace the light `:root` block's semantic tokens with exactly this (Light 1 · Cool Graphite)

```css
:root {
  --color-bg: #f7f8fa;
  --color-surface: #ffffff;
  --color-surface-raised: #ffffff;
  --color-surface-sunken: #eef0f3;
  --color-surface-overlay: rgba(15, 16, 20, 0.45);

  --color-border: #e3e6eb;
  --color-border-subtle: #eef0f3;
  --color-border-strong: #d3d7de;
  --color-border-focus: #2f6fe0;

  --color-text-primary: #1a1b20;
  --color-text-secondary: #55575f;
  --color-text-muted: #878a93;
  --color-text-inverse: #ffffff;

  --color-brand: #2f6fe0;
  --color-brand-hover: #255fcc;
  --color-brand-subtle: #eef4fd;
  --color-brand-text: #1d55b8;

  --color-success: #059669;
  --color-success-subtle: #ecfdf5;
  --color-success-text: #047857;

  --color-warning: #d97706;
  --color-warning-subtle: #fffbeb;
  --color-warning-text: #b45309;

  --color-danger: #dc2626;
  --color-danger-subtle: #fef2f2;
  --color-danger-text: #b91c1c;

  --color-info: #0284c7;
  --color-info-subtle: #f0f9ff;
  --color-info-text: #0369a1;

  /* elevation — light cards lift with a soft, cool shadow, not a hard outline */
  --shadow-card: 0 1px 2px rgba(16, 24, 40, 0.04), 0 2px 8px rgba(16, 24, 40, 0.06);
  --shadow-card-hover: 0 2px 4px rgba(16, 24, 40, 0.06), 0 8px 20px rgba(16, 24, 40, 0.10);
  --shadow-popover: 0 4px 12px rgba(16, 24, 40, 0.08), 0 12px 32px rgba(16, 24, 40, 0.14);
}
```
Keep whatever non-color tokens already live in `:root` (density, radius, spacing, the `--background`/`--foreground` rgb pair, etc.). If the light block defines `--color-row-hover` / `--color-row-stripe` / `--color-focus-ring` / `--color-skeleton`, set them to: `--color-row-hover: rgba(15,16,20,0.035); --color-row-stripe: rgba(15,16,20,0.02); --color-focus-ring: rgba(47,111,224,0.35); --color-skeleton: #eef0f3;`.

## 2. Replace the `.dark` block with exactly this (Mix 1 · Graphite + Navy + elevation)

```css
.dark {
  --background: 21 22 28;
  --foreground: 232 232 236;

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

  /* elevation — THE fix for the boxed-in look. Dark cards lift via a lighter fill
     (--color-surface) + a deep soft shadow + a 1px lit top edge, NOT a hard border. */
  --shadow-card: 0 1px 2px rgba(0, 0, 0, 0.40), 0 6px 18px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  --shadow-card-hover: 0 2px 4px rgba(0, 0, 0, 0.45), 0 10px 28px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.05);
  --shadow-popover: 0 2px 8px rgba(0, 0, 0, 0.40), 0 12px 32px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.05);
}
```

---

## 3. Elevation over borders — stop outlining every card (THE main fix)

The palette gives stepped surfaces (`#15161c` canvas → `#1e2029` card → `#272a35` raised), but today the components mask that by drawing `border border-border` on everything. Switch cards from *outline* to *lift*.

### 3a. Wire the shadow tokens into Tailwind
In `apps/web/tailwind.config.js`, under `theme.extend.boxShadow`, add (keep existing entries):
```js
boxShadow: {
  card: 'var(--shadow-card)',
  'card-hover': 'var(--shadow-card-hover)',
  popover: 'var(--shadow-popover)',
},
```

### 3b. Fix the shared card/panel component(s) — do this FIRST, it covers most of the app
Find the shared card primitive(s) — likely `packages/ui/.../card.tsx`, or a `Card`/`Panel`/`Surface` component, or a repeated `rounded-xl border border-border bg-surface` className. Change the default card recipe from outline to lift:

- **FROM:** `bg-surface border border-border rounded-lg` (hard outline, no depth)
- **TO:** `bg-surface border border-border-subtle rounded-xl shadow-card`

Rules for the card recipe:
- Card fill = `bg-surface` (the lighter step), never `bg-canvas`/`bg-bg`. This is what makes it sit *above* the page.
- Border = `border-border-subtle` (a near-invisible hairline just to crisp the edge), **not** `border-border`. In dark, `#24262f` on `#1e2029` is barely there — correct.
- Elevation comes from `shadow-card`. Interactive cards add `hover:shadow-card-hover transition-shadow`.
- Radius = `rounded-xl` (12px) for cards; keep controls/inputs at their existing `rounded-md`/`rounded-lg`.

### 3c. Sweep ad-hoc bordered cards (the proposals/engagement pages etc.)
Many surfaces are hand-rolled `<div class="border border-... rounded-...">` rather than the shared component. Find and convert them:
```
grep -rnE "border border-(border|slate|gray|neutral|zinc)[^ ]*\s+[^\"]*rounded" apps/web/src --include=*.tsx
```
For each **card/panel/list-item container** hit → apply the 3b recipe (`bg-surface border-border-subtle rounded-xl shadow-card`).
Do NOT touch: inputs, selects, textareas, buttons, table cell/row dividers, tab underlines, or `border-l`/`border-t` accent strips — those keep `border-border` and stay flat (shadows on form controls look wrong).

### 3d. Kill double-bordering (the biggest cause of the "boxed" feel)
In the screenshot, a bordered **section** ("PROPOSALS PIPELINE") wraps bordered **item cards** → outline inside an outline. Pick ONE separation per nesting level:
- **Outer section:** no border, no shadow — just the heading + `space-y-3`. Let it be transparent on the canvas.
- **Inner items:** the lifted card recipe (`bg-surface shadow-card border-border-subtle`).
- Never border-in-border. If a section genuinely needs a boundary, use `bg-surface-sunken rounded-xl p-4` (a recessed tray) with **borderless** items inside, OR a bordered section with items separated by `divide-y divide-border-subtle` (no per-item border). One or the other, not both.

### 3e. Popovers / dropdowns / modals / the notification panel
These float, so give them the strongest lift: `bg-surface-raised rounded-xl shadow-popover` and `border-border-subtle` (or no border). The notification bell modal in the top bar must use this, not a hard outline.

---

## 4. Remove hardcoded colors that bypass the tokens
```
grep -rnE "dark:bg-\[#0[0-9a-f]{5}\]|#020617|#0b1329|dark:bg-slate-950|dark:bg-black|bg-slate-950" apps/web/src --include=*.tsx
```
Replace hits with the semantic token (`bg-canvas` / `bg-surface` / `bg-surface-sunken`). `app-shell.tsx` and any auth page using `bg-slate-950` / `dark:bg-slate-950` must use `bg-canvas`.

---

## 5. Verify & show before/after (required)
- Run the web app. In BOTH light and dark, screenshot: Dashboard, Invoices list, New Invoice, Trial Balance report, **Practice → Proposals** (the boxed page from the report), and an open dialog + the notification panel. Save to `docs/ui-review-theme/` as `<page>-<light|dark>-new.png` (keep the OLD dark set for comparison).
- **Elevation check (the point of this pass):** on every page, cards must read as surfaces lifted off the background — visible as a lighter fill + soft shadow, NOT as outlined boxes. No border-in-border anywhere. No card using `bg-canvas`.
- **Contrast (both modes):** body text on surface ≥ 4.5:1, no pure-white text in dark, no near-black panels in dark. axe-core contrast passes in both themes.
- Toggle modes on several pages — it must feel like one coherent system (matched day/night pair).
- `lint:tokens` + `next build` pass.

Commit: `fix(ui): refreshed light+dark themes + elevation pass (lift cards off the bg, end boxed-in look + dark-mode eye strain)`.

**Apply sections 1–4, produce the before/after screenshots in `docs/ui-review-theme/` for BOTH modes (make the Proposals page the hero comparison), and report back for the user to confirm on the real app before anything else.**
