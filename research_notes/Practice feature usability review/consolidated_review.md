# Practice feature usability review

**Review date:** 2026-12-03  
**Scope:** `/Users/neeraj/Desktop/Neeraj/Personal/Test`  
**Method:** Read-only review of the Practice sidebar, frontend routes/components, API client, NestJS controller/services/module, entities/migrations, request-context/permission/RLS handling, plus comparison with official product/help documentation and Indian government compliance guidance. No application source code was changed.

This document separates:

- **Evidence:** behavior visible in the repository or in the cited source.
- **Inference:** the likely user or operational consequence of that behavior.
- **Recommendation:** a proposed product or engineering change, not an existing capability.

## Executive conclusion

Practice is a capable but fragmented operations platform. It contains most of the ingredients needed by a CA/accounting firm—clients, proposals, engagements, recurring services, jobs, documents, review, timesheets, WIP, bills, notices and reports—but they are not presented as one understandable lifecycle.

The current mental model is split across at least four overlapping models:

1. **Legacy compliance tasks** created when a client is added.
2. **V2 services/client services** that are intended to generate recurring jobs.
3. **Practice jobs** that hold stages, checklists and review state.
4. **Separate documents, notices, time, billing and client-vault records** that are not consistently linked to the job/service/period.

For an experienced operator this can be workable. For a normal user it creates ambiguity about what to create, which status is authoritative, whether a document is merely uploaded or actually filed, whether a fee is monthly or already billed, and who is expected to act next.

The highest-risk issues are not merely naming problems:

- Most Practice controller endpoints have no route-level role/permission decorator. Tenant isolation is substantially better than role and client-level authorization.
- Several client-viewer document operations can be reached without a client-access check.
- Review, filing, task completion, billing and payment status are not consistently guarded by state, evidence or authority.
- Indian statutory period logic is wrong for TDS because the implementation uses calendar quarters while official TDS quarters follow the Indian financial year.
- Recurring-job and reminder processing appears to be manual/endpoint-driven; no scheduler invocation was found in the reviewed repository.
- Draft billing can remove time from WIP before the draft is finalized, with no obvious cancel/unbill recovery path.

The recommended product direction is one canonical object and flow:

> **Client work item = client + registration/identifier + service/form + statutory period + due dates + owners + evidence requests + review + filing proof + billing.**

The user-facing flow should be:

> **Set up once → Run each period → Collect evidence → Prepare → Review → File and record proof → Bill and collect.**

Legacy tasks should be migrated into, or hidden behind, that model rather than remaining a parallel source of truth.

## 1. Actual end-to-end happy path

### 1.1 Workspace and operating mode

**Evidence**

- `apps/web/src/components/sidebar.tsx:211-230` changes the section title from **Practice** in firm mode to **Compliance** in business mode.
- Firm mode shows Practice Hub, Clients, Jobs Pipeline, Calendar, Notices, Documents, Timesheets, Billing & WIP, Proposals, Team, Capacity and Practice Settings.
- Business mode shows Home, Compliance, Documents, Calendar and Notices.
- `apps/web/src/app/practice/page.tsx:162-187` exposes a firm/business mode switch from the hub.
- `apps/api/src/modules/practice/practice-operations.service.ts:381-395` sets the workspace mode after validating only the enum value. No role check is visible there.

**Actual user flow**

1. A user opens `/practice`.
2. The page decides whether it is a firm command center or a business compliance hub.
3. The sidebar changes materially depending on the mode.
4. The user must understand the difference between managing a firm and managing their own compliance work before the feature becomes legible.

**Inference**

Mode is currently both an information-architecture choice and a tenant-wide setting. A normal user can interpret it as a personal view preference, while the backend treats it as workspace state. If it is not role-protected, a user can also change the view for other users.

### 1.2 First-time setup

**Evidence**

`apps/web/src/app/practice/page.tsx:77-120` presents a six-step Getting Started checklist:

1. Add first client.
2. Set up services and fees.
3. Add team.
4. Send a proposal/create a job.
5. Log first time entry.
6. Generate first bill.

`apps/api/src/modules/practice/practice-operations.service.ts:400-515` calculates setup booleans from clients, services, team, jobs, time entries and bills. `hasTeam` is based on `activeTeamCount > 1`.

**Actual user flow**

- Add a client from the hub or Clients page.
- Configure services and fees separately.
- Add team members separately.
- Choose either proposal or job, even though the checklist combines them in one sentence.
- Log time and generate a bill as setup completion.

**Usability failure**

- A solo firm can never satisfy “Add your team” if the completion rule requires more than one active team member.
- The checklist mixes required configuration with optional commercial workflow. A firm that bills fixed fees and does not track time is encouraged to log time merely to complete onboarding.
- “Send a proposal / create a job” suggests two different branches but points to `/practice/proposals/new`; the header separately offers Create Job and New Proposal.
- Checklist dismissal is stored in browser `localStorage`, so completion is not a durable workspace state and may differ by browser/user.

### 1.3 Client creation and client facts

**Evidence**

- `apps/api/src/modules/practice/practice.service.ts:142-235` creates a `FirmClient`, default vault folders and three legacy tasks for the current month: GSTR-1, GSTR-3B and monthly bank reconciliation.
- Those tasks are created with hardcoded current-month dates and do not appear to be based on GST registration, filing frequency, QRMP status, applicability or client-specific exemptions.
- The newer service/client-service model is registered in `practice.module.ts` and used by `PracticeV2Service`.

