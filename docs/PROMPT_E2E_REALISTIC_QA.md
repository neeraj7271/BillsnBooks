# 🤖 Production-grade autonomous E2E: real-user testing + fixtures + fix-on-find

Test this platform the way a real accountant/firm would use it in a live office — realistic data, every control exercised, every output verified — then **fix whatever breaks**. This is a large, autonomous, no-early-stop effort. Work the phases in order; if context runs low, write progress to a run log and resume. Branch: `ux/refresh-v6` (or `qa/e2e-hardening`).

Guiding principle: **nothing on the UI is decorative.** Every button, dropdown, input, icon, toggle, tab, modal, link, and menu that is visible MUST actually work. If it's shown but does nothing (or errors), that's a bug to FIX, not just note. No dummy "test test 123" data — use real business-grade data as if running an actual CA firm.

## ⛔ Integrity rules — NO hallucination, NO assumptions, NO fake completion (read first, non-negotiable)
Correctness here is critical. A wrong or invented result is worse than an honest "not done". These rules override convenience.

- **No hallucination.** Never invent selectors, API shapes, field names, routes, data, expected values, or test results. Every selector is verified against the live DOM; every expected output is derived from the real code (cite `file:line`) or actually computed — never guessed. If you don't know, open the code/page and find out.
- **No assumptions.** Do not assume a control works, a value is correct, a page exists, or a flow passed. Prove it by running it and reading the real result. If something is ambiguous, inspect the code — do not fill the gap with a guess.
- **Evidence or it didn't happen.** A step is `PASS` only if a concrete artifact proves it: the Playwright runner output showing it green, a screenshot/trace, and the asserted value matching the expected. No artifact → it is **NOT** pass; mark it `FAIL` or `NOT-RUN`. Never write "works / verified / passed" without the artifact.
- **No false completion.** Do NOT say "complete", "all tested", "done", or "all passing" unless the coverage matrix is fully filled AND the full suite actually ran green in one real invocation. A written summary is not completion. If any item is unverified, the task is NOT complete — state exactly what remains.
- **No early stop.** Do NOT test a subset and declare the rest fine. Every page, every control, every journey, every upload point, every validation state must be actually executed. If you run low on context/time, write precise progress to the run log + coverage matrix and **CONTINUE from the first unfinished item** — never wrap up with a "looks good" summary.
- **Under-claim, never over-claim.** Finding and fixing many bugs is success. A clean "everything passed" with no evidence is a failure of this task.
- **Completion self-check (required before ANY "done" claim):** paste the exact command you ran, its real pass/fail/skip counts from the test runner, and confirm the coverage matrix has zero unchecked rows. If you cannot produce all three, you are not done — keep going.

---

## PHASE 0 — Build a BULK upload-fixtures library (do this first)
Many features require file uploads; they must be tested with **variety and volume**, not one sample each. Create `test/fixtures/` with a rich, realistic set.

### 0a. Find every upload point (scan the code)
Grep for `type="file"`, `FileInterceptor`, `upload`, `multipart`, drag-drop zones. At minimum cover: **Imports** (xlsx/csv — reuse `docs/test-plan/data/`), **Document Vault** (`practice/clients/[id]/vault`), **Practice Documents** (document requests), **Invoice Branding** (company logo + signature), **Company** logo, **Proposals/Engagements** (attachments + e-sign signature), party/item import modals, and any profile/avatar. List each upload point and its accepted types + size limit (read from the code).

### 0b. Generate a BULK set of realistic files (dozens, not one each)
Generate locally where possible (license-clean, deterministic); only fetch a few genuinely "real-looking" samples if the network allows (the sandbox egress is allow-listed — if a download is blocked, generate a synthetic equivalent instead of getting stuck). Produce, at realistic quantities:
- **Company logos** — 10+ PNG/JPG/SVG, varied dimensions (square, wide, tiny, huge 4000px), transparent + solid.
- **Signatures** — 10+ PNG signature images (authorized-signatory style), transparent background.
- **PDFs** — 20+: sample GST registration certificates, PAN cards, invoices, bank statements, engagement letters, agreements, expense receipts; single-page AND multi-page (10+ pages).
- **Documents** — DOCX/XLSX samples for the vault.
- **ID/scan images** — 10+ JPG/PNG mock KYC-style docs (clearly fictitious, no real personal data).
- **Spreadsheets** — reuse/extend the import data sets.
Organize as `fixtures/logos/`, `fixtures/signatures/`, `fixtures/pdfs/`, `fixtures/docs/`, `fixtures/images/`, `fixtures/import/`.

