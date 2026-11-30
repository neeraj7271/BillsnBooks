# 🧹 Practice module de-duplication — collapse 18 nav items → 12, no lost functionality

The Practice (Firm mode) sidebar has grown to 18 items, several of which duplicate each other or are settings pages promoted to the top nav. Goal: remove the redundancy, keep every real feature reachable, break no deep links. **Preserve all page logic/components — this is a navigation + consolidation task, not a feature rewrite.** Continue on `ux/refresh-v6`.

Evidence (from the current code):
- `Reviews` (`/practice/reviews`) only calls `/practice/jobs` and shows jobs at the review stage → it is a filtered view of Jobs, not its own module.
- `Tasks` (`/practice/tasks`) has its own `/practice/tasks` API → real data, keep it, but it overlaps Jobs as a work board.
- `Workload` (`/practice/workload`) is a staff-utilization heatmap that duplicates `Capacity` (`/practice/capacity`) and has **0 inbound links** (orphaned).
- `Services`, `Workflows`, `Roles`, `Custom Fields`, `Reminders` are `/practice/settings/*` pages shown BOTH in the top nav AND inside `/practice/settings` → duplicated.
- The `Reminders` nav item points to `/practice/settings/templates`; there is also `/practice/settings/engagement-templates`. Two "templates" pages + a mismatched "Reminders" label.

---

## 1. Rewrite the Firm-mode nav in `apps/web/src/components/sidebar.tsx`
Replace the Firm-mode array (currently the `: [ ... ]` branch, ~lines 198–217, the 18-item list starting `{ label: 'Practice Hub' ...`) with exactly this 12-item list (same object shape/icons already imported):
```ts
[
  { label: 'Practice Hub', href: '/practice', icon: Briefcase },
  { label: 'Clients', href: '/practice/clients', icon: Building2 },
  { label: 'Jobs Pipeline', href: '/practice/jobs', icon: Layers },
  { label: 'Calendar', href: '/practice/calendar', icon: CalendarClock },
  { label: 'Notices', href: '/practice/notices', icon: Bell },
  { label: 'Documents', href: '/practice/documents', icon: FileSpreadsheet },
  { label: 'Timesheets', href: '/practice/timesheets', icon: CalendarClock },
  { label: 'Billing & WIP', href: '/practice/billing', icon: Receipt },
  { label: 'Proposals', href: '/practice/proposals', icon: FileText },
  { label: 'Team', href: '/practice/team', icon: Users },
  { label: 'Capacity', href: '/practice/capacity', icon: Users },
  { label: 'Practice Settings', href: '/practice/settings', icon: Settings },
]
```
Removed from the top nav: `Reviews`, `Tasks` (→ tabs inside Jobs, step 2), `Workload` (→ retired, step 3), and `Services`/`Workflows`/`Roles`/`Custom Fields`/`Reminders` (→ live under Practice Settings, step 4). Do NOT change the Business-mode array (the 5-item branch) — it's already lean.

## 2. Fold Reviews + Tasks into Jobs Pipeline as tabs
On `/practice/jobs`, add a tab strip at the top: **Pipeline** (the existing jobs board, default) · **Review queue** · **Tasks**.
- **Review queue** tab: render the existing `reviews` page component/content (the jobs-at-review view). Reuse the component — move/import it, don't duplicate its logic.
- **Tasks** tab: render the existing `tasks` page component/content (the `/practice/tasks` board).
- Keep the tab in the URL (e.g. `/practice/jobs?tab=review` / `?tab=tasks`) so it's linkable.
- Turn the old routes into redirects (keep bookmarks alive): `/practice/reviews` → `/practice/jobs?tab=review`, `/practice/tasks` → `/practice/jobs?tab=tasks`. Use a Next.js redirect (in `next.config.js` `redirects()` or a small server component that `redirect()`s). Update the 1 file linking to `/practice/reviews` and the 2 files linking to `/practice/tasks` to point at the new tab URLs.

## 3. Retire Workload (duplicate of Capacity)
- `/practice/workload` has 0 inbound links. Delete the page and redirect `/practice/workload` → `/practice/capacity`.
- Before deleting: diff `workload/page.tsx` against `capacity/page.tsx`. If Workload shows any metric Capacity lacks (e.g. a per-member utilization %), port that one piece into Capacity first so nothing is lost. Then remove Workload.

## 4. Keep the settings pages ONLY under Practice Settings
- Removing them from the top nav (step 1) is enough — do NOT delete the `/practice/settings/{services,workflows,roles,custom-fields,templates,engagement-templates}` routes.
- Confirm `/practice/settings` (the hub) links to all of them so they stay reachable. It currently links services/workflows/roles/templates/engagement-templates/team — ADD `custom-fields` if missing.

## 5. Fix the "Reminders"/"templates" naming collision
Inside `/practice/settings` (and each page's own `<h1>`), relabel for clarity:
- `/practice/settings/templates` → display name **"Reminder Rules"** (it manages "X days before an event" reminders).
- `/practice/settings/engagement-templates` → display name **"Engagement Letter Templates"**.
Do not rename the routes/files — only the user-facing labels. Remove the stray top-nav "Reminders" label entirely (done in step 1).

## 6. (Clarity, optional) Documents vs Vault
Leave both — they're two layers (request workflow vs per-client file storage). Just make the labels say so: the Practice nav item stays **Documents** but its page `<h1>`/subtitle should read "Document Requests", and the client-level store stays "Client Vault". No logic change.

---

## 7. Definition of Done (verify, don't assume)
- [ ] Firm nav shows exactly the 12 items above; Business nav unchanged.
- [ ] `/practice/jobs` has Pipeline / Review queue / Tasks tabs, all functional, tab reflected in URL.
- [ ] Visiting `/practice/reviews`, `/practice/tasks`, `/practice/workload` redirects correctly (no 404).
- [ ] All five settings pages reachable from `/practice/settings`; none appear in the top nav.
- [ ] Settings labels read "Reminder Rules" and "Engagement Letter Templates".
- [ ] No dead links: `grep -rnE "/practice/(reviews|tasks|workload)" apps/web/src --include=*.tsx` shows only redirect definitions + updated tab links, no stale `<Link>`s to the old standalone pages.
- [ ] `pnpm --filter web build` passes.

Commit: `refactor(practice): de-duplicate nav (18→12) — fold Reviews/Tasks into Jobs tabs, retire Workload, move settings pages under Practice Settings, fix Reminders/templates labels`

Report back: the final nav list, the three redirects, and confirmation the Jobs tabs work. Do not claim done with any DoD box unchecked.