**Actual user flow**

1. User creates a client.
2. The legacy service automatically creates compliance tasks.
3. User later assigns services and fees through the newer service model.
4. The service model can subsequently create recurring jobs.

**Inference**

The user can see two representations of the same obligation: a task created on client creation and a job generated from an assigned recurring service. This creates duplicate work, duplicate reminders or disagreement about which status is current.

**External evidence**

The GST Welcome Kit describes GSTR-1 and GSTR-3B timing, but the actual obligation depends on the taxpayer’s applicable return type and filing frequency. See the official GST source:  
<https://tutorial.gst.gov.in/downloads/news/welcome_kit_for_new_taxpyers.pdf#page=20>

### 1.4 Proposal, engagement and activation

**Evidence**

- `apps/web/src/app/practice/proposals/page.tsx` and `proposals/new/page.tsx` provide proposal creation and proposal list actions.
- `apps/api/src/modules/practice/practice-onboarding.service.ts:108-188` creates proposals with client/prospect and line items.
- `practice-onboarding.service.ts:191-203` allows proposal status updates with limited transition validation.
- `practice-onboarding.service.ts:363-475` converts a proposal to an engagement, stores a generated PDF in the client Agreements vault, marks the proposal accepted and creates an engagement.
- `practice-onboarding.service.ts:479-588` supports client signing.
- `practice-onboarding.service.ts:590-642` supports firm countersign and activates the engagement; it also creates client services and calls recurring-job spawning.

**Actual happy path**

1. Select a client or prospect.
2. Add one or more service/fee lines.
3. Send/advance the proposal.
4. Convert it to an engagement.
5. Client signs.
6. Firm countersigns.
7. The engagement becomes active.
8. Client services are created.
9. Initial due jobs may be spawned at countersign.

**Important distinction**

The proposal/engagement path is not the only path to work. Users can also create a job directly from the Jobs page, and client services can be configured independently. The product does not make one route clearly canonical.

**Loop holes**

- Proposal creation does not visibly validate that the supplied `clientId` belongs to the tenant before storing it; the later conversion path performs more validation.
- Status updates are not a strict state machine. A proposal can be moved between statuses without a clear allowed-transition matrix.
- Conversion does not visibly prevent repeated conversion into duplicate engagements.
- Client signature checks consent and signer name, but do not visibly enforce client role, signer identity/email match or the expected engagement status.
- Client signing uses a fallback IP address of `127.0.0.1` if a real address is not provided. That is not reliable evidence of the signer’s network address.
- Firm countersign is not visibly restricted to a firm authority or to a previously client-signed engagement.

### 1.5 Recurring service and job generation

**Evidence**

- `apps/api/src/modules/practice/practice-v2.service.ts:58-156` seeds default Indian CA services including GSTR-1, GSTR-3B, GSTR-2B reconciliation, GSTR-9/9C and TDS 24Q/26Q.
- `practice-v2.service.ts:969-978` computes recurring periods.
- `practice-v2.service.ts:1033-1120` spawns jobs from active client services and checks existing jobs in application code by tenant/client/service/period.
- `apps/web/src/app/practice/jobs/page.tsx:218-238` exposes a manual “Spawn due” action.
- `apps/api/src/modules/practice/practice.controller.ts` exposes the spawn endpoint.
- Repository search found the endpoint and the countersign call, but no clear worker/cron invocation that automatically runs recurring job spawning on a schedule.

**Actual happy path**

1. An active client service has a frequency and fee.
2. A user or the engagement countersign path calls job spawning.
3. The service period is calculated.
4. The system checks whether a job for that period already exists.
5. A job is created with stages/checklist/due date.
6. The user works the job through the pipeline.

**High-risk statutory issue**

The implementation uses calendar quarters (`ceil(month / 3)`) for quarterly services. Indian TDS quarters are financial-year quarters:

- Q1: April–June, due 31 July.
- Q2: July–September, due 31 October.
- Q3: October–December, due 31 January.
- Q4: January–March, due 31 May.

The official TRACES FAQ confirms these periods and due dates:  
<https://traces61contents.tdscpc.gov.in/en/faq-general-tds.html>

The current calendar-quarter calculation can therefore assign the wrong period and due date, including a likely May 1-style result for a January–March “Q4” instead of the official 31 May date.

Other recurring-rule gaps:

- No clear GST frequency/applicability model is applied to the hardcoded client tasks.
- Due-date rules do not visibly model government extensions, special notifications, state/registration differences or taxpayer-specific applicability.
- The database does not enforce uniqueness for tenant/client/service/period. Application-level duplicate checks are vulnerable to concurrent requests.
- Spawned jobs do not consistently populate preparer, reviewer and partner assignments.
- Job creation does not automatically create a linked evidence/document-request plan.

### 1.6 Manual job creation and pipeline

**Evidence**

- `apps/web/src/app/practice/jobs/page.tsx:569-667` asks for client, service, period in `YYYY-MM`, and optional assignee.
- Default stages in `jobs/page.tsx:38-45` are BACKLOG, IN_PROGRESS, REVIEW, AWAITING_CLIENT, FILED and DONE.
- `apps/api/src/modules/practice/practice-workflow.service.ts:286-385` creates a job from a client/service/template.
- Its default due-date logic is based on the current date/template day and clamps the day to 1–28; it is not clearly calculated from the requested statutory period.

**Actual user flow**

1. Open Jobs Pipeline.
2. Click New Job.
3. Select a client and service.
4. Type a period manually.
5. Choose an assignee.
6. Move the job across stages.

