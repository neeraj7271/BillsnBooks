# ⬅️ Back-navigation audit & fix — consistent back buttons on all drill-in pages

A shared `BackButton` already exists (`apps/web/src/components/back-button.tsx`, variants `button|link|icon|pill`, uses `router.back()` with a `fallbackUrl` when there's no history). The problem is **adoption + correctness**, not building one:
- Only **5 Reports pages** use `<BackButton>`.
- Every Practice **detail/form page** uses an **ad-hoc, inconsistent** back control.
- Every **`/practice/settings/*` sub-page has NO back at all** — you drill in from Practice Settings and can only escape via the sidebar.
- **Latent bug:** `BackButton`'s default `fallbackUrl` is `/reports`. Any page that relies on the default will bounce a deep-linked / no-history user to Reports. Every placement MUST pass an explicit `fallbackUrl`.

**This is a navigation consistency pass — do NOT change page logic.** Continue on `ux/refresh-v6`. Match the existing token styles (the component already uses `border-default`, `bg-surface`, `shadow-xs`).

---

## 1. Standardize: one back component, one placement
- Use `<BackButton>` everywhere a back control belongs. **Remove every ad-hoc back control** (hand-rolled `router.back()` buttons, stray `ArrowLeft` back links) and replace with `<BackButton>`.
- **Placement rule:** top-left of the page, in the header row, BEFORE the `<h1>`. Use `variant="link"` for in-header placement (compact), or `variant="icon"` when space is tight on detail pages. Pick ONE and apply it consistently so every page's back looks identical.
- **Always pass `fallbackUrl`** (never rely on the `/reports` default) and a clear `label` (e.g. "Back to clients").

## 2. Add back to every drill-in page that's missing one
These are reached by drilling IN from a parent and currently have ❌ no back — add `<BackButton>` with the fallback shown:

| Page | fallbackUrl | label |
|---|---|---|
| `/practice/settings` | `/practice` | Back to Practice |
| `/practice/settings/services` | `/practice/settings` | Back to settings |
| `/practice/settings/workflows` | `/practice/settings` | Back to settings |
| `/practice/settings/roles` | `/practice/settings` | Back to settings |
| `/practice/settings/custom-fields` | `/practice/settings` | Back to settings |
| `/practice/settings/templates` | `/practice/settings` | Back to settings |
| `/practice/settings/engagement-templates` | `/practice/settings` | Back to settings |

## 3. Replace ad-hoc back with the shared component (fix fallbacks too)
These already have SOME back control but it's ad-hoc/inconsistent — swap to `<BackButton>` with the correct fallback:

| Page | fallbackUrl | label |
|---|---|---|
| `/invoices/new` | `/invoices` | Back to invoices |
| `/invoices/[id]` (in `invoice-header-bar.tsx`) | `/invoices` | Back to invoices |
| `/imports/new` | `/imports` | Back to imports |
| `/imports/[id]/review` | `/imports` | Back to imports |
| `/banking/[id]/reconcile` | `/banking` | Back to banking |
| `/practice/clients/[id]` | `/practice/clients` | Back to clients |
| `/practice/clients/[id]/vault` | `` /practice/clients/${clientId} `` (the parent client) | Back to client |
| `/practice/engagements/[id]` | `/practice/proposals` | Back to proposals |
| `/practice/proposals/new` | `/practice/proposals` | Back to proposals |

## 4. Do NOT add back buttons to top-level sidebar pages
`/practice`, `/practice/jobs`, `/practice/billing`, `/practice/timesheets`, `/practice/documents`, `/practice/calendar`, `/practice/notices`, `/practice/team`, `/practice/capacity` and the other primary nav destinations are reached from the sidebar, not by drilling in — a back button there is noise. They already get context from the top-bar breadcrumb ("Practice / …").
- **Instead (P1):** make the top-bar breadcrumb segments **clickable** (e.g. "Practice" → `/practice`, "Settings" → `/practice/settings`) so the parent is one click away everywhere. Find the breadcrumb/topbar component that renders "Collections / Ageing" etc. and link each segment to its route.

## 5. Behaviour check
- `BackButton` already prefers `router.back()` when `window.history.length > 1`, else `fallbackUrl`. Confirm this holds after your changes — opening a page via a fresh deep link (no history) must land on the correct parent, NOT `/reports`.

---

## Definition of Done (verify, don't assume)
- [ ] Every page in §2 and §3 renders a single `<BackButton>` in the header, top-left, before the title, with the fallback from the table.
- [ ] No ad-hoc back controls remain: `grep -rnE "router\.back\(\)" apps/web/src/app --include=*.tsx` returns only `back-button.tsx` (no page-level hand-rolled backs).
- [ ] No placement relies on the default fallback: `grep -rn "BackButton" apps/web/src/app --include=*.tsx` — every usage passes `fallbackUrl`.
- [ ] Top-level sidebar pages have NO back button added; breadcrumb segments are clickable (P1).
- [ ] Deep-link test: open `/practice/engagements/<id>` and a `/practice/settings/services` directly (new tab) → Back lands on `/practice/proposals` and `/practice/settings` respectively, not `/reports`.
- [ ] `pnpm --filter web build` passes.

Commit: `fix(nav): standardize back navigation — adopt shared BackButton on all drill-in pages, correct fallbackUrls, clickable breadcrumbs`

Report back the list of pages touched and confirm the deep-link fallback test. Do not claim done with any DoD box unchecked.
