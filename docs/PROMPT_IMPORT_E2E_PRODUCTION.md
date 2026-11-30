# 🏗️ Make the Import (Bulk Ingestion) feature production-ready, end to end

The import journey is breaking and is hard to understand. This is a full end-to-end pass — unify the flow, make every state self-explanatory, and make the golden path effortless. Continue on `ux/refresh-v6`. Keep the token/elevation styles already in place.

## The #1 structural problem: TWO divergent review UIs (fix this first)
There are two separate implementations of the same "review & post" step, and they behave differently:
- **Wizard:** `/imports/new` → `Step3Validation` (`imports/new/step3-validation.tsx`) — DOES render per-row `errorReasons`.
- **Standalone:** `/imports/[id]/review/page.tsx` ("Batch Resolution / Line Exception Resolver") — does NOT show why rows are RED; different layout, different actions.
A user who uploads in the wizard sees one screen; a user who opens a batch from the `/imports` list sees the other. They diverge and confuse.

**Decision — unify on ONE resolution screen:**
- Make `/imports/[id]/review` the single canonical resolution + post screen.
- The wizard does **Upload → Header Mapping only**, then **routes to `/imports/[id]/review`** for validation, exception resolution, and posting (`router.push('/imports/<batchId>/review')` after mapping is applied).
- The `/imports` list's "open batch" action also routes to `/imports/[id]/review`.
- Delete/retire the wizard's `Step3Validation` and `Step4Post` as separate screens (port anything better from them — e.g. the inline `errorReasons` rendering — into the canonical review page). One code path, one UX.

## 1. Make every RED/blocked row self-explanatory (biggest usability gap)
On the canonical review page, each non-green row MUST show **why** it's blocked, inline — the data already exists (`row.errorReasons: string[]`):
- Add a reason under the row (or an expandable detail / a hover) listing its `errorReasons`, e.g. "Inter-state supply (POS 27 vs Co 29) cannot have CGST/SGST — must be IGST."
- Add a short reason/why column or a red sub-line. Never show a bare RED badge with no explanation.

## 2. Guide the resolution (tell the user what to do)
- Add an instruction banner above the table when blocked rows exist: e.g. "13 rows are blocked by GST tax-split errors. Click **Auto-Fix Tax Splits** to correct inter/intra-state tax automatically." Make Auto-Fix the obvious next action.
- After Auto-Fix runs, show a result toast: "Fixed N rows (converted CGST+SGST↔IGST by Place of Supply). M still need attention." Then reload rows so states update live.
- For rows Auto-Fix can't fix (invalid GSTIN, missing invoice no/date, arithmetic mismatch), tell the user the fix: allow **inline edit** of the offending field and re-validate, OR a clear "fix in source file and re-upload" path. Don't leave the user stuck with a RED row and no way forward.

## 3. Reconcile states, counts, tabs, and the post button (make them consistent + live)
- Summary cards (Total Staged / Clean / Needs Mapping / Blocked), the filter tabs (ALL/GREEN/YELLOW/RED), and the "Approve & Post (N)" button must all derive from the SAME loaded rows and **update immediately** after Auto-Fix, mapping, or master-resolution. Today they can disagree.
- Clarify the state vocabulary for the user (legend or tooltips): GREEN = ready to post, YELLOW = needs party/ledger mapping, RED = statutory/math error, BLUE = maker-checker (amount > ₹5,00,000). Either surface BLUE as its own tab/handling or remove it if unused — don't leave a hidden state.
- "Approve & Post" posts only GREEN rows; the button count must reflect the current GREEN count after fixes. State clearly what happens to rows left un-fixed (they are NOT posted; they stay in the batch for a later re-run).

## 4. Missing-master (YELLOW) resolution must be obvious
- When `scanImportMasters` reports missing parties/items, surface a clear call to action ("5 parties aren't in your ledger — map or create them") that opens `MissingMastersModal`. After resolving, re-scan and update YELLOW→GREEN live.

## 5. The whole journey — polish each touchpoint
- **/imports list:** clear statuses (Processing / Ready for Review / Clarifications / Posted / Failed), a teaching empty state ("Import your sales, purchases, or bank statement from Excel/CSV — download a template to start"), and clicking any batch opens the canonical review page.
- **Wizard stepper:** now 2 setup steps (Upload → Map) then hand-off; make the "Step X of N" header match the reduced flow. Clear Back on every step (use the shared `BackButton`).
- **Post success:** ONE consistent success experience — show posted voucher count + links to the created vouchers/ledger and "Back to imports". (Today the wizard Step4 and the review page show different success UIs.)
- **Errors everywhere visible:** any failed API call (upload, mapping, auto-fix, post) shows a clear inline error, never a silent no-op.

## 6. Templates must ship with realistic multi-row data (see docs/PROMPT_IMPORT_FLOW_FIX.md Part B)
Every template type (sales, purchase, bank, parties, items) downloads with 20–40 realistic, internally-consistent rows (valid GSTINs, HSN/SAC, B2B/B2C, intra/inter-state, deliberate edge cases) so the whole flow demonstrates real behaviour. This is required.

## 7. End-to-end acceptance test (the golden path must pass)
Script/verify this full journey for Sales, Purchase, and Bank:
`/imports → New → download template → upload → auto-mapped headers → route to review → blocked rows show reasons → Auto-Fix clears the tax-split reds → resolve any missing masters → Approve & Post → success with voucher links → batch shows "Posted" in the list.`

## Definition of Done
- [ ] ONE canonical resolution screen (`/imports/[id]/review`); wizard routes to it; duplicate Step3/Step4 retired; list opens it too.
- [ ] Every RED/YELLOW row shows its reason inline (from `errorReasons`).
- [ ] Guidance banner + Auto-Fix result feedback; live state/count updates after every action.
- [ ] Cards, tabs, and Approve-count always reconcile; state legend/tooltips present.
- [ ] A path forward for every blocked row (inline edit or re-upload); missing-masters resolution obvious.
- [ ] Consistent post-success UI with voucher links; all failures surfaced.
- [ ] Templates filled with realistic data (all types).
- [ ] Golden-path E2E passes for Sales/Purchase/Bank; `pnpm --filter web build` + `--filter api build` pass; before/after screenshots of the full flow (both themes) in `docs/ui-review-import/`.

Commit: `feat(import): unify review flow end-to-end — single canonical resolution screen, inline error reasons, guided auto-fix, consistent states + post success`

Report back: confirm the wizard now hands off to the single review screen, blocked rows explain themselves, and the golden path posts cleanly for all three register types. Do not claim done with any box unchecked; this is a production-readiness pass, so do not stop at a partial fix.
