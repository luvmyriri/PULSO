# PULSO reporting process: resident to government

**Status:** explanation of the observed implementation at commit `cbe1a467`, Android 2.4.22 / build 23, reviewed 13 November 2026. This document does not introduce new product behavior. Permission-dependent capabilities are distinguished from enabled production integrations. The broader lifecycle/API proposal is not treated as proof of implementation.

## 1. Complete reporting overview

```mermaid
flowchart TB
  subgraph RES[Resident - website or Android app]
    A["Open Report an issue<br/>Signed-in resident or guest"] --> B["Capture/upload photo<br/>Collect available GPS and its uncertainty"]
    B --> C["Add/edit categories, description and contact<br/>Optional location correction; no validation checkboxes"]
    C --> D["Submit report"]
    TRACK["Track own ticket and public-safe timeline<br/>Account access or ticket plus private tracking code"]
    ANSWER["Provide requested clarification"]
  end
  subgraph SYS[PULSO backend]
    D --> E["Validate input, image, city boundary and request limits<br/>Reconcile repeated submissions; run advisory screening"]
    E --> F{"Submission accepted?"}
    F -->|"No"| FIX["Explain the error; preserve draft<br/>Correct details, replace file or retry/recover"]
    FIX --> C
    F -->|"Yes"| T["Commit ONE ticket with multiple categories<br/>Save evidence, provenance, observations and initial history"]
    T --> ROUTE{"Eligible validator available<br/>within recorded jurisdiction and capacity?"}
    T --> TRACK
    ROUTE -->|"Yes; routing enabled"| AUTO["Assign review owner automatically<br/>Lowest open review load; then longest since assignment"]
    ROUTE -->|"No / routing paused / area unknown"| QUEUE["Keep ticket in routing queue<br/>Automatic retry or authorized manual take/reassignment"]
    QUEUE -->|"Retry when conditions change"| ROUTE
    QUEUE -->|"Authorized manual assignment"| REVIEW
  end
  subgraph GOV[Government intake and engineering]
    AUTO --> REVIEW["Review evidence, location, responsibility and priority<br/>Inspect related-report candidates; retain individual tickets"]
    ANSWER --> REVIEW
    REVIEW --> DECISION{"Authorized decision"}
    DECISION -->|"Need details"| INFO["Request information<br/>Status: needs_information"]
    INFO --> ANSWER
    DECISION -->|"Reject with reason"| REJECT["Rejected record retained<br/>Reason and audit history available as permitted"]
    DECISION -->|"Verify and review public content"| VERIFY["Engineering verification<br/>Status: pending_approval"]
    VERIFY --> APPROVE["Authorized approval for field work<br/>Status: approved_internal"]
    REVIEW -. "When authorized/configured" .-> REF["External referral and follow-up<br/>No automatic external dispatch or resolution"]
    REF --> REVIEW
  end
  subgraph WORK[Government delivery and independent verification]
    APPROVE --> PATH{"Delivery path"}
    PATH -->|"Operational repair"| WO["Create work order and assign eligible field employee<br/>Report: dispatched; work: assigned"]
    WO --> FIELD["Perform work; record progress and blockers<br/>Report: in_progress"]
    FIELD --> PROOF["Submit completion photo and findings<br/>Work: completed_pending_review"]
    PROOF --> CHECK{"Independent inspection passes?"}
    CHECK -->|"No: rework_required"| FIELD
    CHECK -->|"Yes"| READY{"All linked work and required<br/>project/referral obligations cleared?"}
    READY -->|"No"| FOLLOW["Continue the remaining work or follow-up"]
    FOLLOW --> READY
    PATH -->|"Engineering project needed"| PROJECT["Coordinate assessment, planning and delivery<br/>Track dependencies; review completion independently"]
    PROJECT --> PCLOSE["Explicitly verify that the completed project<br/>addressed this report; check remaining obligations"]
    PCLOSE --> READY
    READY -->|"Yes; supported resolution evidence"| DONE["Report: resolved<br/>Record source, verifier and resolution time"]
  end
  DONE --> TRACK
  REJECT --> TRACK
  INFO --> TRACK
  TRACK -. "Eligible signed-in owner; optional" .-> FEEDBACK["Confirm resolution / provide rating and note"]
  DONE --> RECORD["Retain civic record, evidence references and activity history<br/>Update linked asset maintenance history where applicable"]
  RECORD --> LEARN["Count related tickets and measure observed completion time<br/>Export governed learning data; no live ETA/model promise"]
```

The overview compresses optional branches; the following diagrams spell out the checks and exceptions. Routing assignment means **ownership of validation**, not automatic deployment of a field crew.

## 2. Resident capture, screening and reliable submission