**Usability failure**

The user must know whether to use:

- a legacy task,
- a recurring client service,
- a proposal/engagement,
- a manually created job,
- or the review/task tabs nested inside Jobs.

The system does not give a normal user a single “start work for this client and period” command.

### 1.7 Document collection and vault

**Evidence**

- `apps/web/src/app/practice/documents/page.tsx` provides Document Requests and Client Document Vault tabs.
- `apps/api/src/modules/practice/practice.service.ts:424-504` creates legacy document requests with client/title/type/period/due date.
- `apps/api/src/infrastructure/persistence/entities/client-document-request.orm-entity.ts` has no job ID, service ID, form/requirement code, requester, accepter, accepted timestamp or formal filing-proof relation.
- `apps/api/src/modules/practice/document-vault.service.ts` supports upload, versions, restore, audit, delete and recently-deleted recovery.
- The UI’s “Accepted / Filed in Vault” wording can make an accepted upload look like a statutory filing result.

**Actual happy path**

1. Firm user creates a request for a client.
2. Client or staff uploads a file.
3. Request becomes UPLOADED.
4. Staff reviews and accepts or rejects it.
5. Accepted content is available in the client vault.

**Missing lifecycle link**

The request is not intrinsically linked to the job/service/form/period that needs it. A bank statement can be accepted into the vault without making a particular GSTR-3B or reconciliation work item ready. The vault is a repository, not yet an evidence plan.

**Security issue**

`DocumentVaultService` has strong tenant filters in many paths but inconsistent client-level checks:

- `assertClientAccess` has a permissive fallback when a client viewer has no matching client by email.
- `listAllVaultFiles` can return all tenant files when a client viewer has no matched own client.
- `uploadToRequest`, version listing/restoration, metadata updates, audit retrieval, soft delete, recently-deleted listing and restore paths visibly check tenant/file/request identity but do not consistently re-run client access checks.
- `createFolder` and some folder operations do not consistently carry the authenticated user/role into the access check.

Tenant RLS reduces cross-tenant exposure, but it does not substitute for client-level authorization within a firm.

### 1.8 Preparation, review and sign-off

**Evidence**

- `jobs/page.tsx:749-837` provides Submit for Review, Return, Approve & Sign Off and Self Sign-Off controls.
- `apps/api/src/modules/practice/practice-review.service.ts:63-163` submits jobs and notifies a reviewer.
- `practice-review.service.ts:166-287` approves/signs off and can move a job to a final stage.
- `practice-review.service.ts:289-363` returns jobs for rework.
- `practice-review.service.ts:366-399` builds a review inbox.

**Actual happy path**

1. Preparer completes the checklist.
2. Preparer submits the job for review.
3. A reviewer opens the review queue.
4. Reviewer approves or returns it with notes.
5. A final sign-off action can move it to FILED or DONE.

**Loop holes**

- Submit does not visibly require document/evidence completeness.
- Approval does not visibly require the current stage to be IN_REVIEW.
- Approval does not visibly require mandatory checklist items or a filing package.
- “Approve & Sign Off” combines two materially different actions. A normal user cannot tell whether the reviewer is merely approving preparation or making the final filing decision.
- In enforced review mode the preparer cannot approve their own job, which is good, but reviewer authority is broad: a client-job assignment can be enough without verifying the specific reviewer role code.
- Return-for-rework does not visibly enforce reviewer authority as strictly as approval.
- Review history exists, but the state transitions and evidence snapshot are not clearly shown to the end user.

**External comparison**

Karbon’s official VAT workflow makes the handoff explicit with stages such as Prep, Review, Waiting for client, File, Wait for confirmation, Follow-up and Completed, and exposes Bookkeeper and Reviewer ownership:  
<https://karbonhq.com/templates/vat-return-managed-south-africa/>

TaxDome’s official help similarly treats requests, client submission, team notification and work completion as a connected workflow:  
<https://help.taxdome.com/article/1597-client-requests-overview>

### 1.9 Filing and completion

**Evidence**

- `PracticeJob` stores `filingAckNumber`, but does not visibly store a filed timestamp, filing method, filing receipt/file, portal response, challan/payment proof, late reason, extension or source notification.
- `moveJobStage` permits movement to FILED/DONE with acknowledgement information optional.
- Legacy `practice.service.ts:334-380` lets a task be marked FILED with an optional acknowledgement number; it does not make proof mandatory.
- GSTR-9 official guidance says applicable prior returns must be filed before GSTR-9, a filed form cannot be revised, and an ARN is generated and the filed form is available:  
  <https://tutorial.gst.gov.in/userguide/returns/FAQs_gstr9.htm>
- Income Tax’s official page distinguishes AY and Tax Year and lists tax-audit/ITR deadlines as separate obligations:  
  <https://www.incometax.gov.in/iec/foportal/help/all-topics/e-filing-services/income-tax-returns>

**Inference**

“Filed” currently means “someone moved the job to a stage.” It does not reliably mean “the authority accepted the filing and the firm retained proof.” That is dangerous for a compliance product because a green pipeline card can imply completion when evidence is missing.

### 1.10 Timesheets, WIP, billing, invoice and payment

**Evidence**

