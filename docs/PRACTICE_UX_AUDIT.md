# Practice Module — UX Audit, User Journeys & Gaps
_Read-only analysis of the current code. No changes made._

## 1. What the Practice module actually is (feature inventory)
The Practice section is a **CA-firm practice-management suite** bolted onto the accounting product. It has a **Firm mode** (full suite) and a **Business mode** (single-entity compliance only), toggled on the hub. Grouped by purpose:

- **Command Center** (`/practice`) — dashboard: KPIs (clients, at-risk, jobs by stage, notices, WIP financials), lists of jobs/notices/deadlines. Only CTA: "New Proposal".
- **Setup / configuration** — Services (catalog of what you sell, with frequency + workflow), Workflows (the stages a job runs through), Roles (staff job roles), Custom Fields, Reminder Rules (`settings/templates`), Engagement Templates, Team (staff + invites + cost rates).
- **Clients** — master list of client businesses + per-client **Vault** (document storage).
- **Sales** — Proposals → (accepted) → Engagement letters with e-sign.
- **Work** — Jobs Pipeline (Kanban through stages) with **Review** and **Tasks** now folded in as tabs.
- **Time** — Timesheets (Log Time: client, optional job, minutes, rate, billable).
- **Money** — Billing & WIP (WIP → Generate Bill → Convert to GST Invoice → Mark Paid) + Profitability (hours, cost, billed, collected, margin).
- **Compliance** — Calendar (auto deadlines), Notices (tax notices received).
- **Capacity** — staff utilization heatmap.

## 2. The intended golden path (the data chain nobody is told about)
Everything downstream depends on the step before it:

```
SETUP           1. Services (+fee & billing model)  2. Workflows (stages)  3. Team (+cost rates)
   │
CLIENTS         4. Add client businesses
   │
SELL            5. New Proposal → price services → generate PDF
   │            6. Accept → Convert to Engagement → client e-signs
   │               └─(backend: ENGAGEMENT_CLIENT_SIGNED → auto-creates client_services → spawnDueJobsFromClientServices)
WORK            7. Jobs appear in Pipeline → assign to staff → move through stages (preparer→review→file)
   │
TIME            8. Staff Log Time against jobs (Timesheets)  →  this becomes "unbilled WIP"
   │
BILL            9. Billing ▸ Unbilled WIP → Generate Bill → Convert to GST Invoice → Mark Paid
   │
MEASURE        10. Profitability (time cost vs billed vs collected = margin)

PARALLEL        Calendar (deadlines) · Notices (tax notices) · Reminders (alerts)
```

**This is why your Billing page shows ₹0 for every client:** WIP = unbilled time (from Timesheets) + retainer/service fees (from signed engagements). In the test data nobody logged time and no engagement with fees is active, so every row is ₹0 and "Generate Bill" is disabled — but **the page never says any of this**. The user sees 100+ clients at ₹0 and a dead button, and concludes the feature is broken.

## 3. Where it lacks (the gaps that block understanding & sales)
- **G1 — No guided onboarding.** There is NO "start here" anywhere (confirmed: no wizard/checklist/getting-started component). Every page is an island. A first-time CA has no idea the 10-step order above exists.
- **G2 — Empty states are dead ends.** Billing ₹0, blank Jobs, blank Timesheets — none tell the user the *next action*. A good empty state is the cheapest onboarding there is, and it's missing.
- **G3 — Hidden dependencies.** You can't use Billing without Timesheets; can't log time without Jobs; can't get Jobs without an Engagement (or a manual job); can't price a Proposal without Services. The UI signposts none of this. Landing on the "wrong" page first = instant wall.
- **G4 — The Billing page itself (your example):**
  - Lists **every** client including ₹0 ones → noise. Should default to "ready to bill" only.
  - **Retainer Draw-down** and **Write-off** inputs float at the top, global and unexplained — a user won't know what they do or that they apply to the next bill. They belong at the Generate-Bill moment, per client, with help text.
  - No link to **where WIP comes from** (Timesheets / Engagements).
  - Jargon: "WIP", "Draw-down", "Realization", "Margin" with zero explanation.
  - "Generate Bill" is disabled with no reason shown ("Nothing to bill yet — log time or add a retainer").
  - The real 4-step flow (WIP → Bill → Invoice → Paid) is actually solid but invisible; needs a legend/stepper.