### 0c. Edge-case upload files (these catch real bugs)
- Oversized file just over each feature's limit; a file exactly at the limit.
- Zero-byte file; a corrupt/truncated PDF; a file with the wrong extension (e.g. `.png` that's actually text); a disallowed type (`.exe`, `.bat`).
- Filenames with spaces, unicode, very long names, and path-like names.
Expected: valid files upload + render/download correctly; invalid ones are rejected with a clear error (never a crash or a silent fail).

---

## PHASE 1 — Playwright suite: real-user flows, full element coverage, verified outputs
Build a Playwright E2E suite that behaves like a human working in the product.

### 1a. Setup
- Config for both **headed (slowMo, human-like pacing)** and **headless (CI/coverage)** via a flag. Record **video, screenshots on failure, and traces** for every test.
- Seed realistic business data (reuse the `docs/test-plan/` data tables + generated workbooks + fixtures). Real firm names, valid Mod-36 GSTINs, HSN/SAC, Indian ₹ amounts, dd/mm/yyyy dates. **No obvious dummy values.**
- Data-driven: one test, many rows (happy / edge / negative) from the test-plan tables.

### 1b. Walk EVERY journey from the test plan and ASSERT the outputs
Run all 6 journeys in `docs/test-plan/USER-JOURNEYS.md` end-to-end, and after each action assert the real result, not just "no error":
- GST split (CGST+SGST intra / IGST inter) and invoice totals are arithmetically correct.
- Vouchers balance (debits = credits); Trial Balance nets to zero; Balance Sheet: Assets = Liabilities + Equity.
- Ageing buckets, WIP → bill → GST invoice → paid, profitability numbers match expectations.
- Imports: every validation state (GREEN/YELLOW/all 13 RED/BLUE) resolves as documented; Auto-Fix clears tax-split reds; posting creates the right GL entries.

### 1c. Exhaustive interactive-element coverage ("nothing is for show")
For **every page**, exercise **every** visible control and assert it does something real:
- Every button and icon-button (including the small eye/edit/clone/delete/download icons) → performs its action.
- Every dropdown/select → opens, options load, selection applies.
- Every input/textarea → accepts input, validates, persists.
- Every tab/segmented control, toggle, filter, search box, sort header, pagination control, modal/dialog (open + submit + cancel), and link.
- Flag and FIX: dead buttons, no-op dropdowns, inputs that don't save, controls that 404/500, broken modals.

### 1d. Generate MORE cases — "human-mind" / to-and-fro exploratory scenarios
Beyond the documented cases, add realistic messy-human flows:
- Create → edit → re-save → delete → recreate; cancel halfway and re-enter; partial fills and required-field errors.
- Navigate back/forward mid-flow, refresh mid-form, switch company then return, open the same record in two tabs.
- Sort + filter + paginate large lists; search with partial/undefined/special-char queries.
- Duplicate entries, boundary amounts (0, 1 paise, exactly ₹50,000, very large), backdated/period-locked dates, B2B vs B2C, every GST slab, RCM.
- Rapid repeated clicks (double-submit), submit with slow network, interrupt a long action.
Keep adding scenarios until the common ways a real user could break a flow are covered.

### 1e. Multi-user / concurrency ("to and fro")
- **UI multi-user:** two Playwright browser contexts = two users in the same company. Verify User A's changes appear for User B; role-based differences; and **RLS isolation** — a user in another tenant sees none of this tenant's data (and a spoofed `x-tenant-id` → 403).
- **Race conditions (API-level harness, not the browser):** fire N parallel requests at the same endpoint and assert correctness — e.g. two simultaneous invoice/voucher posts must NOT get duplicate sequence numbers; concurrent edits of one record don't silently clobber; posting while the period is being locked is handled. Browser timing is too loose for true races — use direct parallel API calls for these.

---

## PHASE 2 — Fix-on-find (this is required, not optional)
When a test reveals a broken control, wrong output, dead element, or UI break:
1. Fix the root cause in the code (frontend or backend).
2. Re-run the failing test → green.
3. Log it in `docs/test-plan/E2E-BUGLOG.md`: what broke, root cause, the fix, the test that now guards it.
Keep looping until the suite is green and every interactive element is verified functional. Do not leave known-broken UI behind.

---

## Definition of Done
- [ ] `test/fixtures/` holds the bulk library (logos, signatures, PDFs, docs, images, imports) + all edge-case files; every upload point is covered.
- [ ] Playwright suite runs all 6 journeys headless green, with video/trace artifacts; a headed mode exists for live watching.
- [ ] Every interactive element on every page is exercised and asserted functional (no dead buttons/dropdowns/inputs); outputs (GST, totals, TB, reports, GL) are asserted correct.
- [ ] Exploratory to-and-fro + boundary + multi-user + API race cases are included and passing.
- [ ] `E2E-BUGLOG.md` lists every bug found and the fix; all are fixed and re-verified.
- [ ] `pnpm --filter web build` + `--filter api build` pass; the suite is runnable with one command.
- [ ] `docs/test-plan/E2E-COVERAGE.md` exists: a matrix of every page × every interactive element (button/dropdown/input/tab/modal/icon) with PASS/FAIL and a link to the proving artifact — **zero rows unchecked, zero NOT-RUN**.
- [ ] The final report includes the **real test-runner summary** (e.g. `X passed, Y failed, Z skipped`); any failed or skipped item means the task is NOT done.
- [ ] No step is marked PASS without a linked artifact (screenshot/trace/assertion); no claim of 'complete' without the completion self-check above.

**Do not stop until the suite actually ran green end-to-end, the coverage matrix has zero unchecked rows, and the buglog shows every found issue fixed and re-verified. Do not claim completion without the completion self-check (command + real pass/fail/skip counts + full matrix). This is a production-readiness pass — exhaustive, evidence-backed coverage and fixes, never a sample run or an unverified summary.**

Commit: `test(e2e): realistic full-platform Playwright suite + upload fixtures + concurrency; fix all surfaced UI/contract bugs`

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_013vKcb16mNLUvNuPxm9V27Z
