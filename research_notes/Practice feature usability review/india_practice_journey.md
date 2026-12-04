# India CA practice usability review

## End-to-end journey and domain reality

### Takeaway

The product already contains most of the engine for a CA firm: clients, service definitions, recurring jobs, document requests, work stages, review/sign-off, filing acknowledgement, timesheets, WIP, bills and GST invoices. The usability problem is that these are presented as separate sidebar destinations while the normal user thinks in terms of one client, one compliance period and one outcome: “collect the right evidence, prepare it, get it checked, file it, prove it, and bill it.”

### Cited Findings

- GST work is not one generic monthly task. The official GST welcome kit distinguishes return types, taxpayer categories and frequencies; examples include monthly GSTR-1 due on the 11th of the next month, GSTR-3B due on the 20th for normal taxpayers, quarterly options for eligible taxpayers, and annual GSTR-9/9C obligations. The product must therefore store applicability, filing frequency, tax period, due-date rule and any extension—not merely a title and a date. [GST Welcome Kit](https://tutorial.gst.gov.in/downloads/news/welcome_kit_for_new_taxpyers.pdf#page=20)
- GST filing is still required for a nil period, according to the same official guide. A “no documents received” or “no transactions” period must not silently disappear; it needs an explicit NIL/zero-activity decision and an audit note. [GST Welcome Kit](https://tutorial.gst.gov.in/downloads/news/welcome_kit_for_new_taxpyers.pdf#page=20)
- TDS work has at least two linked obligations: deposit/payment and quarterly statement. TRACES lists quarterly statement dates of 31 July, 31 October, 31 January and 31 May, and separate challan-deposit rules, including 7th of the following month for most non-government deductions and 30 April for March TDS. The product should not model “TDS” as one undifferentiated task. [TRACES due-date FAQ](https://traces61contents.tdscpc.gov.in/en/faq-general-tds.html)
- The official TDS guidance says a correction statement is required after paying a default amount to remove the default. A correction/revised filing should therefore be a new linked job or filing attempt, not an edit that erases the original history. [TRACES default FAQ](https://traces61contents.tdscpc.gov.in/en/faq-dedu-default-general.html)
- Income-tax work is especially ambiguity-prone in the 2026 transition: the Income Tax Department distinguishes AY 2026-27 returns under the old Act from Tax Year 2026-27 returns under the new Act, says they are independent obligations where both apply, and says the tax-audit report is due before the relevant ITR due date. The UI must use explicit “Financial year / Assessment year / Tax year” fields rather than a generic “period.” [Income Tax Returns guidance](https://www.incometax.gov.in/iec/foportal/help/all-topics/e-filing-services/income-tax-returns)
- The official Form 138 guide requires a valid TAN, a current RPU/FVU file, and (where applicable) registered DSC before upload. These are filing prerequisites/evidence, not optional checklist decoration. [Form 138 user manual](https://www.incometax.gov.in/iec/foportal/newformpage/forms/form138-um)
- Established practice products converge on the same operational pattern: service assignment creates recurring filing tasks; tasks have an owner, due date, status, priority and subtasks; client requests carry messages/documents; dashboards expose overdue, in-progress, unbilled and client-request work. These are product conventions rather than Indian legal requirements. [Zoho Practice filings](https://www.zoho.com/practice/help/filings/), [Zoho Practice services](https://www.zoho.com/practice/help/settings/services.html), [Zoho Practice home](https://www.zoho.com/practice/help/home/), [Zoho self-service portal](https://www.zoho.com/practice/help/self-service-portal.html)
- Practice workflow examples separate preparation, review, filing proof and notices. One Indian CA product describes storing the acknowledgement number and filed copy on the job, recording late-filing reasons, attaching notice replies and retaining queries with their answers. This is a strong product convention for auditability, not itself a legal rule. [GullySystem CA practice workflow](https://www.gullysystem.com/product/ca-practice-management-software)
- Karbon’s monthly-accounting template uses a defined start date, due date, assignee, client tasks, preparation, reconciliation, review and follow-up. The useful convention is to schedule work backwards from the statutory deadline and expose client dependencies as first-class work. [Karbon monthly accounting template](https://karbonhq.com/templates/monthly-accounting/)

### Inferences

- The primary object for the user journey should be a **Client Work Item**: client/entity + service/form + period + statutory due date + internal target date + owner + reviewer + required evidence + filing outcome + billing policy. The current separate objects can remain in the backend, but the UI should present this joined view.
- A monthly GST journey should read: choose client and tax period → confirm applicability/frequency → request sales/purchase/bank/ITC evidence → track missing items and client questions → prepare return → internal review → partner/client approval where configured → file externally → enter ARN/acknowledgement and attach filed copy/challan/payment proof → send completion message → bill according to engagement terms.
- A quarterly TDS journey should split “deposit challan” from “quarterly statement,” with a relationship between them. A correction should branch from the original filing and retain both the original and corrected acknowledgement/evidence.
- An annual ITR/audit journey should begin with the correct assessment/tax year and entity type, then collect books, audit schedules, Form 16/26AS/AIS or other applicable evidence, prepare, review, obtain taxpayer approval/verification, file, capture acknowledgement and e-verification/DSC proof, then close and bill.
- Roles are clearest when expressed as handoffs: **Client** supplies evidence, answers questions, approves/signs and receives outputs; **Preparer** checks completeness, prepares schedules/return and records exceptions; **Reviewer/Manager** challenges and clears the work; **Partner/Authorised signatory** gives final sign-off where the firm requires it; **Admin/Practice manager** configures services, calendars, access, reminders and billing. One person may hold multiple roles in a small firm, but the UI should still show which hat is being worn for each action.
- Every due date needs at least four visible dates: authority due date, firm target date, client-evidence due date and actual filed date. Extensions must show source/reason and the original due date rather than overwriting it.

### Gaps

- Official guidance changes and portal-specific rules can supersede examples above. Due dates should be maintained as versioned rules with an “official source / last checked / extension applied” record, not hard-coded copy.
- The sources establish workflow patterns, not a universal CA-firm operating procedure. Firms need configurable service templates, but the default template should be understandable without configuration.

## Current flow loopholes and usability risks

### Takeaway

The local code shows a functional but fragmented design. The largest risks are hidden dependencies, ambiguous status semantics, weak evidence linkage, and billing that is not safely tied to a period or completed service. These are more serious for normal users than the number of screens in the sidebar.

### Cited Findings

- The sidebar exposes many independent destinations—Practice Hub, Clients, Jobs Pipeline, Calendar, Notices, Documents, Timesheets, Billing & WIP, Proposals, Team, Capacity and Practice Settings—while Business Mode replaces them with a shorter compliance navigation. This mode switch changes the mental model and should be explained before the user loses context. [Local sidebar](../../apps/web/src/components/sidebar.tsx:211)
- The hub does now contain a six-step Getting Started checklist and Firm/Business explainer, which is a positive correction to the earlier audit. However, the checklist links “Send a proposal / create a job” only to proposals, while the header separately offers Create Job; the first-job path is still ambiguous for an existing client who does not need a proposal. [Local hub](../../apps/web/src/app/practice/page.tsx:83)
- Jobs carry client, service, period, due date, assignee, preparer, reviewer, partner, stages, checklist, filing acknowledgement and review status. This is a good foundation, but the data model allows these to be blank or out of sync, so “assigned” does not necessarily mean “preparer/reviewer/partner known.” [Local job entity](../../apps/api/src/infrastructure/persistence/entities/practice-job.orm-entity.ts:34)
- Document requests carry client, title, document type, period, due date and upload/review status, but no job/service identifier. A bank statement for March can therefore be accepted into the client record without proving whether it satisfied GSTR-3B, bookkeeping or an ITR work item. This is a traceability hole. [Local document entity](../../apps/api/src/infrastructure/persistence/entities/client-document-request.orm-entity.ts:18)
- The local document request UI says “Client Portal,” but the web routes inspected are firm-side Practice routes; client-facing access is handled through role checks in API services rather than a clearly visible client work inbox. A normal client should see only “What you need from me,” “What you are preparing,” “What I need to approve,” and “Completed filings,” not internal modules. [Local document UI](../../apps/web/src/app/practice/documents/page.tsx:216), [local role handling](../../apps/api/src/modules/practice/practice-v2.service.ts:1176)
- Review correctly enforces separation of duties in ENFORCED mode: a preparer cannot approve or sign off their own work, and return-for-rework requires notes. That is a sound control. But the review inbox presents “Approve & Sign Off” as one button, which hides the distinction between manager review and partner/final sign-off and may cause a user to apply finality too early. [Local review service](../../apps/api/src/modules/practice/practice-review.service.ts:166), [local review UI](../../apps/web/src/app/practice/reviews/review-inbox-view.tsx:58)
- Moving a job to FILED/DONE can store a filing acknowledgement number, but the job entity has no filed-copy, challan/payment proof, filing timestamp, filing method, late reason or portal response evidence fields. A text ARN alone is insufficient for future notices and internal audit. [Local workflow service](../../apps/api/src/modules/practice/practice-workflow.service.ts:388), [local job entity](../../apps/api/src/infrastructure/persistence/entities/practice-job.orm-entity.ts:85)
- Recurring jobs are spawned when a recurring job reaches FILED or DONE, and they copy basic assignment, stages, checklist, priority and recurrence data. The spawn path does not visibly copy preparer, reviewer or partner ownership, nor does it create the associated document-request plan in the same operation. This can create an apparently ready job with no accountable reviewer or evidence plan. [Local recurring workflow](../../apps/api/src/modules/practice/practice-workflow.service.ts:439), [local recurring job creation](../../apps/api/src/modules/practice/practice-v2.service.ts:1033)
- WIP is calculated from unbilled time plus active client-service fee schedules. The billing service lists all clients, including zero-value clients, and `createBillFromWip` includes all active fee schedules by default. Without a per-period billing ledger or “already billed for this service period” guard, a retainer/fixed fee can be charged again when the user revisits billing. This is a high-severity commercial risk. [Local WIP calculation](../../apps/api/src/modules/practice/practice-billing.service.ts:127), [local bill generation](../../apps/api/src/modules/practice/practice-billing.service.ts:188)
- Time entries can be logged against a client without a job, and their default hourly rate is ₹1,500 when no rate is supplied. That is convenient for a demo but risky in real use: the entry may never map to a statutory deliverable and the rate may be mistaken for an agreed client rate. [Local time-entry service](../../apps/api/src/modules/practice/practice-billing.service.ts:23)
- Timesheet approval is separate from job review. The billing path selects billable unbilled time without requiring `approvalStatus = APPROVED`, so unapproved time may be billed. The UI should either require approved time or make an explicit “bill unapproved time” exception with authority and reason. [Local billing selection](../../apps/api/src/modules/practice/practice-billing.service.ts:209), [local time-entry entity](../../apps/api/src/infrastructure/persistence/entities/practice-time-entry.orm-entity.ts:47)
- Practice billing converts only positive bill lines to a GST invoice, uses a fixed 18% GST rate and a fixed accounting/auditing SAC code, and marks payment manually by changing the bill/invoice status. These are product defaults, not universal legal truth; tax rate, SAC, place of supply, registration status, reverse charge and invoice/payment reconciliation need to come from the firm’s configured tax logic and accounting records. [Local invoice conversion](../../apps/api/src/modules/practice/practice-billing.service.ts:322)
- Local status vocabularies overlap: task statuses include NOT_STARTED, IN_PROGRESS, PENDING_REVIEW, FILED and OVERDUE; job stages include BACKLOG, IN_PROGRESS, REVIEW, AWAITING_CLIENT, FILED and DONE; review statuses include NONE, IN_REVIEW, CHANGES_REQUESTED, APPROVED and SIGNED_OFF; document statuses include REQUESTED, UPLOADED, ACCEPTED and REJECTED. Users can reasonably ask whether “Approved,” “Signed off,” “Filed” and “Done” mean the same thing. [Local shared types](../../packages/shared-types/src/practice.ts:34), [local job entity](../../apps/api/src/infrastructure/persistence/entities/practice-job.orm-entity.ts:72)

### Inferences

- The UI should stop making users choose between “Tasks” and “Jobs” for the same compliance work. Use one **Work** record with an optional checklist; expose task details inside it.
- A job cannot be considered ready for review until required documents are accepted or an explicit exception says “not applicable / client did not provide / estimated from other evidence.”
- A job cannot be considered filed until the product captures filed date, acknowledgement/ARN, filing copy or portal receipt, and—where applicable—payment/challan proof. The legal obligation is external filing; the product obligation is to preserve evidence and make exceptions visible.
- Billing must be period-aware. Each service fee line should identify service period, billing basis, source engagement/contract, and whether it has already been billed or written off. Never infer “not billed” only from an active service row.
- The command centre should prioritize “Needs action” queues: client evidence overdue, preparer work due soon, review awaiting me, filing proof missing, bills ready, and invoices overdue. KPI totals and financial metrics can remain below.

### Gaps

- Static code inspection cannot prove whether a separate client portal exists outside the inspected web routes, whether notifications are actually delivered through email/WhatsApp, or whether database constraints prevent duplicate service billing. These need runtime/integration tests.
- Statutory applicability depends on client facts (registration type, turnover, filing frequency, deductor status, entity type, audit requirement, extensions). The product must ask or import those facts; it should not guess from a generic category.

## Proposed normal-user journey, labels and progressive disclosure

### Takeaway

The simplest mental model is **Set up once → Run each period → Review and file → Close and bill**. The sidebar should support that sequence, while advanced configuration remains available but does not block a small firm from completing its first client’s work.

### Cited Findings

- Zoho’s Getting Started tab and dashboard demonstrate that onboarding checklists, task breakdown, client requests and unbilled work belong together at the first landing point. [Zoho Practice home](https://www.zoho.com/practice/help/home/)
- Zoho’s service model ties a client’s selected service to a default task template and automatically creates filing tasks. This supports a default “service → recurring work” setup rather than requiring a user to manually create every month’s job. [Zoho Practice services](https://www.zoho.com/practice/help/settings/services.html)
- Client portals commonly keep requests, messages, document upload and signature in one request thread. This supports a plain-language client inbox rather than exposing the firm’s internal terminology. [Zoho self-service portal](https://www.zoho.com/practice/help/self-service-portal.html), [COUNT practice manager](https://www.getcount.com/us/platform)
- Indian practice workflow examples treat queries, documents, acknowledgement and notices as part of the job record. The product should preserve that context across recurring periods. [GullySystem workflow](https://www.gullysystem.com/product/ca-practice-management-software), [LEDGEIN workflow](https://ledgein.com/solutions/chartered-accountants)

### Inferences

#### Phase 1: First setup

Use a guided checklist with only six decisions:

1. **Choose workspace purpose** — “Manage a CA firm with many clients” or “Manage compliance for one business.” Explain the effect before switching.
2. **Add a client/entity** — legal name, PAN, GSTIN, TAN where applicable, entity type, state, tax registrations, contacts and client portal contact.
3. **Choose services** — plain cards: “Monthly GST returns,” “Quarterly TDS statements,” “Annual ITR,” “Tax audit,” “Bookkeeping.” Each card explains frequency, expected evidence, default due-date rule, fee/billing basis and roles.
4. **Assign the team** — choose preparer, reviewer and final signatory defaults. Show a warning if the same person is assigned to incompatible maker-checker roles under enforced review.
5. **Set internal dates** — automatically calculate evidence due date, preparation target and review target backwards from authority due date. Allow firm-specific buffers.
6. **Run one sample/real work item** — the product should guide the user through request → prepare → review → file → proof → bill, then reuse that template.

Do not require proposal/engagement for an existing client who only needs compliance tracking. Proposal and engagement are commercial setup; they should be recommended, not a hard prerequisite for a manually created statutory job.

#### Phase 2: Recurring period workspace

The default home should be a period queue, not a generic dashboard:

| Queue | Plain-language question | Primary action |
|---|---|---|
| Client needs to send | What are we still waiting for? | Send request / remind |
| Ready for preparation | Can I start this return? | Open work |
| In preparation | Who is doing what? | Continue / reassign |
| Waiting for review | What needs my check? | Review |
| Waiting for client approval | What must the client confirm/sign? | Send / remind |
| Ready to file | Is the work approved and evidence complete? | File externally |
| Filing proof missing | What was filed, when and with which ARN? | Add proof |
| Ready to bill | What completed work can be invoiced? | Review bill |

Every work item should show client, form/service, period, authority due date, firm target date, current owner, next handoff, missing evidence count, review state, filing proof state and billing state in one compact header.

#### Phase 3: GST monthly/quarterly example

Default steps: **Confirm period and filing frequency → Request sales/purchase/ITC/bank evidence → Record client questions → Prepare return → Reconcile and document exceptions → Internal review → Client confirmation if required → File on GST portal → Record ARN, filed copy and payment/challan evidence → Notify client → Bill according to engagement.**

The product should support NIL return as an explicit choice and should distinguish “client says no activity” from “no response.”

#### Phase 4: TDS example

Split the work into **monthly deduction/payment**, **quarterly statement**, and **correction**, each with its own period, due date, evidence and acknowledgement. Show TAN and challan dependencies before the quarterly statement can be marked ready for filing.

#### Phase 5: ITR/audit example

Start with **entity + AY/TY + return type + audit applicability**. Collect evidence, prepare schedules/return, internal review, taxpayer approval/verification, file, capture acknowledgement/e-verification/DSC result, attach final return/report and close. Never label the period only “FY 2025-26” where the legal portal requires AY/TY distinction.

#### Plain-language status model

Use one primary work status, with separate evidence, review, filing and billing badges:

| Current technical idea | Recommended user label | Meaning |
|---|---|---|
| BACKLOG / NOT_STARTED | Not started | Work exists but nobody has begun |
| IN_PROGRESS | Being prepared | Preparer is working |
| REQUESTED / AWAITING_CLIENT | Waiting for client | Specific documents/answers/approval are pending |
| PENDING_REVIEW / IN_REVIEW | Waiting for review | Preparer submitted; reviewer owns next action |
| CHANGES_REQUESTED | Changes needed | Reviewer returned it; reason and owner are visible |
| APPROVED | Review passed | Internal reviewer cleared this stage |
| SIGNED_OFF | Final approval recorded | Authorised final signatory approved; not necessarily filed |
| FILED | Filed | External portal filing completed; ARN/receipt and filed date required |
| DONE | Closed | Filing proof, client delivery and required billing/archival checks complete |
| OVERDUE | Overdue | Calculated warning badge, not a replacement for the underlying work status |

Evidence badge: **Not requested / Waiting for client / Partly received / Under review / Accepted / Exception recorded**.

Filing badge: **Not filed / Ready to file / Filed—proof missing / Filed—proof saved / Correction in progress / Closed**.

Billing badge: **Not billable yet / Ready to bill / Bill draft / Invoiced / Partly paid / Paid / Written off**.

Avoid displaying raw enum values such as `AWAITING_CLIENT`, `SIGNED_OFF`, `IN_REVIEW` or `WIP` to normal users. Keep the raw values in audit/export views.

#### Inline explanation vs advanced settings

Explain inline: why a document is required; who owns the next action; the four dates; what “ready to file” requires; what “filed” evidence is missing; why an action is disabled; whether a client message is internal or visible; what a fee line covers; and whether a deadline is statutory, firm target or client target.

Hide behind advanced settings: custom workflow stages; role permission matrices; reminder automation rules; alternate SAC/GST rules; engagement templates; custom fields; capacity formulas; service cloning; write-off policy; billing approval policy; portal branding. Offer “Use recommended setup” first.

#### Roles and handoff controls

Show a role chip beside every action: **Client**, **Preparer**, **Reviewer**, **Partner**, **Admin**. The action button should say what happens next, e.g. “Submit to reviewer,” “Return with changes,” “Approve review,” “Request client confirmation,” “Mark filed and save proof,” “Prepare bill.” For client-visible messages, require a recipient, visibility label and due date; for internal notes, make the internal-only state unmistakable.

### Gaps

- Exact legal forms and due dates must be rule-managed and checked against current official notifications. This review is a workflow-design recommendation, not legal or tax advice.
- Whether client sign-off is legally required varies by filing, engagement terms and firm controls. Treat it as configurable and distinguish internal approval, client confirmation, authorised verification and external filing.

## Prioritized product recommendations

### Takeaway

The highest-return work is to make one compliance work item self-explanatory and safe. Do that before adding more dashboards or settings.

### Cited Findings

- Product conventions consistently connect client requests, documents, task ownership, deadlines, review and billing in one operating view. [COUNT](https://www.getcount.com/us/platform), [Zoho Practice](https://www.zoho.com/practice/help/home/), [LEDGEIN](https://ledgein.com/solutions/chartered-accountants)
- The local code already has the necessary primitives—checklist, client requests, review audit history, recurring job spawn, acknowledgement number, time entries and bills—so a joined workflow presentation is more feasible than a new domain module. [Local practice module](../../apps/api/src/modules/practice/practice.module.ts:80)

### Inferences

**P0 — trust and comprehension**

1. Introduce a **Work Item detail page** as the canonical place for period, dates, owner, evidence, questions, checklist, review, filing proof, client communication and billing.
2. Replace the first sidebar experience with **Work**, **Clients**, **Calendar**, **Documents**, **Billing**, and a collapsed **Firm setup** group. Keep Proposals, Capacity and advanced settings out of the daily path.
3. Add hard guards: no duplicate fee billing for the same client/service/period; no billing of unapproved time by default; no FILED/DONE without filing proof or an explicit authorised exception; no review submission while required evidence is unresolved unless an exception is recorded.
4. Link each document request to client, work item, service/form and period. Preserve accepted/rejected versions and reviewer identity.
5. Separate “Approve review” from “Final sign-off,” and show who is allowed to do each. Keep the maker-checker control already present.

**P1 — recurring usability**

6. Create service templates with default evidence requests, roles, internal buffers, reminders, review gates and billing basis. Assigning a service should create the next work item and its evidence plan together.
7. Make the calendar show authority due date, firm target, client evidence due date and extension/source.
8. Add a client-facing “My requests” inbox with one thread per work item, simple language, upload/answer/sign actions and delivery history.
9. Add a “Needs action” command centre with the eight queues above; make zero states actionable (“No work ready to bill. Log approved time or review completed service fees”).
10. Make the client 360 view the join point for work, documents, notices, communication, filing history, bills and outstanding balance.

**P2 — controls and clarity**

11. Add evidence types for filed copy, ARN/acknowledgement, challan/payment receipt, e-verification/DSC result, client approval and late-filing reason.
12. Version statutory rules and record source/last checked/extension reason.
13. Replace raw jargon with tooltips and plain labels; retain technical form names in a secondary line.
14. Add a billing preview that groups lines by service period and shows “already billed / included now / excluded / write-off / retainer applied.”
15. Test five journeys with normal users: existing client monthly GST, new client onboarding, quarterly TDS, annual ITR/audit and partner review of an overdue filing.

### Gaps

- This is a read-only code and web research review; no usability sessions were conducted with actual Indian CA staff or small-business clients. Validate labels and default evidence lists with 3–5 firms before implementation.
- No source can establish the firm’s commercial policy. Retainer drawdown, fixed-fee billing, write-offs, client sign-off and invoice timing should be policy-configurable, with safe defaults.

