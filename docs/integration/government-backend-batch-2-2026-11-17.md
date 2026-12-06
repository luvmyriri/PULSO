# Government backend batch 2 — lifecycle acceptance and recovery

Status: implemented locally, 17 November 2026. Continues **GOV-03** in the [bounded backlog](government-backend-backlog.md). It adds acceptance evidence and repairs demonstrated defects in existing completion verification. It does not introduce a new lifecycle, expand staff authority or activate a deployment.

## Defects reproduced and repaired

The existing `POST /api/gov/work-orders/{id}/verify` path committed the inspection, report/work status, audit, resolution-learning event and notification outbox before recording its idempotency receipt. The receipt then attempted to store an ORM `WorkOrder` instance in JSON. A keyed request could fail serialization after the decision had already committed; an injected receipt-storage failure reproduced the same partial success.

Verification now serializes the existing `WorkOrderResponse` projection into a JSON-compatible response snapshot and saves its retry receipt in the same transaction as all decision effects. Serialization/storage failures roll back the whole decision. The route and inspection response structure stay the same. No frontend changes or new resident actions are introduced.

The command refreshes the work row under its existing lock and also locks/refreshes the linked report before checking versions and deciding whether all linked work is complete. This serializes concurrent aggregate resolution decisions. A receipt associated with another work order cannot be replayed just because its actor, report and payload happen to match.

## Acceptance evidence

New guarded tests exercise seven scenarios:

1. Two concurrent retries return the same committed JSON response, one inspection, one resolution outcome, one notification event and one retry receipt. Reusing the key with changed findings returns 409.
2. An injected receipt-storage failure leaves the original work/report state and version intact, with no inspection, audit, timeline, learning event or notice committed.
3. A key previously used for another linked work order returns 409 without completing that other work.
4. Concurrent independent reviews of separate work orders on one report complete both work orders and record exactly one final verified report outcome.
5. A committed completion survives an in-app notification storage failure. Its outbox event stays pending, the next worker attempt delivers once, and subsequent attempts create no duplicate notice.
6. Actual resident intake proceeds through eligible available reviewer assignment, preliminary engineering handoff, government validation, work authorization, assigned field start, valid raster completion upload, independent inspection, private notification and resident confirmation. A multi-category submission remains one report.
7. The same path with a failed inspection returns work to `rework_required`, resumes field work, submits new proof, then passes independent inspection and closes only afterward.

The workflow uses synthetic accounts and geography. Preliminary automatic review is exercised with an eligible project engineer. Existing clerk limitations are preserved: intake preparation does not grant technical verification or automatic validator eligibility.

Completion evidence can be retrieved by an authorized inspector; anonymous callers, the report author and an unrelated resident cannot retrieve that private field-proof endpoint. Unrelated residents cannot read the report's private timeline and receive no private notification. Report and work IDs remain connected throughout; tests do not advance their states directly in the end-to-end scenarios.

The seven new scenarios passed together with existing resolution-learning, reviewer availability and notification-delivery regressions: **62 passed**. The wider government suite passed **262 checks** across workspace, access guards, command integrity, staff/settings, resident administration, projects, notification delivery and retained operations. The default government verification runner now also includes the lifecycle acceptance module; its seven scenarios were exercised in the separate focused run.

`git diff --check` passed. Gitleaks scanned all 23 changed/new files across the two local increments with no leaks found. Existing warnings remain. The pre-existing reporting-process document remains untouched.

All database tests use named disposable local PostGIS databases. No configured application data, production data, VPS service, APK, provider credentials or external recipient was modified by this batch. Email/provider acceptance is exercised through existing mocks; no real email or device-delivery claim is made.

## Completion boundary

Subsequent approved decision: the user selected City Engineer or authorized verifier, with a reason and renewed work authorization. The [implemented reopening follow-up](report-reopening-2026-11-17.md) supersedes the pending question below. This section retains the original batch-2 boundary for provenance.

Field **rework after a failed inspection** is tested and implemented. **Reopening an already resolved case** remains distinct. Existing learning code can invalidate a previously verified outcome when a legitimate transition occurs, but there is no governed reopening command in the current API. A test that directly changes the database would not establish this user workflow.

The user was asked to clarify the actor/entry rule: authorized engineering reopening with a reason and renewed work authorization, or a resident request that receives government review first. That decision remains pending until answered. No proposed role or transition has been silently promoted to approved policy.

The other backlog areas—remaining incoming source reconciliation, deployment, LGU responsibility rules, real field/outcome data and evaluated model/hazard activation—retain their statuses in the central register. This batch does not claim the full government backlog is done.
