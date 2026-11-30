# ✅ Make invoice approvals optional — post any invoice directly by default

Today every Tax Invoice ≥ ₹50,000 is **force-quarantined into `PENDING_APPROVAL`** and cannot post to the ledger until a partner approves it. The ₹50,000 is hardcoded in `invoice.service.ts` and does NOT read the existing `workflow.require_maker_checker` setting (default `false`). We want the default to be: **anyone can create and post an invoice of any amount directly, no approval** — with dual-control available only if a firm opts in. Continue on `ux/refresh-v6`.

## Current behaviour (confirmed in code — don't re-investigate)
- `apps/api/src/modules/invoice/invoice.service.ts` (~line 386):
  ```ts
  const isHighValue = finalTotal.greaterThanOrEqualTo(50000);
  const requiresApproval =
    documentType === DocumentType.TAX_INVOICE && (dto.requireApproval || isHighValue);
  ```
  → hardcoded, always-on, ignores settings.
- Setting `workflow.require_maker_checker` exists (boolean, **default false**, `settings.registry.ts`) but is never read in the invoice flow.
- Sidebar shows "Approvals" unconditionally (`apps/web/src/components/sidebar.tsx` ~line 160).

## 1. Gate approval on the setting (default off = direct posting)
In `invoice.service.ts`:
- Inject `SettingsService` into the constructor (it's not injected yet).
- Read the toggle for this company/branch: `settingsService.resolve('workflow.require_maker_checker', { tenantId, companyId, branchId })` → boolean (default false).
- Read a configurable threshold (see step 2). Then:
  ```ts
  const makerChecker = <resolved workflow.require_maker_checker>;     // default false
  const threshold = <resolved workflow.approval_threshold>;            // default 50000
  const requiresApproval =
    makerChecker &&
    documentType === DocumentType.TAX_INVOICE &&
    (dto.requireApproval || finalTotal.greaterThanOrEqualTo(threshold));
  ```
- Result: with the setting off (the default), `requiresApproval` is `false` → status `ISSUED`, approvalStatus `APPROVED`, invoice posts to the GL immediately. No quarantine, no Approvals queue.
- Keep `dto.isDraft` behaviour unchanged (drafts still don't post).

## 2. Make the threshold a real setting (only used when maker-checker is on)
Register a new settings key `workflow.approval_threshold` (type number, default `50000`, scopes COMPANY + BRANCH, category WORKFLOW) in `settings.registry.ts`. Read it in step 1. Remove the hardcoded `50000` from the invoice gate. This way a firm that enables dual-control can also tune the amount; firms that don't are unaffected.

## 3. Hide the Approvals tab unless dual-control is on
In `sidebar.tsx`, render the "Approvals" nav item only when `workflow.require_maker_checker` is true for the active company (fetch it the same way the sidebar already resolves `practiceMode`, or via a small settings fetch on mount). Default (off) → the Approvals tab is not shown, matching the simplified flow. Keep the `/approvals` route itself intact so it works for firms that opt in.

## 4. Don't orphan anything
- The invoice-create UI: ensure `requireApproval` is NOT defaulted to true anywhere, and only surface a "require approval" control when maker-checker is enabled.
- One-time safety for existing data: any invoices currently stuck in `PENDING_APPROVAL` (created under the old always-on rule) should remain approvable — since the Approvals route stays, they can still be cleared. (If you're resetting the DB for fresh testing, this is moot, but don't auto-delete them.)

## Verify
- With default settings (maker-checker off): create a Tax Invoice for **₹1,00,000** → it saves as `ISSUED`, posts GL entries immediately, no approval step, and the Approvals tab is absent from the sidebar.
- Turn `workflow.require_maker_checker` ON for a company → a ≥ threshold invoice goes to `PENDING_APPROVAL`, the Approvals tab reappears, and approving it posts the GL. (Dual-control still works when wanted.)
- `pnpm --filter api build` + `pnpm --filter web build` pass.

Commit: `feat(invoice): make maker-checker approval opt-in (default off) — post invoices directly; configurable threshold; hide Approvals tab unless enabled`

Report back: confirm a ₹1L invoice posts directly with default settings, and that enabling the setting restores the approval gate. Do not claim done until both paths are verified.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_013vKcb16mNLUvNuPxm9V27Z