- `apps/web/src/app/practice/billing/page.tsx:107-169` presents WIP → Bill → GST Invoice → Paid.
- `apps/api/src/modules/practice/practice-billing.service.ts:29-70` accepts time for a client and optionally a job; invalid/mismatched job linkage is not clearly rejected.
- Default hourly rate is ₹1,500 when not supplied.
- `listTimeEntries` identifies unbilled time by `bill_id IS NULL` and `is_write_off=false`, but does not require approved time.
- `createBillFromWip:188-319` selects billable unbilled time without requiring `approvalStatus = APPROVED`; it also includes all active client-service fee amounts by default.
- Creating a draft bill immediately assigns selected time entries to that bill. There is no obvious cancel/unbill endpoint in the reviewed service.
- Retainer drawdown has no visible balance ledger or hard limit.
- `convertBillToGstInvoice:322-397` calls invoice creation outside the initial invoice-id check transaction, so concurrent conversion can race.
- Invoice conversion uses hardcoded SAC `998221` and GST 18% rather than visibly deriving tax configuration per line/client/place of supply.
- `markBillPaid:400-414` lets a tenant user mark a bill paid without payment date, method, transaction reference or reconciliation evidence.
- Dashboard billing totals include DRAFT bills in billed totals, while billing page and invoice state have different semantics.

**Actual happy path**

1. Staff logs time, optionally against a job.
2. Manager may approve time, but billing does not clearly require it.
3. Billing page aggregates time and active fees into WIP.
4. User creates a bill.
5. Time is linked to the draft.
6. User converts to a GST invoice.
7. User marks it paid manually.

**Major data-integrity failure**

An abandoned draft can remove time from the unbilled WIP view even though it is not finalized, invoiced or paid. Conversely, active recurring fees can be included repeatedly because fee schedules do not visibly have a billed-period ledger.

### 1.11 Notices, reminders and reporting

**Evidence**

- `practice-operations.service.ts:132-221` creates and updates notices with client, type, number, status, response notes and document IDs, but no intrinsic work-item/filing relationship or response history.
- Reminder templates and notification rules are available from the operations service and controller.
- `runNotificationRules:289-376` uses a due-date window, has no clear lower-bound/idempotency key, and can repeatedly select overdue work. It creates in-app notifications; WhatsApp is represented as a click-to-send `wa.me` link rather than a confirmed gateway delivery. The rule recipient/template model is not fully honored in the visible implementation.
- `getCapacityHeatmap` is based mainly on open jobs and estimated service hours, with hardcoded weekly buckets.
- Dashboard at-risk logic looks at stages/dates and does not visibly include missing documents, review blockers or notices.
- Dashboard billed totals include draft bills, which can overstate billed/outstanding amounts.

**Actual happy path**

1. User manually runs or triggers reminder rules.
2. In-app notifications are created for eligible users.
3. Staff manages notices separately.
4. Capacity/reporting pages summarize jobs, time, bills and collection.

**Inference**

Reporting is not a single operational truth. A client can be “at risk” because of a date while actually blocked on a document or reviewer; a bill can count as billed before it is finalized; a reminder can repeat on every run.

## 2. Sidebar, route, API and data-model mismatches

| User-facing label/route | What the UI implies | What the implementation actually does | Usability consequence |
|---|---|---|---|
| Practice / Compliance | A coherent product area | Sidebar title changes with workspace mode, and available modules differ significantly | Users do not know whether they are changing role, product, or filter |
| Practice Hub / Home | A guided starting point | Hub has KPI cards, setup checklist, mode switch and shortcuts | It is part onboarding, part dashboard, part settings entry point |
| Jobs Pipeline | The place to manage all work | Also contains Review queue and Tasks tabs; legacy tasks exist outside jobs | “Job,” “task,” and “review” are competing units of work |
| Review | A separate review workspace | `/practice/reviews` redirects to `/practice/jobs?tab=review` | A user who follows a Review link lands in Jobs without explanation |
| Tasks | A separate task workspace | `/practice/tasks` redirects to `/practice/jobs?tab=tasks`; legacy compliance tasks use another API/model | Similar-looking obligations may have different behavior and state |
| Documents / Client Portal badge | A firm document-management page | Firm UI has requests and vault; badge says Client Portal; APIs mix legacy requests and vault | Users cannot tell whether they are acting as staff or client |
| Proposals | Commercial onboarding | Proposal converts to engagement, creates client services and can spawn jobs | The causal chain is hidden; users may create a direct job as well |
| Engagements | A primary work area | Engagement detail is reached through proposal/engagement lists, not a sidebar item | Active engagement is not a first-class daily destination |
| Calendar | Work planning | Calendar is separate from jobs, due dates and notifications | Date information is fragmented |
| Billing & WIP | One billing truth | WIP includes time plus active fee schedules; dashboard WIP is primarily time-based | Billing page and hub can show different amounts |
| Billing → Paid | Payment completion | Any tenant user can manually mark a bill paid, without reconciliation fields | Paid is an assertion, not verified financial state |
| Notices | Compliance notices | Notices lack job/service/filing linkage and response history | A notice can be managed outside the client’s compliance story |
| Practice Settings | Advanced configuration | Appears beside daily work in the main sidebar | Normal users see services, roles, templates and workflows before understanding the core flow |
| Create Job period | A statutory period | Manual form accepts free-form `YYYY-MM`; due-date logic may use current date/template day | User can create an operational period that does not map to authority period |
| Filed | Filing completed | Job can reach FILED/DONE with optional acknowledgement and no required proof | Pipeline status can overstate compliance completion |

### API/data-model mismatch summary

