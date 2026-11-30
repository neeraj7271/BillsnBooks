# 🧪 Build the complete manual-testing kit: full feature audit + realistic data + end-to-end test-case docs

The product owner will manually test the ENTIRE platform from scratch — typing data, uploading files, walking every flow — and feed bugs back as they go. Your job: produce a **complete, grounded, exhaustive test kit** so nothing is left untested. This is a large, multi-part task. **Do NOT stop partway.** Work module by module through the full inventory below; if you run low on context, write progress to the index file and resume from the first unchecked module.

## Deliverables (create under `docs/test-plan/`)
1. `docs/test-plan/INDEX.md` — master coverage matrix: every module → status (PENDING/DONE) → link to its test-case file → count of cases (happy/edge/negative). This is the source of truth for "are we done"; it must end with **0 PENDING**.
2. `docs/test-plan/<module>.md` — one structured test-case file per module (see template below).
3. `docs/test-plan/data/` — realistic data for every feature: Excel/CSV files for import/upload features, and **"type-in" data tables** (inside the module MD) for features entered by hand.
4. `docs/test-plan/USER-JOURNEYS.md` — the end-to-end journeys (cross-feature flows) a real CA/business would run, step by step, with the data to use and the expected end state.

Write clean, well-structured Markdown (headings, tables) — these files will be converted into a polished document afterward.

## Method (strict)
- **Audit by reading the real code, never guess.** For every feature, open its page(s) + backend service and record the ACTUAL validations, states, thresholds, and rules. Every "Expected result" in a test case must be traceable to real code (cite the file).
- Reflect the CURRENT/target state (note: invoice maker-checker approvals are being removed — invoices post directly; do not write approval test cases for invoices).
- Realistic Indian data only: valid 15-char GSTINs (Mod-36 checksum — reuse the algorithm in `excel-template.service.ts`), real HSN/SAC codes, statutory GST slabs (0/0.1/0.25/1.5/3/5/12/18/28), `dd/mm/yyyy` dates, ₹ lakh grouping, real-sounding firm names, PAN format. Keep data internally consistent (tax = taxable × rate; debits = credits; GSTIN state code = party state).

## Per-module test-case file template (use for EVERY module)
```
# <Module name>  (route: /...)
## Purpose
One line on what it does (from code).
## User journey
The main flow a user takes, step by step.
## Validations & rules (from code)
Bullet list of every check/state/threshold, each citing file:line.
## Test cases
| # | Case | Type (Happy/Edge/Negative) | Data to use | Steps | Expected result (cite code) |
## Edge & boundary cases
Zero, max, empty, duplicate, very long, special chars, boundary amounts (e.g. exactly at a threshold), round-off (1 paise), inter vs intra state, B2B vs B2C, backdated/period-locked dates, concurrent, pagination limits.
## Negative / error cases
Invalid input per validation rule → expected error message.
## State/UI checks
Empty state, loading, error banner, both light+dark theme, back navigation, pagination, Indian number format, tabular-nums.
## Realistic data
Either a link to a generated file in data/, or an inline "type-in" table of ready-to-enter rows.
```