```mermaid
flowchart TB
  START["Start full report or Quick Report"] --> CAPTURE["Take/upload photo; collect available device location<br/>Retain photo source, capture time, fix time and accuracy"]
  CAPTURE --> GPS{"Actual usable location acquired?"}
  GPS -->|"Yes"| POINT["Use device estimate automatically<br/>No human-confirmed flag is invented"]
  GPS -->|"Denied / unavailable"| MANUAL["Retry permission/location or select a point<br/>Never use the default map center as evidence"]
  MANUAL --> POINT
  POINT --> AI["Advisory photo analysis<br/>Suggest category and flag uncertainty when available"]
  AI --> SAFETY{"Invalid file or explicit prohibited content?"}
  SAFETY -->|"Yes"| REPLACE["Explain restriction; correct or replace photo"]
  REPLACE --> CAPTURE
  SAFETY -->|"No"| DETAILS["Review/edit suggested categories and details<br/>Prefill available account contact details"]
  DETAILS --> SEND["Select Submit report once<br/>Contact-use notice remains visible"]
  SEND --> SERVER["Server validates bytes, text, point and city boundary<br/>Recomputes screening; client AI claims are not authority"]
  SERVER --> RESULT{"Outcome"}
  RESULT -->|"Rejected input"| CORRECT["Keep editable draft; explain required correction"]
  CORRECT --> DETAILS
  RESULT -->|"Commit confirmed"| RECEIPT["Durable ticket and private tracking credentials<br/>Clear submitted draft after authoritative receipt"]
  RESULT -->|"Connection lost / response uncertain"| RECOVER["Keep original payload, photo and operation key<br/>Look up receipt or replay the same operation"]
  RECOVER --> RECEIPT
```

- Suspected screen photography, uncertain infrastructure ownership, unclear classification and AI/provider outage go to staff review; they are not proof of fraud or service responsibility.
- A city-boundary check does not establish which office owns a facility. A government-owned place inside Caloocan can still require responsibility review.
- GPS accuracy is a device estimate. A moved manual pin does not inherit the sensor's precision. Background address lookup does not need an extra resident declaration or block an otherwise usable point.
- A ticket is not created merely by capturing a photo or receiving an AI suggestion. The server's committed receipt establishes submission.
- Guests track with the ticket and private tracking code; signed-in residents can access their own reports. Tracking credentials must not become public incident metadata.

## 3. Assignment, review and related concerns

```mermaid
flowchart TB
  RECEIVED["Pending report received"] --> AREA{"Recorded routing area known?"}
  AREA -->|"No"| ROUTING["Coordinator reviews routing area<br/>Ticket remains in needs_routing queue"]
  ROUTING --> AREA
  AREA -->|"Yes"| ENABLED{"Automatic routing enabled?"}
  ENABLED -->|"No"| MANUAL["Authorized manual take / assignment / reassignment"]
  ENABLED -->|"Yes"| POOL["Filter active authorized validators by jurisdiction<br/>Available state, fresh session/heartbeat and remaining capacity"]
  POOL --> AVAILABLE{"Eligible capacity exists?"}
  AVAILABLE -->|"No"| WAIT["Wait with recorded routing reason<br/>Retry later or arrange an authorized manual assignment"]
  WAIT --> POOL
  AVAILABLE -->|"Yes"| PICK["Choose lowest open intake load<br/>Then oldest automatic-assignment time; then stable ID"]
  PICK --> OWNER["Record owner, assignment mode and history"]
  MANUAL --> OWNER
  OWNER --> REVIEW["Review ticket and available evidence<br/>Check location, service responsibility and category"]
  REVIEW --> RELATED["Retrieve nearby related-report candidates<br/>Account for category, location uncertainty and permitted scope"]
  RELATED --> SAME{"Reviewer confirms the same problem?"}
  SAME -->|"Yes"| LINK["Associate observation with the existing concern<br/>Retain original report, reporter, evidence and timeline"]
  SAME -->|"No / uncertain"| KEEP["Keep separate; record separation if reviewed"]
  LINK --> DECIDE["Authorized intake / engineering decision"]
  KEEP --> DECIDE
  DECIDE -->|"Clarification needed"| INFO["needs_information; resident replies<br/>Then pending review resumes"]
  INFO --> REVIEW
  DECIDE -->|"Intake-only staff role"| HANDOFF["Summarize findings and hand off to eligible engineering reviewer"]
  HANDOFF --> REVIEW
  DECIDE -->|"Verified for work approval"| APPROVAL["Review public incident content<br/>pending_approval; then authorized approval"]
  DECIDE -->|"Reject"| CLOSED["Reasoned rejection; retained record"]
```

