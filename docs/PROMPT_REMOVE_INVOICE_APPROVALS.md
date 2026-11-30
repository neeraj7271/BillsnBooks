# 🗑️ Fully remove the invoice Approvals feature — invoices always post directly

Remove the maker-checker invoice-approval feature entirely. Every non-draft invoice posts straight to the ledger as `ISSUED`; there is no approval queue, no `PENDING_APPROVAL`, no Approvals tab. Continue on `ux/refresh-v6`.

## ⚠️ Scope boundary — do NOT touch these (they are different features)
- **Practice review / sign-off engine** and workflow-stage `requiresApproval` (`practice/jobs`, `practice/settings/workflows`, `practice/settings/services`, the Reviews tab, `service-type.requiresApproval`). KEEP.
- **Timesheet approval** (`approveTimesheet`, `approvalStatus: 'SUBMITTED'|'APPROVED'` in `api-client.ts`). KEEP.
Only the **invoice/sales** approval is being removed.

## Backend removals
1. **Invoice gate** — `apps/api/src/modules/invoice/invoice.service.ts` (~line 386): delete the `isHighValue` / `requiresApproval` / `PENDING_APPROVAL` branch and the `dto.requireApproval` handling. Every non-draft invoice → `status = ISSUED`, `approvalStatus = APPROVED`, posts GL inline. Keep the `dto.isDraft` path unchanged. Also delete the block (~line 471) that creates the `ApprovalRequestOrmEntity` and the "submitted for approval" notification.
2. **Invoice controller** (`invoice.controller.ts`): remove any invoice approve/reject endpoint and `ApprovalStatus` imports tied to it.
3. **Invoice module** (`invoice.module.ts`): remove `ApprovalRequestOrmEntity` from `TypeOrmModule.forFeature([...])`.
4. **Approval module** — delete the folder `apps/api/src/modules/approval/` (controller, service, module) and remove its import + registration in `apps/api/src/app.module.ts` (lines ~23 and ~52).
5. **Entity + datasource** — delete `entities/approval-request.orm-entity.ts` and remove it from the `entities: [...]` list in `data-source.ts`.
6. **DB table** — add ONE new migration that `DROP TABLE IF EXISTS approval_requests CASCADE;`. Do NOT edit historical migrations. (The DB is being reset for fresh testing anyway, but keep migration history consistent.)
7. **Invoice entity columns** — `invoice.orm-entity.ts` has an `approvalStatus` column. Low-risk option: keep the column but always default/set it to `APPROVED` (no migration needed). Only drop it if trivial; don't block the task on it.
8. **Enums** (`packages/shared-types/src/enums.ts`): `InvoiceStatus.PENDING_APPROVAL` and the `ApprovalStatus` enum can stay as dormant values to avoid wide type churn — just ensure the invoice flow never produces `PENDING_APPROVAL`. Remove them only if the reference count is small and clean.

## Frontend removals
9. **Route** — delete `apps/web/src/app/approvals/` (the page).
10. **Sidebar** — remove the `{ label: 'Approvals', href: '/approvals', ... }` item (`sidebar.tsx` ~line 160).
11. **api-client** — remove `listApprovals`, `approveRequest`, `rejectRequest` (`api-client.ts` ~lines 874–887). (Leave `approveTimesheet` alone.)
12. **Invoices list** (`invoices/page.tsx`): drop `PENDING_APPROVAL` from the status union (~52), the `pendingCount` (~133), and the badge/action branches (~213, ~242). Statuses become `DRAFT | ISSUED | CANCELLED`.
13. **Invoice detail** — `invoices/[id]/invoice-header-bar.tsx` (~45, 49, 57–58, 96) and `invoices/[id]/page.tsx` (~248): remove all `PENDING_APPROVAL` UI (the "Pending Approval" badge, the approve/revise affordances).
14. **New invoice** — `invoices/new/invoice-summary.tsx`: remove any "require approval" toggle or high-value "will need approval" notice.
15. **Home/dashboard** (`app/page.tsx`): remove any "pending approvals" widget/count.
16. **Notifications settings** (`settings/notifications/page.tsx`): remove the invoice-approval notification row if present (leave other notification types).

## Verify
- Create a Tax Invoice for **₹1,00,000** → it saves as `ISSUED` and posts GL entries immediately; no approval step anywhere.
- No "Approvals" item in the sidebar; `/approvals` route gone; invoices list shows only DRAFT/ISSUED/CANCELLED.
- Practice Reviews, workflow-stage approvals, and timesheet approval still work (untouched).
- `grep -rnE "listApprovals|approveRequest|rejectRequest|PENDING_APPROVAL" apps/web/src` returns nothing (frontend fully clean).
- `pnpm --filter api build` + `pnpm --filter web build` pass.

Commit: `feat(invoice): remove maker-checker approvals entirely — invoices post directly to the ledger`

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_013vKcb16mNLUvNuPxm9V27Z

Report back: confirm a ₹1L invoice posts directly, the Approvals surface is gone end-to-end, and Practice/timesheet approvals are untouched. Do not claim done with any step incomplete.