- `PracticeJob` has review fields and a filing acknowledgement, but no complete filing-proof object.
- `ClientDocumentRequest` has a period but no job/service/form/requirement linkage.
- `PracticeTimeEntry` can have client, job and service references without a visible invariant that all belong to the same client.
- `PracticeBill` and lines lack a service-period charge ledger, making recurring-fee double billing possible.
- `ComplianceTaskOrmEntity` and `PracticeJob` represent similar work with different fields and lifecycles.
- `PracticeNotice` is not a child of a work item or filing attempt.
- Notifications are event-like, but rules do not visibly use an idempotent event key or durable delivery record.

## 3. Loophole review by control area

### 3.1 State machine and completion controls — P0/P1

**Evidence**

- Legacy tasks accept broad status changes and optional acknowledgement information.
- Job stage movement validates stage values but not a complete transition graph or evidence package.
- Review approval does not visibly require the current review state, complete checklist or required documents.
- Proposal status updates are not visibly transition-restricted.
- Notice status updates are broad and do not preserve a response history.
- Bills can move from draft to invoice/paid with limited financial controls.

**Risk**

Users can skip preparation, review or evidence steps while still producing a final-looking status. The UI encourages linear progress but the API permits shortcuts.

**Recommendation**

Define explicit state machines for proposal, work item, evidence request, review, filing attempt, bill and notice. Reject invalid transitions at the service/database boundary. Store the actor, timestamp, reason and evidence snapshot for every terminal transition.

### 3.2 Permissions and separation of duties — P0

**Evidence**

- `apps/api/src/common/guards/roles.guard.ts` only enforces metadata when an endpoint has `@Roles` or `@RequirePermission`.
- `apps/api/src/modules/practice/practice.controller.ts` has no visible role/permission decorators on the broad Practice surface.
- Many Practice service methods check tenant and object existence but not the actor’s permission, role, client membership or ownership.
- Review has some maker-checker logic in enforced mode, but return/approval authority is inconsistent.
- Workspace mode, assignment, notice updates, payment marking and several document operations are not visibly role-restricted.

**Risk**

Any authenticated user with a tenant context may be able to perform actions that should require partner/admin/reviewer/billing/client authority. Tenant membership is not the same as business authorization.

**Recommendation**

Create a permission matrix for every mutation, including client-facing actions. Enforce it at controller and service boundaries; never rely on a UI button being hidden. Separate:

- firm admin/partner,
- preparer,
- reviewer,
- billing/finance,
- client approver/signatory,
- client uploader/viewer,
- read-only/reporting.

### 3.3 Tenant isolation versus client isolation — P0

**Evidence**

- `request-context.ts` and `tenant-context.interceptor.ts` correctly derive tenant from the authenticated JWT and use RLS/ALS. A non-super-admin cannot freely override tenant context.
- Practice tables have RLS migrations, including legacy practice tables, jobs, documents, services, engagements, bills and notices.
- Within a tenant, document-vault access checks are not consistent. `DocumentVaultService` contains paths that check tenant/file ID but not the viewer’s client membership.

**Risk**

The organization is protected against many cross-tenant mistakes, but a client user may be able to see or mutate another client’s content if they know or receive an object ID. A firm’s internal tenant-wide access is also broader than normal users may expect.

**Recommendation**

Make client scope explicit in every query and mutation. Add negative authorization tests for every document, request, job, notice, bill and engagement endpoint using:

- same-tenant different client,
- different tenant,
- firm user,
- client viewer with matching client,
- client viewer with no matching client,
- disabled/removed user.

### 3.4 Data integrity and idempotency — P0

**Evidence**

- Recurring job duplicate prevention is application-level, not a visible database unique constraint.
- Client services do not visibly enforce one active subscription per client/service.
- Bill creation can include all active service fee schedules with no billed-period key.
- Invoice conversion checks and creates in separate transactional boundaries.
- Time entries can be attached to a client and an invalid/mismatched job without a clear rejection.
- Draft creation links time entries immediately.

**Risk**

Retries, concurrent clicks, browser refreshes or scheduled/manual overlap can create duplicate jobs, duplicate bills, duplicate invoices or orphaned WIP.

**Recommendation**

Add database constraints and idempotency keys:

- `(tenant_id, client_id, service_type_id, statutory_period)` unique for a work item/attempt policy.
- `(tenant_id, client_id, service_type_id, billing_period, charge_type)` unique for recurring fee charges.
- Conversion idempotency key on the bill/invoice boundary.
- Notification event key plus recipient/channel.
- Validate client/job/service consistency before saving time, documents, notices or billing lines.

### 3.5 Indian compliance period and deadline logic — P0

**Evidence**

- TDS quarter calculation uses calendar quarters rather than financial-year quarters.
- GST setup tasks are hardcoded for a generic current month.
- Income Tax workflows need explicit AY versus FY/Tax Year semantics.
- GSTR-9 has prerequisite returns and an authority filing/ARN result that are not represented in the basic job completion model.

**Official references**

- GST Welcome Kit: <https://tutorial.gst.gov.in/downloads/news/welcome_kit_for_new_taxpyers.pdf#page=20>
- GST GSTR-9 FAQ: <https://tutorial.gst.gov.in/userguide/returns/FAQs_gstr9.htm>
- TRACES TDS FAQ: <https://traces61contents.tdscpc.gov.in/en/faq-general-tds.html>
- Income Tax e-filing/returns help: <https://www.incometax.gov.in/iec/foportal/help/all-topics/e-filing-services/income-tax-returns>

**Recommendation**

Represent periods as typed values, not a free-form string:

