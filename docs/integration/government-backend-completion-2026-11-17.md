# Government backend completion increment — 17 November 2026

Status: implemented locally in response to the request to continue government-backend development. This is a bounded completion increment, not a claim that the government backend or RELogic is production-complete.

## Source reconciliation

The authoritative workspace baseline is `cbe1a467` on `codex/integrate-resident-android-2026-11-12`. Work continues on `codex/government-backend-completion-2026-11-17`.

The incoming `origin/FinalIntegratedMarcPulso-deployment` snapshot at `634e24e2` was inspected. Compatible selected-category and scene-context screening changes were adapted into the existing backend. This is not a wholesale merge of that branch: its mobile/frontend changes and orphan Android gitlink have not been imported by this increment.

The incoming hard rejection of suspected screen photographs, private interiors and category mismatches conflicts with the approved product principle that uncertain AI findings lead to review. Those inferred findings remain advisory. The existing restriction for explicitly prohibited visual content is retained separately. No new resident validation checkboxes are introduced.

## Implemented behavior

- Report prechecks accept an optional `selected_categories` multipart field containing a JSON array of up to three nonempty category labels, each at most 80 characters. Values are trimmed and deduplicated. Existing clients may omit it.
- Gemini receives the selected labels as untrusted evidence context. Independent `scene_context` and `category_fit` signals are normalized and recorded for staff review. Without an image, visual signals remain unassessed; without category context, category fit remains unassessed.
- The ephemeral precheck digest includes category context. Actual submission uses the decoded categories on the submitted report, not extra client precheck fields. It still creates one report with multiple categories and records screening within the report transaction.
- Empty, unavailable, disabled and unsupported provider states cannot be presented as successful AI suggestions. Locally configured AI disablement remains distinct from provider unavailability. Both retain a staff-review path.
- `/api/gov/reports` and `/api/gov/reports-archive` category filters match exact membership in either the primary legacy field or the categories array. A secondary category can retrieve the same ticket without producing duplicate rows. Both projections now include `categories`, with a primary-category fallback for legacy records. Existing role and district restrictions remain authoritative.
- Staff and resident PulseAI histories remain separated by account type and ID. A staff account no longer needs a resident with the same numeric ID to create a conversation after the database repair.

These signals do not verify infrastructure ownership, engineering responsibility, location accuracy, or photograph authenticity. Live model accuracy has not been evaluated in this increment.

## Chat schema repair and migration

Expected source schema head is now **`32d6e7f8a9b0`**, following `31c5d6e7f8a9`.

The canonical head-31 schema already intended polymorphic chat ownership, but the configured local database retained a resident-only `chat_conversations.user_id` foreign key, nullable/un-defaulted `owner_type`, and a missing composite owner index. Migration 32 converges that drift without rewriting conversation IDs, account types, titles or messages.

The migration removes only a recognized resident-ID owner foreign key, restores the required owner type/default/check, and ensures the nonunique `(owner_type, user_id)` index. It takes a table lock with a ten-second lock-acquisition timeout. Missing columns, unexpected owner foreign keys, null/invalid account types or null owner IDs cause a refusal before repair. Account ownership is never inferred from overlapping resident/staff numeric IDs.

For an existing installation:

1. Confirm the intended database and take a full backup. Do not import a development database or run a reset.
2. Inspect chat ownership if the preflight query below returns rows. Resolve ownership from authoritative evidence outside this migration; never guess from account IDs.
3. Using the backend virtual environment, run `python -m alembic upgrade head` from `backend`.
4. Verify `python -m alembic current`, then run the repository schema check against that intended connection. Verify staff chat and account separation before resuming normal use.

```sql
SELECT owner_type, count(*)
FROM chat_conversations
WHERE owner_type IS NULL
   OR owner_type NOT IN ('resident', 'official')
   OR user_id IS NULL
GROUP BY owner_type;
```

