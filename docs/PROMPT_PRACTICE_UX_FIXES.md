# 🧭 Practice UX fixes — make the flow obvious so a CA "gets it" in seconds

Based on the Practice UX audit. The Practice module's golden path works in code but is **invisible**: every page is an island, empty states are dead ends, and Billing shows ₹0 with no explanation. Fix guidance + sequencing + empty states. **Preserve all existing logic/APIs — this is UX, not a feature rewrite.** Continue on `ux/refresh-v6`. Follow the token/elevation rules already in `globals.css` (lifted cards, `bg-surface`, `shadow-card`, `border-subtle`, status tokens).

The intended data chain (reference — this is what the UI must make visible):
`Services + Workflows + Team → Clients → Proposal → Engagement (e-sign) → auto-spawns Jobs → work jobs → Log Time (Timesheets) → Billing (WIP → Bill → GST Invoice → Paid) → Profitability`. Parallel: Calendar / Notices / Reminders.

---

## P0 — the four changes that make it understandable (do all four)

### 1. "Getting Started" checklist on the Practice Command Center (`apps/web/src/app/practice/page.tsx`)
Add a dismissible, progress-tracked checklist card near the top of the hub (Firm mode), above the KPI strip. It teaches the whole chain in one place.

Steps (each deep-links and auto-checks from real data):
1. **Add your first client** → `/practice/clients`
2. **Set up your services & fees** → `/practice/settings/services`
3. **Add your team** → `/practice/team`
4. **Send a proposal / create a job** → `/practice/proposals/new` or `/practice/jobs`
5. **Log your first time entry** → `/practice/timesheets`
6. **Generate your first bill** → `/practice/billing`

Data source: extend the existing command-center dashboard response (`getCommandCenterDashboard` / backend `practice/dashboard`) with a `setupStatus` object of booleans: `hasClients, hasServices, hasTeam, hasJobs, hasTimeEntries, hasBills` (compute from counts already available in that service — do NOT add 6 new frontend round-trips). Render each step with a check when true.
- Show progress "X of 6 done" and a thin progress bar.
- When all 6 are true, auto-hide the card (and allow manual dismiss, persisted in `localStorage` key `practice.gettingStarted.dismissed`).
- Each incomplete step is a clickable row with the deep link + a one-line "why" (e.g. "Services define what you bill and drive job creation").

### 2. Rewrite empty states to teach the next action (not "No data")
Replace the dead-end empty states with an icon + one-line explanation + a primary button. Exact targets:
- **Billing WIP** (`billing/page.tsx`, the `wip.map` / loading block): when no client has WIP, show "No unbilled work yet. WIP comes from time you log and retainer fees on signed engagements." + buttons **Log time** (`/practice/timesheets`) and **View engagements** (`/practice/proposals`).
- **Jobs pipeline** (`jobs/page.tsx`): "No jobs yet. Jobs are created when a client signs an engagement — or add one now." + button **New Job** and link **New Proposal**.
- **Timesheets** (`timesheets/page.tsx`, "No time entries logged yet"): "Log time against a client/job to build billable WIP." + button **Log Time**.
- **Proposals** already has decent copy — leave.
- **Notices / Documents / Capacity**: give each a one-line "what this is + first action" empty state.
Use a shared `<EmptyState>` (already in `packages/ui`) so they're consistent.

### 3. Fix the Billing page (`apps/web/src/app/practice/billing/page.tsx`)
- **Default the WIP list to clients with WIP > 0** (`unbilledHours > 0 || retainerFeeValue > 0`). Add a toggle "Show all clients" for the rest. Today it lists 100+ clients at ₹0 — pure noise.
- **Move Retainer Draw-down / Write-off out of the global header** into the per-client Generate-Bill action (a small popover/row revealed when you click "Generate Bill"), each with inline help text ("Retainer draw-down: amount of prepaid retainer to apply to this bill"). A global mystery input at the top is the #1 confusion.
- **Add a 4-step flow legend** at the top of the Billing tabs: `Unbilled WIP → Bill → GST Invoice → Paid`, so the WIP/Bills/Profitability tabs read as a pipeline, not three unrelated screens.
- **Show the disabled reason** on "Generate Bill" when it's disabled (tooltip: "Nothing to bill — log time or add a retainer fee").
- Add a one-line helper under the page subtitle: "WIP = unbilled time (Timesheets) + retainer/service fees (Engagements)." with those two words linked.

### 4. Add tooltips/microcopy for the jargon
Add short tooltips (reuse `packages/ui/tooltip`) on first use of: **WIP**, **Retainer Draw-down**, **Write-off**, **Realization**, **Margin**, and the **Firm / Business** mode toggle on the hub ("Firm = manage many client businesses and staff. Business = compliance for a single entity."). Plain-English, one sentence each.

---

## P1 — smooths the flow (do after P0)
5. **Hub: add secondary entry actions** beside "New Proposal" — **Add Client** (`/practice/clients`) and **Create Job** (`/practice/jobs`) — so firms that don't start with proposals have an obvious start.
6. **Jobs page progressive disclosure** (`jobs/page.tsx`, 1121 lines): lead with the board; collapse "Create Job from Service Master" + "New Custom Service" behind one **New Job** button/menu instead of showing everything at once.
7. **Services billing model explicit** (`settings/services/page.tsx`): make each service state its billing type (**Retainer / Fixed / Hourly**) and amount clearly, so retainer/service fees actually flow into WIP. Today the fee model is thin, which is part of why Billing stays empty.
8. **One-time Firm/Business explainer**: first time the hub loads with no `setupStatus`, show a one-line note under the mode toggle describing what each mode turns on (dismiss persisted).

## P2 — polish (optional, note only)
9. Cross-links: Client → its Proposals/Jobs/Vault; Job → Log time; Engagement → spawned jobs.
10. Hub "Needs your attention" widget: jobs awaiting sign-off, overdue deadlines, WIP ready to invoice.

---

## Definition of Done (verify, don't assume)
- [ ] Hub shows the Getting Started checklist with live check-offs from `setupStatus`; hides at 6/6 and on manual dismiss.
- [ ] Billing, Jobs, Timesheets, Notices, Documents, Capacity each have a teaching empty state with a working CTA (no bare "No data"/"Loading" as the only content).
- [ ] Billing defaults to clients with WIP; Retainer/Write-off moved to the per-client bill action with help; 4-step legend present; disabled "Generate Bill" shows its reason; WIP-source helper line present.
- [ ] Tooltips present for WIP, Draw-down, Write-off, Realization, Margin, Firm/Business.
- [ ] Hub has Add Client + Create Job actions (P1).
- [ ] `pnpm --filter web build` passes; screenshots of the hub (with checklist) and Billing (empty + with-WIP states) in BOTH themes saved to `docs/ui-review-practice-ux/`.

Commit: `feat(practice-ux): getting-started checklist, teaching empty states, billing clarity + jargon tooltips`

Report back with the screenshots and the `setupStatus` shape you added. Do not claim done with any DoD box unchecked; if context runs low, note progress and continue.