- month: `2026-04`,
- Indian financial-year quarter: `FY2026-Q1` meaning April–June 2026,
- financial year: `FY2025-26`,
- assessment year: `AY2026-27`,
- tax year where applicable.

Store both authority due date and firm target date, with extension source, effective date and “last checked” metadata. Never infer applicability solely from a generic service name.

### 3.6 Audit and evidence — P0/P1

**Evidence**

- Some important actions log audit events: engagement signing, job review actions and document upload.
- Other sensitive changes do not visibly require audit: broad task status changes, notice edits, payment marking, workspace mode changes, several document metadata/delete/restore operations and some assignments.
- Filing is represented mainly by a stage and optional acknowledgement string.

**Risk**

After an error, the firm cannot reliably answer who changed the status, who approved, what evidence was used, which version was filed, or when the client was informed.

**Recommendation**

Use a single append-only activity stream per work item covering:

- status transition,
- field change,
- evidence upload/version/accept/reject,
- review decision,
- filing attempt/result/ARN/receipt,
- client notification/delivery,
- invoice/payment/reversal.

### 3.7 Notifications and recovery — P1

**Evidence**

- Notification rules can repeatedly select overdue items because there is no visible per-event send key or lower bound.
- WhatsApp is a click-to-send link, not a guaranteed delivery status.
- Rejection, return, filing and billing notifications are not consistently represented as a user-facing communication timeline.
- Document vault has version/recently-deleted restoration, but related request/job state is not clearly restored atomically.

**Risk**

The firm may spam clients, believe a reminder was delivered when it was not, or restore a file without restoring the work item’s evidence state.

**Recommendation**

Create durable notification records with channel, recipient, template version, event key, sent/failed/acknowledged state, retry count and opt-out. Add “undo/cancel draft,” “unbill,” “reopen with reason,” and “create correction/revision attempt” recovery paths.

### 3.8 Financial and tax configuration — P0/P1

**Evidence**

- GST conversion hardcodes SAC and GST rate defaults.
- Retainer drawdown is not visibly constrained by a balance ledger.
- Mark paid lacks payment reference/reconciliation fields.
- Dashboard billed totals include drafts.

**Risk**

Invoices and management reports can be wrong even if the UI flow appears successful.

**Recommendation**

Require explicit billing policy per client/service: fixed fee, hourly, retainer, milestone, expense, tax treatment, SAC/HSN, GST rate, place of supply, RCM and approval rule. Keep draft, finalized, invoiced, paid, partially paid, void and reversed separate.

## 4. Why normal users struggle

### The product names objects by implementation history

“Task,” “job,” “service,” “client service,” “engagement,” “proposal,” “document request,” “vault file,” “notice,” “WIP,” “bill” and “invoice” are all reasonable expert terms, but the product does not explain their relationships. A normal user asks:

- “Do I create a service or a job?”
- “Why did adding a client create tasks?”
- “Is the job the return, or is the task the return?”
- “Does Accepted mean filed?”
- “Why is a bill visible before it is an invoice?”
- “Who needs to act next?”

### The sidebar is organized by module, not by the user’s next decision

The current sidebar makes the user choose among Clients, Jobs, Calendar, Documents, Notices, Timesheets, Billing and Proposals before the system knows the client, service and period they are trying to complete. Normal users need a client/work-item-first view.

### The system exposes internal state names

BACKLOG, IN_PROGRESS, REVIEW, AWAITING_CLIENT, FILED and DONE are understandable to an operations team, but not enough for a client-facing compliance workflow. “Awaiting client” can mean missing documents, approval, signature or clarification. “Filed” can mean submitted, accepted, ARN received or simply marked by a staff member.

### Completion is disconnected from proof

A status can change without required evidence, a review can finish without a visible evidence checklist, and a bill can be paid without reconciliation. This forces experienced staff to maintain private conventions.

### The first-run checklist teaches the wrong dependency order

It encourages first time entry and first bill even when the firm’s main value is fixed-fee compliance. It also presents “team” as mandatory for a solo firm and blends proposal/engagement with direct job creation.

### Dates are not explained as a system

Users see a period, due date, likely internal deadline, document due date and sometimes a filing date. The implementation does not consistently label the authority deadline versus firm target versus client evidence deadline. Official Indian workflows also distinguish financial year, quarter, assessment year and tax year; the current free-form period field makes those distinctions easy to lose.

## 5. Prioritized redesign

### P0 — Make the system trustworthy

1. **Enforce authorization everywhere.** Add permission checks to every Practice read/mutation. Client users may access only their client, and client actions must be explicitly scoped.
2. **Fix cross-client document access.** Every request/file/version/delete/restore/audit operation must verify tenant, client, user role and client membership.
3. **Create one typed work-item model.** Include client, GSTIN/PAN/TAN or other registration, service/form, period, authority due date, firm target, evidence due date, preparer, reviewer, client approver, filing proof and billing policy.
4. **Use hard state guards.** No final sign-off without review; no FILED without filing result/proof or an explicitly approved exception; no DONE until the filing package and follow-up are complete.
5. **Correct statutory period rules.** Implement Indian FY quarters for TDS, explicit AY/FY/Tax Year, GST frequency/applicability and extension-aware deadlines.
6. **Make recurring work idempotent at the database boundary.** Add unique constraints/keys and transaction-safe upsert behavior.
7. **Make billing reversible and approval-aware.** Only approved time enters default billing; drafts do not permanently remove WIP; recurring fees are charged once per period; invoice conversion is idempotent.