- **G5 — Jobs page overload.** 1,121 lines, many actions at once (create from service master, custom service, assign, stages, 3 tabs). Overwhelming on first contact; needs progressive disclosure.
- **G6 — Firm vs Business mode unexplained.** It silently changes the whole nav, but nothing tells a new user which to pick or what changes.
- **G7 — Proposal-first assumption.** The hub's only CTA is "New Proposal". Many small CAs don't start with proposals — they already have clients and just want to do compliance and bill. There's no "Add client → create a job → log time → bill" quick path.
- **G8 — Terminology.** Accountant jargon throughout with no microcopy; staff (articles/juniors) using the tool won't know the terms.
- **G9 — Services billing model thin.** Services capture frequency + workflow but the fee/billing-type (retainer vs fixed vs hourly) is weak, so retainer fees don't reliably flow into WIP — compounding the empty-Billing problem.

## 4. Four real user journeys, and where each breaks today
- **A. Solo CA onboarding a new client (end-to-end).** Expected: add client → set up services → proposal → engagement → jobs → log time → bill. Breaks at step 1: no guide tells them to configure Services/Team first, so proposals have nothing to price and billing stays empty.
- **B. Monthly compliance run.** Recurring jobs should spawn each period, get worked, filed, and billed. Breaks because the link "jobs come from engagements/services" is invisible; if setup was skipped, the pipeline is empty with no hint why.
- **C. "I just want to bill a client" (your screenshot).** User opens Billing, sees ₹0 everywhere, dead button, no explanation → abandons. This is the single worst first-impression in the module.
- **D. Firm partner reviewing team work.** Jobs ▸ Review tab + Capacity heatmap. Reasonable, but Capacity/Review aren't connected to a clear "what needs my sign-off today" view on the hub.

## 5. What to edit — prioritized
**P0 — makes it understandable & demo-able (do first):**
1. **Add a "Getting Started" checklist on the Command Center** (dismissible, progress-tracked): Add a client → Set up your services → Add your team → Create your first job → Log time → Generate your first bill. Each item deep-links and checks off from real data. This single change teaches the whole chain.
2. **Rewrite every empty state to teach the next step**, especially: Billing ("No unbilled time yet — log time in Timesheets or sign an engagement with retainer fees", with buttons), Jobs ("No jobs yet — sign an engagement or create a job from a service"), Timesheets ("Log your first time entry").
3. **Fix the Billing page:** default the WIP list to clients with WIP > 0 (toggle "show all"); move Retainer Draw-down / Write-off into the per-client Generate-Bill action with inline help; add a 4-step legend (WIP → Bill → GST Invoice → Paid); show the disabled-reason on "Generate Bill"; add a one-line link "Where does WIP come from?" → Timesheets/Engagements.
4. **Add tooltips/microcopy** for WIP, Draw-down, Realization, Margin, and the Firm/Business toggle.

**P1 — smooths the flow:**
5. Hub: add a second primary action besides "New Proposal" — "Add Client" and "Create Job" — for firms that don't start with proposals.
6. Jobs page: progressive disclosure — lead with the board; tuck "create from service / custom service" behind one "New Job" button.
7. One-time explainer on Firm vs Business mode (what each turns on).
8. Services: make the billing model explicit (retainer / fixed / hourly + amount) so fees flow into WIP.

**P2 — polish:**
9. Cross-links so the chain is walkable: Client → its Proposals/Jobs/Vault; Job → Log time; Engagement → spawned jobs.
10. A hub widget "Needs your attention": jobs awaiting sign-off, overdue deadlines, unbilled WIP ready to invoice.

## 6. One-line verdict
The engine is built and the golden path exists in code — but it's **invisible**. The fix is not more features; it's **guidance, empty states, and sequencing** so a CA understands the flow in seconds. P0 items alone would move this from "confusing" to "sellable".