## Full feature inventory — every one must reach DONE in INDEX.md
**Auth & onboarding:** signup (new tenant+user), login, accept-invite, create first company (auto-seeds CoA + FY + branch + voucher sequence), company switching, RLS isolation.
**Masters:** Parties (create/edit, GSTIN validation, B2B/B2C), Items (goods/service, HSN, tax rate), Ledgers, Numbering series, Invoice branding, Companies, Period locks, Tally connector.
**Sales & billing:** Invoices (create/edit/issue/cancel, GST computation CGST/SGST/IGST, round-off, B2B/B2C, multi-line, discount, different slabs, template switching, PDF), Recurring invoices, Payment Links, Ageing (AR buckets, DSO, follow-ups).
**Money:** Vouchers (double-entry: receipt/payment/journal/contra, debits=credits), Banking (accounts, statements, reconciliation/BRS, discovery tickets, transaction matching).
**Imports (Bulk Ingestion):** all 5 template types (sales, purchase, bank, parties, items) — upload → header mapping → validation → missing-master resolution → post to ledger. Cover EVERY validation state: GREEN, YELLOW (unmapped party), RED (all 13 checks: missing invoice no / missing date / bad date / missing party / invalid GSTIN / invalid POS / invalid HSN / non-slab rate / zero amount / math discrepancy / inter-state-with-CGST / intra-state-with-IGST / CGST≠SGST), BLUE (>₹5,00,000 maker-checker), Auto-Fix Tax Splits, RCM, Excel-serial dates. (Reference/extend the existing TEST-*.xlsx files.)
**Reports:** Trial Balance (must balance), P&L, Balance Sheet (Assets = Liabilities + Equity), General Ledger, Cash-Bank Audit, Customer Sales, Item Sales, Expenses, Payables, shared-report token link, period filters, export.
**Practice (CA firm):** Clients (+ vault/document storage), Services, Workflows, Jobs pipeline (stages, assignment), Proposals → Engagement (e-sign) → auto-spawn jobs, Timesheets (log time → WIP), Billing & WIP (WIP → bill → GST invoice → paid), Profitability, Capacity, Team (invite, roles), Notices, Calendar, Documents, Reminders, Custom Fields, Firm vs Business mode, the Practice review/sign-off engine (KEEP — distinct from invoice approvals).
**Cross-cutting (apply to every module):** multi-tenant RLS isolation (tenant B can't see tenant A), double-entry integrity, period-lock enforcement, Indian ₹ formatting, GST correctness, empty/loading/error states, both themes, back navigation, pagination, lifted-card UI.

## Realistic data generation requirements
- **Import/upload features:** generate `.xlsx` files in `data/` with ≥50 realistic rows for happy-path volume, PLUS labeled test-case files (one row per validation outcome, label in the ID column) so each state is provably reproducible.
- **Manual-entry features:** provide ready-to-type tables in the module MD — exact field values the owner can copy: parties (name, GSTIN, state, type), items (name, HSN, UQC, rate), invoices (party, lines, slab), vouchers (balanced debit/credit legs), practice clients/services/proposals, bank accounts/transactions, etc. Include at least one happy, one edge, one negative row per feature.
- Make a master seed set that is internally consistent so a full journey works: the parties/items used in invoices exist; the invoices feed ageing; timesheets feed WIP; WIP feeds billing.

## End-to-end user journeys (in USER-JOURNEYS.md) — at minimum
1. **New firm from scratch:** signup → create company → add parties & items → create a B2B invoice (inter-state IGST) and a B2C invoice → view in Ageing → record a receipt voucher → see Trial Balance balance.
2. **Bulk onboarding:** import parties master → import items master → import sales register (mixed states/slabs) → resolve reds via Auto-Fix → post → verify GL + reports.
3. **Bank reconciliation:** import bank statement → match transactions → BRS.
4. **CA practice lifecycle:** add client → set up services → proposal → engagement e-sign → jobs spawn → log time → generate WIP bill → convert to GST invoice → mark paid → profitability.
5. **Compliance:** calendar deadlines → notices → documents request/vault.
6. **Multi-tenant safety:** second tenant sees none of the first's data.
For each: numbered steps, the exact data, and the expected end state (balances, statuses, counts).

## Definition of Done
- [ ] `INDEX.md` lists every module from the inventory with status DONE (0 PENDING) and case counts.
- [ ] Each module MD follows the template with happy + edge + negative cases, each expected result citing code.
- [ ] `data/` holds realistic files for all import features + labeled per-state test files; manual features have type-in tables.
- [ ] `USER-JOURNEYS.md` covers the 6 journeys end-to-end with data and expected end states.
- [ ] Cross-cutting checks (RLS, double-entry, period locks, formatting, themes, nav, pagination) appear in the relevant modules.
- [ ] Every GSTIN in generated data passes the Mod-36 checksum; every GST split and voucher balances.

**Do not stop until INDEX.md shows 0 PENDING. Do not summarize as done with modules unaudited. If context runs low, commit progress to INDEX.md and continue from the first PENDING module.** This is a complete-coverage deliverable, not a sample.

Commit: `docs(test-plan): full manual-testing kit — feature audit, realistic data, end-to-end journeys & test cases`

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_013vKcb16mNLUvNuPxm9V27Z