### P1 — Simplify the information architecture

Replace the current daily sidebar with:

1. **Work** — all client work items, queue views and next actions.
2. **Clients** — client 360 and active services.
3. **Calendar** — authority deadlines, internal targets and evidence deadlines.
4. **Documents & requests** — evidence collection, not a detached vault.
5. **Billing** — WIP, bills, invoices, collections.

Put Proposals, Team, Capacity, Services, Templates, Roles and Practice Settings under a collapsed **Firm setup** area. Keep Reports under a separate **Reports** area.

Do not make Review and Tasks separate conceptual products. They should be queue filters within Work.

### P1 — Use one canonical daily flow

The normal user’s primary action should be:

> **Start work for a client and period**

That action should:

1. identify or create the client;
2. show applicable services/forms based on registrations and frequency;
3. create exactly one work item per selected service/period;
4. apply recommended roles and dates;
5. create the evidence checklist and client request;
6. show the preparer’s next action.

Proposal/engagement should be an optional commercial prerequisite, not a competing route. Existing clients should be able to start work without creating a new proposal.

### P1 — Rename statuses in user language

Recommended display statuses:

1. Ready to start
2. Waiting for client information
3. Ready to prepare
4. Being prepared
5. Waiting for review
6. Changes requested
7. Waiting for client approval/signature
8. Ready to file
9. Filed — proof pending
10. Filed — proof recorded
11. Completed
12. Ready to bill
13. Invoiced
14. Paid

Keep technical enums in the audit/API, but show plain-language labels and an explanation under each status.

### P1 — Make every work item self-explanatory

The work-item detail page should show, in one view:

- client and relevant registration;
- service/form and typed period;
- authority due date, firm target and client evidence due date;
- current status and “why”;
- next action and responsible person;
- evidence checklist with request/response status;
- preparer/reviewer/client approver;
- review history;
- filing method, filed date, ARN/acknowledgement and receipt;
- related notice/correction attempt;
- time, WIP, bill and invoice.

### P1 — Onboard with recommended setup

The first-run wizard should ask:

1. Are you a firm managing clients, a business managing your own compliance, or both?
2. What registrations and identifiers does the client have?
3. Which services are applicable and at what frequency?
4. Who prepares, reviews and signs off?
5. What is the preferred internal buffer before the authority deadline?
6. Does the client use the portal for requests, approvals and signatures?
7. What is the billing policy?

Use a recommended setup by default. Put custom stages/rules/templates behind advanced settings.

### P2 — Connect reporting to operational truth

- “At risk” should include missing evidence, review blockers, overdue authority date, notice response date and failed notification.
- Capacity should explain required hours by deadline and compare estimated, logged and remaining time.
- Billed reports should exclude drafts and separate finalized, invoiced, collected and outstanding.
- Client 360 should show work, documents, notices, communications, bills and filing proof together.

## 6. Acceptance criteria for a redesign

### A. Setup and recurring work

- A new client wizard captures applicable GST/TDS/Income Tax facts before creating obligations.
- A monthly GST client creates exactly one GSTR-1 and one GSTR-3B work item for a period when applicable; adding the same service again or retrying the request does not duplicate work.
- A quarterly TDS client receives FY-based periods and the official Q1–Q4 due dates.
- Existing legacy tasks are either migrated to work items or clearly labeled as historical; no duplicate current-period obligations are silently created.

### B. Work-item comprehension

- A normal user can open one work item and see the period, authority due date, internal target, evidence due date, owners, next action and current blocker without visiting another module.
- The UI explains the difference between “accepted document,” “filed,” “ARN/acknowledgement,” and “filing proof.”
- The user can answer “What should I do next?” in 30 seconds in usability testing.

### C. Review and separation of duties

- In enforced mode, the preparer cannot approve or final-sign their own work.
- Return-for-rework requires an authorized reviewer and a reason.
- Approval and final sign-off are separate actions with separate confirmation text.
- Final sign-off is blocked until required evidence/checklist items are complete, unless an authorized exception is recorded.

### D. Filing and recovery

- FILED requires filed date, actor, method and ARN/acknowledgement or an uploaded filing receipt; missing proof yields “Filed — proof pending,” not completed.
- Corrections/revisions create a linked filing attempt without destroying the original history.
- Reopening requires a reason and retains the original audit trail.

### E. Documents and access

- A client user can see and mutate only their own client’s allowed requests/files.
- A direct request/file ID cannot bypass client authorization.
- Every request is linked to a work item/service/period and has requested, uploaded, rejected, accepted and superseded states.
- File version, acceptance, deletion and restoration events appear in the work-item timeline.

### F. Timesheets and billing

- Time entries must reference the same client as their job/service.
- Default billing excludes unapproved time, with a deliberate authorized override.
- Creating a bill draft does not hide WIP permanently; canceling/reopening restores it.
- A recurring fee can be billed only once per client/service/period unless an authorized adjustment exists.
- GST invoice conversion is idempotent and retains SAC/HSN, GST rate, place of supply and other tax configuration from the billing policy.
- Payment requires date, method and reference, and supports partial payment/reversal.

### G. Notifications and reporting

- Each reminder has a durable event key and cannot duplicate on repeated runs.
- Delivery status is visible for in-app/email/WhatsApp channels; click-to-send is labeled as “not yet sent” until confirmed.
- Reports exclude draft bills from billed/collected totals and explain every KPI’s inclusion rules.

## 7. External patterns and sources