Automatic assignment is capability- and configuration-dependent. A clerk's preparation role is not authority to grade, publish verification or approve engineering work. Manual take/reassignment also has server-side eligibility and scope checks. P0–P5 grades are a staff priority decision: monitoring through immediate-response priority; they are not a guaranteed emergency dispatch.

### Two different meanings of deduplication

```mermaid
flowchart LR
  RETRY["Same operation retried<br/>Same resident/account or guest operation context"] --> ORIGINAL["Return the ORIGINAL ticket<br/>Prevent a second network-created ticket"]
  R1["Resident A: report 1"] --> C["Reviewer-confirmed shared concern"]
  R2["Resident B: report 2"] --> C
  R3["Resident C: report 3<br/>Different photo angle"] --> C
  C --> COUNT["Concern report count = 3<br/>Each report remains independently traceable"]
```

Proximity and a similar photo are candidate signals, not an automatic same-problem judgment. One post can have different defects. One ticket can contain multiple categories/observations. Association and later correction are recorded explicitly; they do not delete tickets or automatically close every related report. Optional provider-assisted photo comparisons have their own disclosure, permission and enablement requirements.

## 4. Delivery, inspection and resolution

```mermaid
flowchart TB
  VERIFIED["Engineering-verified report<br/>pending_approval"] --> APPROVED["Authorized work approval with reason<br/>approved_internal"]
  APPROVED --> PATH{"Work required"}
  PATH -->|"Work order"| OPEN["Create open work order<br/>Link source report and asset/project where applicable"]
  OPEN --> ASSIGN["Assign eligible field employee<br/>Work: assigned; report: dispatched"]
  ASSIGN --> START["Assigned employee starts work<br/>Work and report: in_progress"]
  START --> BLOCK{"Blocked?"}
  BLOCK -->|"Yes"| HOLD["Record blocker, responsible follow-up and updates<br/>Unblock/reassign only through permitted actions"]
  HOLD --> START
  BLOCK -->|"No / cleared"| PROOF["Assigned employee submits completion evidence<br/>Work: completed_pending_review"]
  PROOF --> INSPECT["Independent authorized inspector reviews proof and findings<br/>Cannot certify their own assigned work"]
  INSPECT --> PASS{"Passes required inspection checks?"}
  PASS -->|"No"| REWORK["rework_required; record findings"]
  REWORK --> START
  PASS -->|"Yes"| COMPLETE["Work: completed<br/>Save inspection source and completion date"]
  PATH -->|"Project coordination"| PI["intake → assessment → planning"]
  PI --> PP["ready_for_work → in_progress<br/>Track documents, owner and external dependencies"]
  PP --> PV["awaiting_verification<br/>Completion report and independent inspection evidence"]
  PV --> PC{"Completion accepted?"}
  PC -->|"No"| PP
  PC -->|"Yes"| PD["Project: completed<br/>Explicitly verify the reported issue was addressed"]
  COMPLETE --> ALL{"No outstanding linked work,<br/>project or referral obligations?"}
  PD --> ALL
  ALL -->|"No"| REMAIN["Continue remaining delivery/follow-up<br/>Do not imply the whole report is resolved"]
  REMAIN --> ALL
  ALL -->|"Yes; source-backed verification"| RESOLVED["Report: resolved<br/>Record source, verifier, public-safe update and time"]
  RESOLVED --> RECORDS["Retained report, work history and evidence references<br/>Linked asset maintenance history where applicable"]
  RESOLVED --> RESIDENT["Resident sees recorded resolution<br/>Optional owner confirmation/rating/note"]
```

Project completion and individual report resolution are separate decisions. Linking multiple reports to a project does not automatically resolve all of them. Project coordination records operational dependencies and evidence; it does not approve a government budget, run procurement or manufacture an official certificate. External certificate details can be recorded with a source document and issuing-office reference.

An external-office referral is likewise a separate governed record: prepare → authorized approval when delegated → configured transport/manual coordination → recorded follow-up/outcome. Creating, sending or closing that coordination record is not, by itself, proof that the infrastructure issue was fixed. Production transport/approver configuration must be confirmed before claiming active external delivery.

## 5. Resident updates, records and learning

