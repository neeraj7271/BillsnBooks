# 🔬 FULL UI AUDIT & FIX — every page, every card, every table (NO early stop)

## 0. Read this first — why the last pass failed (do not repeat it)
The theme tokens and the `shadow-card`/elevation variables are ALREADY in `globals.css` and `tailwind.config.js`, and the shared `<Card>` primitive (`packages/ui/src/card.tsx`) is ALREADY correct (`rounded-xl border border-subtle bg-surface shadow-card`). **Yet the app still looks boxed-in.** Proof from the live Ageing page: the KPI cards and the table container are still flat outlined boxes.

Root cause, confirmed by grep on the real code:
- **286 containers** are hand-rolled as `rounded-xl … border-default …` divs that BYPASS `<Card>` — these are the outlined boxes. (`border-default` is used **608 times**; `shadow-card` only **3 times** — almost nothing adopted the elevation.)
- The KPI cards on Ageing live in `apps/web/src/app/collections/ageing/ageing-summary-cards.tsx`, an ad-hoc component, not `<Card>`.
- The previous prompt's sweep grep looked for `border-slate-*` which **does not exist in this codebase** (0 matches) → the agent changed nothing and reported "done." That is the exact failure to avoid.

**This task is NOT done until every one of the 65 routes below has been audited and has before/after screenshots in BOTH themes. Stopping after "a few files" is a FAILED task. Read the Definition of Done (§7) before you start and again before you claim completion.**

---

## 1. The ONLY correct class vocabulary (this codebase's tokens)
Use these utility classes. Do NOT invent `slate/gray/zinc/#hex` classes — they are not wired and will silently do nothing.

| Purpose | Class | Dark value |
|---|---|---|
| Page canvas | `bg-canvas` | `#15161c` |
| Card / panel fill | `bg-surface` | `#1e2029` |
| Raised (popover/modal/menu) | `bg-surface-raised` | `#272a35` |
| Recessed tray (segmented bg) | `bg-surface-sunken` | `#0f1015` |
| Hairline border (default) | `border-default` | `#2e313c` |
| **Near-invisible card hairline** | `border-subtle` | `#24262f` |
| Strong divider | `border-strong` | `#3a3d4a` |
| Primary text | `text-primary` | `#e8e8ec` |
| Secondary text | `text-secondary` | `#a6a8b2` |
| Muted text | `text-muted` | `#74767f` |
| Brand | `bg-brand` / `text-brand` / `text-brand-text` | `#4f8ff5` |
| Status | `*-status-{success,warning,danger,info}` + `-text` / `-subtle` | — |
| **Card elevation** | `shadow-card` (hover: `shadow-card-hover`) | token |
| Popover elevation | `shadow-popover` | token |

---

## 2. The lifted-card recipe vs. what stays flat (the core rule)
**A "card" = any filled, rounded container that holds content** (KPI tiles, panels, list/section wrappers, table frames, dialog bodies, summary boxes).

- **Card recipe (REPLACE every ad-hoc outlined card with this):**
  `bg-surface border border-subtle rounded-xl shadow-card`
  Interactive/clickable cards add: `hover:shadow-card-hover transition-shadow`.
  Floating (dropdown/menu/modal/notification panel/popover): `bg-surface-raised border border-subtle rounded-xl shadow-popover`.
- **The best path:** if a hand-rolled card can simply become `<Card>` from `packages/ui/src/card.tsx`, convert it to `<Card>` instead of re-styling a div. Prefer the primitive.
- **Stays FLAT (do NOT add shadow, keep `border-default`/`border-subtle` as a hairline):** inputs, selects, textareas, buttons, table header underlines, table row dividers (`border-b`, `divide-y`), tab underlines, `border-l`/`border-t` accent strips, segmented-control trays (`bg-surface-sunken`).
- **Kill double-bordering:** never a bordered section wrapping bordered cards. One separation per nesting level. Outer section = heading + spacing, transparent; inner items = lifted cards. If a section needs a boundary use `bg-surface-sunken rounded-xl p-4` with borderless items, OR a bordered frame with `divide-y divide-subtle` rows (no per-row border). Never both.
- **KPI / stat tiles (e.g. `ageing-summary-cards.tsx`):** lifted surface `bg-surface shadow-card border border-subtle rounded-xl`; carry the semantic color as a **3px `border-l-status-*`** accent or a tinted icon chip + the value color — NOT as a full colored glowing outline around the whole tile.
- **Tables:** the table lives inside ONE lifted card frame (`bg-surface border-subtle rounded-xl shadow-card overflow-hidden`). Header row: `bg-surface-sunken` or `bg-surface`, `text-muted text-xs uppercase`, bottom hairline. Rows: `divide-y divide-subtle`, `hover:bg-row-hover`, optional `odd:bg-row-stripe`. No border on every cell.