These sources are used as comparison evidence, not as proof that the repository should copy a particular vendor’s design.

### Official India compliance sources

- GST Welcome Kit: return timing and filing context.  
  <https://tutorial.gst.gov.in/downloads/news/welcome_kit_for_new_taxpyers.pdf#page=20>
- GST GSTR-9 FAQ: prerequisites, due date, ARN and no revision after filing.  
  <https://tutorial.gst.gov.in/userguide/returns/FAQs_gstr9.htm>
- TRACES TDS FAQ: FY quarter mapping, deposit deadlines and late-fee context.  
  <https://traces61contents.tdscpc.gov.in/en/faq-general-tds.html>
- Income Tax Department e-filing/returns help: AY, Tax Year and audit/return deadline distinctions.  
  <https://www.incometax.gov.in/iec/foportal/help/all-topics/e-filing-services/income-tax-returns>
- GST GSTR-3B user guide.  
  <https://tutorial.gst.gov.in/userguide/returns/Create_and_Submit_GSTR3B.htm>

### Official practice-management/help-center patterns

- Zoho Practice services: assign services to clients, define frequency/effective dates/amounts and use service templates to create recurring tasks.  
  <https://www.zoho.com/practice/help/settings/services.html>
- Zoho Practice self-service portal: client requests/documents, status changes, signatures and configurable request fields.  
  <https://www.zoho.com/practice/help/self-service-portal.html>
- Zoho Practice home/getting started: onboarding checklist pattern.  
  <https://www.zoho.com/practice/help/home/>
- Karbon monthly accounting template: automators, client tasks, start/due dates and ownership.  
  <https://karbonhq.com/templates/monthly-accounting/>
- Karbon VAT managed workflow: explicit Prep, Review, Waiting for client, File, Wait for confirmation and Completed stages with bookkeeper/reviewer roles.  
  <https://karbonhq.com/templates/vat-return-managed-south-africa/>
- TaxDome client requests: request creation, client submission, team notification, permissions and automation.  
  <https://help.taxdome.com/article/1597-client-requests-overview>
- TaxDome documents: central, access-controlled documents with approval/e-signature/job/invoice relationships.  
  <https://help.taxdome.com/article/818-how-docs-work>
- TaxDome chats/notifications: client upload/reply/completion notifications and job-status context.  
  <https://help.taxdome.com/article/1487-chats-overview>

## 8. Repository evidence index

Primary files reviewed:

- `apps/web/src/components/sidebar.tsx`
- `apps/web/src/app/practice/page.tsx`
- `apps/web/src/app/practice/jobs/page.tsx`
- `apps/web/src/app/practice/documents/page.tsx`
- `apps/web/src/app/practice/proposals/page.tsx`
- `apps/web/src/app/practice/proposals/new/page.tsx`
- `apps/web/src/app/practice/billing/page.tsx`
- `apps/web/src/app/practice/reviews/page.tsx`
- `apps/web/src/app/practice/tasks/page.tsx`
- `apps/web/src/app/practice/timesheets/page.tsx`
- `apps/web/src/app/practice/notices/page.tsx`
- `apps/web/src/app/practice/settings/*`
- `apps/web/src/lib/api-client.ts`
- `apps/api/src/modules/practice/practice.controller.ts`
- `apps/api/src/modules/practice/practice.module.ts`
- `apps/api/src/modules/practice/practice.service.ts`
- `apps/api/src/modules/practice/practice-v2.service.ts`
- `apps/api/src/modules/practice/practice-workflow.service.ts`
- `apps/api/src/modules/practice/practice-onboarding.service.ts`
- `apps/api/src/modules/practice/practice-review.service.ts`
- `apps/api/src/modules/practice/practice-billing.service.ts`
- `apps/api/src/modules/practice/practice-operations.service.ts`
- `apps/api/src/modules/practice/document-vault.service.ts`
- `apps/api/src/common/http/request-context.ts`
- `apps/api/src/common/interceptors/tenant-context.interceptor.ts`
- `apps/api/src/common/guards/roles.guard.ts`
- `apps/api/src/infrastructure/persistence/entities/practice-job.orm-entity.ts`
- `apps/api/src/infrastructure/persistence/entities/client-document-request.orm-entity.ts`
- `apps/api/src/infrastructure/persistence/entities/practice-time-entry.orm-entity.ts`
- `apps/api/src/infrastructure/persistence/entities/practice-bill.orm-entity.ts`
- `apps/api/src/infrastructure/persistence/migrations/1731600000000-TenantRlsCollectionsAndRemainingTables.ts`
- `apps/api/src/infrastructure/persistence/migrations/1731700000000-DocumentVaultAndStorage.ts`
- `apps/api/src/infrastructure/persistence/migrations/1731800000000-PracticeJobsWorkflowAndClient360.ts`
- `apps/api/src/infrastructure/persistence/migrations/1731900000000-PracticePlatformV2Core.ts`
- `apps/api/src/infrastructure/persistence/migrations/1732000000000-PracticePlatformV2Phase2.ts`
- `apps/api/src/infrastructure/persistence/migrations/1732100000000-TeamAndReviewEngine.ts`

## Final assessment

The feature should not be simplified by deleting capabilities first. It should be simplified by making one lifecycle authoritative, attaching every artifact to the same client/service/period work item, and making permissions and completion evidence enforce that lifecycle. The first release of the redesign should prioritize trust—authorization, statutory dates, filing proof and billing integrity—before adding more dashboards or workflow customization.
