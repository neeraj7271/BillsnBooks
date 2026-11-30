# 📥 Fix the Bulk Ingestion (Import) flow + fill EVERY template with real data

User report: on `/imports/new` (Bulk Ingestion Engine, Step 1 of 4), they downloaded a template, selected it, clicked **Proceed to Header Mapping**, and **nothing happens** — no advance, no visible error. Also: the templates are too sparse to tell whether the UI works. Two parts, both required. Continue on `ux/refresh-v6`.

## Context (already verified — don't re-investigate these, they're correct)
- Frontend `handleUpload` (`apps/web/src/app/imports/new/page.tsx`) calls `apiClient.uploadImportFile(activeCompanyId, file, importType)` → on success sets batch/headers/mapping and `setCurrentStep(2)`; on throw sets `uploadError` (red banner).
- `uploadImportFile` sends correct multipart `FormData` (`file`, `importType`); `request()` skips JSON Content-Type for FormData and throws on non-2xx.
- Backend route `POST /v1/companies/:companyId/imports/upload` (`import.controller.ts`) returns `{ batch, detectedHeaders, recommendedMapping }` — matches the frontend. Templates ship with ~2 sample rows (`excel-template.service.ts`).
So the contract is fine; the failure is at **runtime**. Find it, don't assume.

---

## PART A — Fix the upload flow (reproduce first, then fix)
1. **Reproduce in the running app with DevTools open** (Network + Console): go to `/imports/new`, pick a Register Type, download the matching template, upload it, click Proceed. Capture:
   - Does `POST /v1/companies/<id>/imports/upload` actually fire? What HTTP status? What response body?
   - Is the company id **empty** in that URL (`/v1/companies//imports/...`)? Any console error? Any thrown-but-unshown error?
2. **Fix by most-likely cause (check in this order):**
   - **Empty `activeCompanyId`.** `page.tsx` reads `const { activeCompanyId } = useCompany()`. If the company context isn't hydrated when the user clicks, the request hits `/v1/companies//imports/upload` and fails. Fix: disable "Proceed" (and show a hint) until `activeCompanyId` is truthy, AND in `handleUpload` guard `if (!activeCompanyId) { setUploadError('No active company selected — pick a company first.'); return; }`.
   - **Silent / invisible error.** Ensure any `uploadError` renders where the user can see it (scroll the banner into view / keep it above the fold) — a failure must NEVER look like "nothing happened". Log the real error to console too.
   - **Parser failure on our own generated template.** Verify the exact file `excel-template.service.ts` produces round-trips: download → upload → `file-parser.service` parses → `autoDetectMapping` returns a mapping → rows > 0. If the generated headers don't match what `autoDetectMapping` expects (so the mapping is empty and the flow stalls), fix the header/key alignment.
   - **Multipart / guard issues:** confirm `FileInterceptor('file')` field name matches, file-size limit is adequate for a filled template, and no tenant/role guard 403s the call.
3. **Make the whole 4-step flow actually complete** with a filled template: upload → Step 2 mapping auto-populates from `recommendedMapping` → Step 3 validation shows rows + GST checks → missing-master resolution works → Step 4 posts to ledger. Fix any step that dead-ends.
4. **Add a regression test:** for each template type, programmatically download it, upload it, and assert the response advances with `detectedHeaders.length > 0` and parsed rows > 0.

## PART B — STRICT: every template must ship with realistic, varied data
This is **mandatory, not optional.** Today each template has ~2 rows, so the user can't see the UI populated. In `apps/api/src/modules/import/excel-template.service.ts`, give **every** template type a rich, realistic sample dataset so uploading any of them fills every downstream screen:

- **Sales Invoices** — 20–30 rows: valid 15-char GSTINs (correct Mod-36 checksum), real HSN/SAC codes, a mix of **B2B and B2C**, both **intra-state (CGST+SGST)** and **inter-state (IGST)**, tax rates across 0/5/12/18/28, realistic Indian customer names, invoice numbers, dates spread across the current FY, correct amount/tax/total with round-off. Include 2–3 deliberate edge cases: a B2C row with blank GSTIN, and a row whose customer isn't a master yet (to exercise missing-master resolution).
- **Purchase Bills** — 20–30 rows, same realism, vendor GSTINs, ITC-eligible/ineligible mix, a couple of RCM rows.
- **Bank Statement** — 25–40 rows across a couple of bank formats (different header styles), credits + debits, realistic narrations (NEFT/UPI/cheque), running balance.
- **Parties Master** — 20+ customers/vendors with GSTIN, state, type.
- **Items Master** — 20+ products/services with HSN/SAC, rate, GST %.

All data must be **internally consistent** (tax = taxable × rate, totals add up, GSTIN state code matches the party state) so GST validation in Step 3 passes for the clean rows and flags only the intended edge cases. Indian formatting throughout (₹, `dd/mm/yyyy`, lakh grouping where shown).

**State this strictly to the implementer:** the templates are the primary way the user evaluates the import UI — thin/empty templates make the feature look broken. Every template type must download with enough realistic rows that Steps 2, 3, and 4 are visibly, fully populated.

---

## Definition of Done
- [ ] Reproduced the "nothing happens" failure and identified the exact cause (state it in the report with the failing request/status).
- [ ] Upload now advances to Step 2 for every register type; failures show a clear, visible error (never silent).
- [ ] `activeCompanyId` guard in place; Proceed disabled until a company is active.
- [ ] Full flow works end-to-end (upload → map → validate → resolve masters → post) with a filled template.
- [ ] Every template type downloads with the realistic row counts above; a clean upload validates green and the intended edge-case rows flag correctly.
- [ ] Regression test (download→upload→advance, rows > 0) passes for all template types.
- [ ] `pnpm --filter api build` + `pnpm --filter web build` pass. Screenshots of Steps 1–4 populated (both themes) in `docs/ui-review-import/`.

Commit: `fix(import): repair bulk-ingestion upload flow (visible errors + company guard) and ship realistic multi-row data in every Excel template`

Report back: the root cause you found, and confirmation each template now populates the full 4-step UI. Do not claim done with any box unchecked.