---

## 3. PHASE 0 (MANDATORY FIRST STEP) — build the audit matrix
Create `docs/ui-audit/UI_AUDIT_MATRIX.md` with one row per route below, columns: `Route | Status | dark before | dark after | light after | notes`. Set every Status = `PENDING`. You will flip each to `DONE` only after it is fixed AND screenshotted. This file is the source of truth for completion.

### All 65 routes (every one must end DONE):
**Auth (3):** /auth/login · /auth/signup · /auth/accept-invite
**Home/Sales (10):** / (home) · /invoices · /invoices/new · /invoices/[id] · /approvals · /parties · /items · /imports · /imports/new · /imports/[id]/review
**Money (4):** /vouchers · /banking · /banking/discovery · /banking/[id]/reconcile
**Collections (3):** /collections/ageing · /collections/payment-links · /collections/recurring
**Reports (11):** /reports · /reports/trial-balance · /reports/profit-and-loss · /reports/balance-sheet · /reports/general-ledger · /reports/cash-bank-audit · /reports/customer-sales · /reports/item-sales · /reports/expenses · /reports/payables · /reports/shared/[token]
**Practice (17):** /practice · /practice/jobs · /practice/clients · /practice/clients/[id] · /practice/clients/[id]/vault · /practice/proposals · /practice/proposals/new · /practice/engagements/[id] · /practice/reviews · /practice/team · /practice/timesheets · /practice/billing · /practice/capacity · /practice/notices · /practice/tasks · /practice/calendar · /practice/documents · /practice/workload
**Practice settings (7):** /practice/settings · /practice/settings/services · /practice/settings/custom-fields · /practice/settings/roles · /practice/settings/engagement-templates · /practice/settings/templates · /practice/settings/workflows
**Settings (8):** /settings · /settings/companies · /settings/invoice-branding · /settings/ledgers · /settings/notifications · /settings/numbering · /settings/periods · /settings/tally
**Misc (1):** /notifications

(Dynamic routes `[id]`/`[token]`: use one real seeded record as the representative instance.)

---

## 4. PHASE 1 — fix the shared primitives ONCE (covers the whole app at once)
Review each of these in `packages/ui/src/` and make sure its default already follows §2 (most need a shadow/surface check, NOT a rewrite). Fixing a primitive fixes every page that uses it:
`card.tsx` (✅ already correct — confirm) · `data-table.tsx` · `table.tsx` · `list-page.tsx` · `report-page.tsx` · `detail-page.tsx` · `form-page.tsx` · `page-header.tsx` · `toolbar.tsx` · `tabs.tsx` · `dialog.tsx` · `alert-dialog.tsx` · `confirm-dialog.tsx` · `dropdown-menu.tsx` · `combobox.tsx` · `select.tsx` · `date-picker.tsx` · `toast.tsx` · `badge.tsx` · `alert.tsx` · `empty-state.tsx` · `error-state.tsx` · `loading-state.tsx` · `skeleton.tsx` · `progress.tsx` · `input.tsx` · `button.tsx`.
Rules: dialogs/menus/combobox/toast → `bg-surface-raised … shadow-popover`. Tables → one lifted frame + `divide-y divide-subtle` rows. Inputs/buttons stay flat. Report any primitive you change in the matrix notes.

## 5. PHASE 2 — per-page sweep (the matrix drives this; go route by route)
Find the ad-hoc offenders with the CORRECT greps:
```
# filled cards that are still outlined boxes (the 286) — convert to the §2 card recipe or <Card>
grep -rnE "rounded-(xl|2xl)" apps/web/src --include=*.tsx | grep "border-default" | grep -vE "shadow-card|divide-|border-l|border-t|border-b|input|button"
# cards missing elevation (filled surface, rounded, no shadow)
grep -rnE "bg-surface(-raised)?[^\"]*rounded-(xl|2xl)" apps/web/src --include=*.tsx | grep -v "shadow-"
# any near-black / hardcoded bypass (should stay 0)
grep -rnE "#020617|#0b1329|bg-black|bg-slate-950|dark:bg-\[#0" apps/web/src --include=*.tsx
```
Start with the known-bad `apps/web/src/app/collections/ageing/ageing-summary-cards.tsx` (KPI tiles) and the Ageing table as the hero fix, then proceed through every route in the matrix.