```mermaid
flowchart TB
  INTAKE["At intake: freeze server-known features<br/>Categories, source, accuracy and receipt time"] --> HISTORY["Preserve original report and later events"]
  GROUP["At concern association/correction:<br/>freeze membership checkpoint"] --> HISTORY
  ACTION["Staff decisions, work updates and inspections"] --> HISTORY
  HISTORY --> PRIVATE["Private owner tracking and permitted timeline<br/>Notifications through enabled delivery channels"]
  HISTORY --> PUBLIC{"Verified public incident content approved?"}
  PUBLIC -->|"Yes"| SHARED["Allowlisted public report/map fields<br/>Keep resident contact and private review details private"]
  HISTORY --> OUTCOME{"Source-backed resolution outcome?"}
  OUTCOME -->|"Yes"| MEASURE["Measure observed duration<br/>Count tickets in the reviewed concern"]
  OUTCOME -->|"Still open"| CENSORED["Open/censored follow-up<br/>Not a completed repair-time example"]
  OUTCOME -->|"Rejected/cancelled or unsupported closure"| OTHER["Keep distinct non-resolution / unverified outcome"]
  MEASURE --> DATA["Authorized, provenance-aware datasets and diagnostics"]
  CENSORED --> DATA
  OTHER --> DATA
  DATA -. "Future release gates" .-> MODEL["Authentic data → evaluation/calibration → approved model<br/>Only then consider a supported ETA/predictive output"]
```

Current learning capabilities preserve report counts, timestamps, reviewed concern membership, outcome evidence and frozen predictors. Offline LightGBM experiments and baseline diagnostics are not a deployed ETA. The current production predictive artifact is unavailable and the licensed hazard feed is disabled. There is no claimed live Google Maps flood/traffic/disaster ingestion, reliable automatic UCC/private-property ownership exclusion, or foolproof screen-photo detection.

Email/notification acceptance is not proof of mailbox delivery. Delivery depends on configured services and resident preferences; the stored ticket and permitted timeline remain the authoritative tracking record.

## Exceptions and safeguards

| Situation | Current handling |
|---|---|
| No camera access | Upload/permission recovery where available; do not fabricate photo evidence. |
| No GPS access | Retry or manually select the real issue point; default map center is not a location observation. |
| Poor GPS accuracy / unavailable address | Preserve uncertainty; show guidance and optional correction without a resident verification checkbox. |
| AI unavailable or scope/authenticity uncertain | Permit staff review; do not claim the infrastructure or ownership is verified. |
| Bad file / invalid text / outside city boundary | Reject the input with correction guidance; no successful-report receipt is implied. |
| Lost submission response | Recover the existing receipt or replay the same persisted operation, not a new ticket. |
| No available validator / routing paused | Keep the ticket queued with a reason; retry or use authorized manual routing. |
| Resident clarification required | needs_information → authenticated/private-code reply → pending review. |
| Failed independent inspection | rework_required → field work resumes; the report is not marked resolved. |
| Remaining linked work/project/referral | Keep the report open for its remaining obligations. |
| Retraction/cancellation | Permitted owner/staff action before approved work begins; retain history. |
| Resident post-resolution confirmation | Optional eligible owner action, not a pre-report validation gate. |
| Archive / completed queue | Retain civic history; permanent report deletion is disabled. |
| Staff stale record or repeated command | Expected-version and idempotency checks prevent silently overwriting newer decisions. |

## Source map

| Area | Implementation references |
|---|---|
| Resident sequence and no-checkbox behavior | `frontend/src/pages/ReportWizardPage.jsx`, `frontend/src/components/QuickReportWizardModal.jsx`, `frontend/src/components/report-wizard/Step2CameraLocation.jsx`, `Step5ContactPreferences.jsx`, `Step6ReviewConsent.jsx` |
| Capture/drafts/operation recovery | `frontend/src/utils/reportIntake.js`, `residentReportDraft.js`, `captureLocation.js` |
| Server intake, receipt, clarification and resident actions | `backend/main.py`, `backend/crud.py` |
| Advisory screening | `backend/report_screening.py`, `backend/gemini_service.py` |
| Intake owner and capacity | `backend/report_review.py`, `backend/report_review_router.py`, `backend/reviewer_availability.py` |
| Concern association and reviewed comparison | `backend/report_intelligence.py`, `backend/report_intelligence_router.py`, `backend/observation_matching.py` |
| Approval/work/independent inspection | `backend/gov_router.py`, `backend/gov_crud.py`, `backend/work_order_workspace.py` |
| Project and external follow-up | `backend/project_workspace.py`, `backend/external_referrals.py` |
| Permissions and public boundaries | `backend/government_access.py`, `backend/public_reports.py` |
| Notification handling | `backend/notification_delivery.py`, `backend/report_receipts.py` |
| Learning and predictive limits | `backend/report_learning.py`, `backend/concern_checkpoints.py`, `backend/checkpoint_candidate.py`, `backend/production_predictive.py` |

Related release evidence: [resident reporting automation](resident-report-automation-2026-11-13.md), [RELogic 0A foundation](pulso-relogic-screening-foundation-2026-11-12.md), and [production deployment](production-relogic-android-release-2026-11-12.md). No production records were read or changed to create these diagrams.
