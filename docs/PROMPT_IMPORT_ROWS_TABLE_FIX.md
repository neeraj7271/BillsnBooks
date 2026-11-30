# 🐞 Fix: Import "Line Exception Resolver" table is empty (rows never load)

On the batch review page (`/imports/[id]/review` — "Batch Resolution … / Line Exception Resolver"), the summary cards populate correctly (e.g. Total Staged 24, Clean 11, Blocked 13) but the **row table is empty — only headers show**. Confirmed in code; fix strictly. Continue on `ux/refresh-v6`.

## Root cause (confirmed — do not re-diagnose)
In `apps/web/src/app/imports/[id]/review/page.tsx` (~line 49–51):
```ts
const data = await apiClient.getImportBatch(activeCompanyId, batchId);
setBatch(data);
setRows(data?.rows || []);   // ← data has NO `rows` array → rows = []
```
- `getImportBatch` → backend `getBatch` does `findOne(ImportBatchOrmEntity, …)` with **no `relations: ['rows']`**, so the returned batch carries only summary counts, **not** the staged rows. So `data.rows` is `undefined` → the table gets `[]`.
- The summary cards (24 / 11 / 13) read the batch's count fields, which is why they populate while the table stays blank.
- The actual rows are served by a **separate paginated endpoint** the review page never calls: `GET /v1/companies/:companyId/imports/:batchId/rows` → `apiClient.getImportRows` → `{ rows, total, page, limit }` (and `request()` already unwraps the `{ success, data }` envelope, so `.rows` is directly available).

## The fix
1. In `review/page.tsx`, load rows from the dedicated endpoint instead of off the batch object:
   ```ts
   const [batchRes, rowsRes] = await Promise.all([
     apiClient.getImportBatch(activeCompanyId, batchId),
     apiClient.getImportRows(activeCompanyId, batchId),
   ]);
   setBatch(batchRes);
   setRows(rowsRes?.rows || []);
   ```
   Re-fetch rows the same way after any mutation on this page (auto-fix tax splits, apply quick mapping, resolve masters) so the table reflects changes.
2. **Pagination:** `getImportRows` defaults to `limit = 50`. If a batch can exceed 50 rows, either raise the limit for this view or add paging so ALL staged rows are reachable — don't silently show only the first 50. (24 rows works today, but don't leave the cap as a latent bug.)
3. Keep the existing filter — rows use `validationState` (`GREEN|YELLOW|RED`), which the tab filter already matches. Verify GREEN/YELLOW/RED tabs and the per-row Integrity State badge render from the loaded rows.

## Verify (strict — the table must show data)
- Open the batch in the screenshot (`/imports/[id]/review`): the Line Exception Resolver lists **all 24 staged rows**, each with #, Invoice & Date, Party & GSTIN, Taxable, Total Amount, Integrity State.
- Tab counts / filters work: ALL shows 24, GREEN shows the clean ones, RED shows the blocked ones, and these **reconcile with the summary cards** (Clean 11 / Blocked 13).
- "Auto-Fix Tax Splits" and "Approve & Post (N Vouchers)" still work and the table refreshes after them.
- Confirm the same review page works for Purchase Bills and Bank Statement batches.
- No console errors; `pnpm --filter web build` passes.

## Also check (same class of bug)
Grep the review page and any other detail view for other fields read off `getImportBatch` that the batch doesn't actually return (e.g. nested arrays). Fix any that assume embedded data the summary endpoint doesn't include.

## Definition of Done
- [ ] `review/page.tsx` loads rows via `getImportRows`; Line Exception Resolver shows every staged row.
- [ ] Rows reload after auto-fix / mapping / master-resolution actions.
- [ ] Pagination handled (no silent 50-row cap).
- [ ] Tab counts reconcile with summary cards; filters + Integrity State + Approve & Post work.
- [ ] Verified across Sales / Purchase / Bank batches; build green; screenshot of a populated Step-3 table in `docs/ui-review-import/` (both themes).

Commit: `fix(import): load staged rows from the paginated rows endpoint on the batch review page (table was reading rows off the summary object)`

Report back: confirm the review table now lists all rows, and note anything else that was reading embedded data off the batch summary. Do not claim done with any box unchecked.