Downgrading revision 32 to 31 intentionally keeps the repaired canonical schema. It does not resurrect the broken resident-only FK. Older compatible application code can use the same intended owner schema. Any exceptional data restore requires a separate recovery decision; no automated reset is supplied.

The checked-in head-32 inventory is identical to the canonical head-31 inventory because this migration repairs installation drift rather than introducing a different intended schema. CI expectations and guarded test databases have been advanced to head 32. Historical inventory manifests remain intact.

## Local application database verification

The local repair was applied after the focused migration/history tests passed. A PostgreSQL custom-format backup was created at `scratch/local-chat-backup-20261117T052643Z/database.dump` and its archive catalog was verified before migration. Backup, migration log and content-free verification evidence remain in ignored local storage, not Git.

- Backup size: 455,145 bytes; SHA-256 `03ab07a7e3e4e6130f7ab5e54d7641c932ce29bcd634941b4a11d6c5b4374592`.
- Local database revision advanced from 31 to 32. Chat schema now matches the intended owner contract.
- Row counts and sorted row-content hashes remained identical across all 69 application tables, excluding only the expected Alembic revision change. The local database had zero conversation rows before and after; populated-history preservation was tested separately with synthetic conversations/messages.
- Only chat-owner schema objects changed. Four pre-existing exact inventory differences remain: redundant grouping parentheses in the generated geography expressions on `reports` and `agent_locations`, and equivalent array-cast formatting in `system_documents.ck_sysdoc_target_model` and `work_orders.ck_wo_priority`. Their expressions were inspected. No unrelated schema was rewritten and the strict inventory comparator was not weakened.

No VPS migration, release activation or APK publication was performed in this increment. Prior release records describe the last published version; they do not imply this local source is deployed.

## Verification

All database tests use named, separate local disposable PostGIS databases; no configured application rows are reset by the test runners. Provider calls are mocked or disabled and test data is synthetic.

- Initial focused migration, owner isolation, screening, report-intelligence and resident/government checks: **66 passed**.
- Government regression suite: **254 passed** across workspace, access guards, command reliability, staff accounts, settings, resident administration, project coordination, notifications and retained operations.
- Final focused acceptance: **92 passed**, including the settings/provider-state checks and all four active/archive category-filter cases after the final code changes.
- `git diff --check` passed. Gitleaks scanned all 20 changed/new increment files with no leaks found. The unrelated pre-existing reporting-process document was left untouched.

Tests include populated chat-history preservation, overlapping account IDs, staff-only IDs, refusal to infer ambiguous owners, uncertain photo/provider fallback, category-context validation, actual intake/audit behavior and exact secondary-category filtering with pagination and jurisdiction/role exclusions. Existing warnings remain; passing tests are not evidence of field GPS accuracy or predictive-model performance.

## Remaining completion work

Current progress is tracked in the [bounded government backend backlog](government-backend-backlog.md).
The bullets below retain this increment's original scope; later batches update the register.

- Reconcile the remaining incoming mobile/frontend changes in a separate integration pass, preserving automated resident flows and the authoritative backend.
- Apply this migration and application release to the intended deployment through the existing backup/release procedure, then verify actual deployed staff chat and report workflows.
- Complete integrated acceptance for report validation through assignment, field evidence, verification, closure, reopening and notification recovery using representative LGU roles and jurisdiction configurations.
- Establish approved service/asset responsibility data and operational policy. Photo context and a map label alone cannot prove whether a university facility or private wall falls within the department's services.
- Collect real field captures, cross-angle matching decisions and resolved-case outcomes. Evaluate location uncertainty, duplicate recommendations, scene screening and resolution-time estimates against those records before enabling model-based operational claims.
- Keep predictive scoring and licensed hazard ingestion unavailable until their approved artifacts, data sources and operating safeguards exist. This increment supplies neither an evaluated predictive-maintenance model nor a live hazard feed.