### §5a. Per-page element checklist — run ALL of these on EVERY route before marking it DONE:
1. **Cards/panels/tiles** → lifted recipe (§2), no outlined boxes, no double-border.
2. **Tables** → single lifted frame, striped/divided rows, muted uppercase header, right-aligned numeric cols with `tabular-nums`, `₹` Indian grouping intact.
3. **KPI/summary tiles** → lifted, accent as left-bar/icon not full outline.
4. **Buttons** → correct variant (one primary per view), consistent height/radius, visible focus ring, hover state; icon-only buttons have `aria-label`.
5. **Badges/status pills** → use `*-status-*-subtle` bg + `-text`, never a raw colored outline.
6. **Inputs/selects/date-pickers/comboboxes** → text fully visible in both themes, placeholder = `text-muted`, visible focus ring, labels present (esp. the recurring-invoice form).
7. **Tabs / segmented controls** → tray `bg-surface-sunken`, active = `bg-surface text-primary shadow-xs`.
8. **Filter/search/toolbar rows** → aligned, consistent spacing, not cramped.
9. **Progress/meters** (e.g. ageing concentration bar) → track `bg-surface-sunken`, segments use status colors, rounded.
10. **Empty / loading / error states** → use the shared primitives, centered, muted copy, not raw text.
11. **Pagination / "showing X of Y"** → present and styled on every list.
12. **Dialogs / dropdowns / popovers / the notification panel** → `bg-surface-raised shadow-popover`, not flat outline.
13. **Sidebar + top bar** → active item, hover, the theme toggle, and notification bell all styled; sidebar scroll contained.
14. **Spacing/typography** → consistent `space-y`, heading sizes, no clipped text, no overflow.
15. **Both themes** → toggle dark⇄light on the page; must be coherent, text ≥ 4.5:1, no pure-white-on-dark, no near-black panel.

After a route passes all 15: capture `docs/ui-audit/shots/<route>-dark.png` and `<route>-light.png`, link them in the matrix, flip Status → `DONE`.

## 6. PHASE 3 — acceptance gates (must all pass)
```
# 1. no filled card still outlined without elevation (target: ~0; any remaining must be justified non-cards)
grep -rnE "rounded-(xl|2xl)" apps/web/src --include=*.tsx | grep "border-default" | grep -vE "shadow-card|divide-|border-l|border-t|border-b|input|button" | wc -l
# 2. no hardcoded near-black bypass (target: 0)
grep -rnE "#020617|#0b1329|bg-black|bg-slate-950|dark:bg-\[#0" apps/web/src --include=*.tsx | wc -l
# 3. shadow-card adoption climbed from 3 into the dozens
grep -rn "shadow-card" apps/web/src --include=*.tsx | wc -l
```
Plus: `pnpm lint:tokens` passes · `pnpm --filter web build` passes · axe-core contrast passes on a sample of 6 pages in both themes.

## 7. DEFINITION OF DONE (hard gate — do not report "completed" until ALL true)
- [ ] `docs/ui-audit/UI_AUDIT_MATRIX.md` exists with **0 routes in PENDING** (all 65 = DONE).
- [ ] Every route has a dark AND light screenshot linked in the matrix.
- [ ] All three acceptance greps (§6) return their target values.
- [ ] `build` + `lint:tokens` pass.
- [ ] The Ageing page (hero) before/after shows lifted KPI tiles + a single lifted table frame, no outlined boxes.

**If any box is unchecked, the task is NOT complete — keep going. Do not stop, do not summarize as done, do not ask whether to continue. Work through the entire matrix. If you run low on context, write progress to the matrix file and continue from the first PENDING route.**

## 8. Commit & report
Commit on `ux/refresh-v6`:
`fix(ui): full UI audit — convert 286 ad-hoc outlined cards to lifted surfaces across all 65 routes; elevation + consistency pass`

Report back as a table: route | status | before→after note. Attach the matrix. Do NOT claim done with any PENDING rows.
