# Government completion release — 17 November 2026

Status: historical 17 November deployment; public HTTPS, staff read/access, migration preservation and Android publication acceptance passed. This closes GOV-02. The active resident/web/APK release was superseded by the [21 November correction](#21-november-resident-and-native-sign-in-correction). Physical-device acceptance, LGU policy approval, field accuracy and evaluated predictive performance are separate outstanding dependencies.

## Release provenance

- Public site: https://srv1857115.hstgr.cloud
- Active release: `/opt/pulso/releases/20261117-fa404030d0-government-completion-v1`, selected by `/opt/pulso/current`.
- Previous release: `/opt/pulso/releases/20261113-6a8b5838f8-resident-automation-v1`.
- Source: the integrated working tree on `codex/government-backend-completion-2026-11-17`, based on Git HEAD `cbe1a467`. HEAD alone does not identify these uncommitted source increments. This release does not claim a commit or push.
- Runtime/build snapshot: 1,113 allowlisted files, 66,090,603 source bytes, normalized LF text and executable build scripts. Archive SHA-256: `25e18e885b6e76e909c52159f7d9916a687172ca5969fb2e1a46f24a5e502fb6`. Workspace manifest SHA-256: `fa404030d0b1776d8c37b11c1f188cef6b63d7bed187e313fb69864ff8b65872`.
- The source excludes local environment files, databases, uploads, signing keys, local validation tools, tests/docs and the orphan gitlink. No development database was imported. The runtime-source secret scan had two reviewed findings: published Google CAPTCHA development fixtures. No unresolved private secret was identified; production test/bypass flags remain disabled.
- Server-side `deployment-overlay.json` records generated production native assets and version properties for **2.4.39 / code 40**. The original manifest remains the prebuild snapshot, whose source version was 2.4.38 / code 39. The local version properties were synchronized to the published version after byte-level download verification. The earlier GOV-01 disposition manifest remains historical evidence, not a claim that the later generated version file has its old hash.

## Android publication

| Field | Verified value |
|---|---|
| Application ID | `ph.gov.caloocan.pulso` |
| Version | **2.4.39**, code **40** |
| Complete package size | **51,043,160 bytes** |
| APK SHA-256 | `90376730a59841fd0e159ef88db3e2bd879886265957ab685c4b120777dcf957` |
| Persistent signer certificate SHA-256 | `4f18947582ad1246813567b152d1cd5a2d0591db5c63c5deee45a9c6e665986a` |
| Metadata publication time | `2026-11-17T12:25:15.197Z` |
| Stable download | https://srv1857115.hstgr.cloud/api/mobile/app-updates/download |

The isolated Android builder completed the signed release with the existing server-held identity. APK signature validation passed and the signer matches the prior public release. The compiled manifest/config disables cleartext traffic, mixed content and WebView debugging, has no debuggable flag, points API/update requests at the public HTTPS origin, and contains the update job/receiver classes. Signing material stays in protected server storage.

The verified versioned APK was installed atomically in shared Android storage before replacing `latest.json`. A full external HTTPS download matched both the candidate and metadata size/hash. Attachment MIME, `no-store` and `nosniff` headers passed. Landing and enlarged dialog QR images decoded to the stable download URL in both English and Filipino. No connection to the development PC is required. Installation and Android prompts remain user actions; installation on a physical phone has not been claimed.

## Backup, migration and preservation

Protected backup: `/opt/pulso/backups/20261117T122742Z-gov02` (root-only). It contains a custom-format PostgreSQL dump with a readable restore catalog, validated uploads/private-publications and signing archives, prior release pointers, protected configuration, prior APK metadata and a hashed backup manifest. These private files were not downloaded into the repository or published.

Only the API and predictive worker were quiesced for migration; the database and shared JVD services stayed running. Alembic advanced from `31c5d6e7f8a9` to **`32d6e7f8a9b0`**, then strict `check-existing --require-head` passed. Production already had canonical chat ownership: the guarded repair preserved that state. All **69 application tables** had identical row counts and content hashes immediately before/after migration; the existing conversation and its ownership were preserved. Post-activation checks confirmed existing report, resident, staff, work-order, project and chat identities, unchanged chat contents and unchanged backend configuration. No civic records, evidence, histories or volumes were reset.

## Deployed acceptance

- API/web containers healthy; database healthy; predictive worker running. Shared JVD application/edge services remained running. Edge preflight passed before activation and again after acceptance; both Nginx configurations validated and their upstream caches were reloaded.
- Public health, landing, resident-home, report, government and field routes returned 200. Anonymous government overview/report access returned 401. Native `https://localhost` origin passed the existing CORS preflight.
- A short-lived token for an existing active, authorized staff account was created only in process memory. Navigation, scoped reports, report docket and chat-conversation reads returned 200. Returned chat IDs exactly matched that staff owner's database rows. No account, report, work order, conversation or message was created for production acceptance; no token was emitted.
- A deliberately stale version on the deployed reopening endpoint returned 409 and left report status/version unchanged. Full workflow mutations and recovery were exercised in disposable local acceptance, not by fabricating production civic records: see [GOV-03](report-reopening-2026-11-17.md) and [batch 2](government-backend-batch-2-2026-11-17.md).
- Authorized predictive status truthfully returned `unavailable` without an approved artifact; hazard status returned `disabled` without a licensed source. No model or feed was activated to fill a dashboard.
- Live browser acceptance passed English/light at 1,100 px and Filipino/dark at 320 px: download dialog/link, all four actual QR captures, no page errors and no horizontal document overflow. This is scoped deployment evidence, not a complete redesign/accessibility certification. Wider client/camera/update checks remain documented in [GOV-01](resident-mobile-integration-2026-11-17.md).

Validation evidence remains in ignored `scratch/gov02/`: public HTTP/download results, staff acceptance summary, browser results/screenshots, decoded QR results and a server preservation summary. Server backup records retain detailed migration snapshots privately.

## Application rollback

The previous release, protected `build.env`, prior Android `latest.json` and a `rollback.yml` override are retained in the backup. Three verified local image tags retain the running pre-release API, web and worker images: `pulso-api:rollback-gov02-api`, `pulso-web:rollback-gov02-web`, `pulso-api:rollback-gov02-worker`.

If application recovery is needed, use those retained inputs to restore the previous build configuration/current symlink and APK metadata pointer, recreate only API/web/predictive-worker with the rollback override, validate/reload PULSO web and shared edge Nginx, and recheck health/access. The activation error handler implements that sequence. No rollback was needed during this release. A full rollback drill was not performed against the live service after successful acceptance.

Do **not** automatically restore the database dump, downgrade the guarded repair, delete versioned APKs or remove uploads/volumes during an application rollback. Preserve records accepted since release. Any actual database recovery requires a separately reviewed recovery action.

## Completion boundary

GOV-01, GOV-02 and GOV-03 are complete for their recorded source/release/acceptance scope. GOV-04, GOV-05 and GOV-06 remain external policy, field-data and evaluated-activation dependencies in the [bounded backlog](government-backend-backlog.md). The agreed backlog is **not entirely complete**. No further feature batch is implied by a later request to continue; first check whether those required inputs have arrived.

Owner: repository development with the user. Last validated: 17 November 2026. Artifact status: observed deployment and scoped acceptance; not LGU policy approval or production accuracy certification.

## 21 November resident and native sign-in correction

The user reported that removed resident/mobile presentation had returned, plus a localhost reCAPTCHA error in the installed Android app. Investigation confirmed that the 17 November integration had deliberately restored routine draft notices, intermediate native footer text and a native location-editor control that the coworker had hidden. The latter exposed the editor's resync controls. The standalone GPS icon also existed upstream; it was not a new upstream removal. These presentation reversals were unnecessary and have been corrected. Earlier build/download acceptance did not exercise real Google CAPTCHA rendering inside the native localhost origin; the deployment handoff must not be read as evidence that native sign-in had passed.

The remote also advanced from `634e24e2` to **`d7d4b899`** on 19 November, after the 18 November fetch. The full source commit is recorded in [the correction manifest](resident-mobile-correction-2026-11-21.manifest.json). Its 19 modular resident dashboard/map paths were adopted byte-for-byte. Three presentation files and their two related address tests were restored to coworker source. The native location step additionally hides the routine resync icon per the user's correction. Automatic GPS, measured accuracy, optional web correction and denied/invalid-location recovery remain available; draft errors, uncertain-submission recovery and final review remain visible. No reporting checkboxes were added.

Native sign-in now hosts its Google widget at the public website's `/mobile/security-check` route instead of rendering the website key at the bundled `https://localhost` origin. The route alone permits framing by `https://localhost` using CSP; other routes retain their existing frame protection. The app accepts only messages from the configured HTTPS origin, the exact frame window and the current random nonce. Tokens stay in memory, clear on reset/expiry, and still go through unchanged server-side Google verification. No local-test key, synthetic bypass, production localhost allowlist or disabled verification was introduced. Google's [domain-validation documentation](https://developers.google.com/recaptcha/docs/domain_validation) explains the origin restriction; its [FAQ](https://developers.google.com/recaptcha/docs/faq) recommends separate development keys rather than allowing localhost on production keys.

Corrected release: `/opt/pulso/releases/20261121-b434d86922-resident-correction-v1`. Runtime snapshot: **1,132 files**, 66,104,467 source bytes; archive SHA-256 `5078c41df5fae66734d01f8f1c132269b222dd7488a2301d747ba25f472e8045`; manifest SHA-256 `b434d869221ef01f44d5874d36b49e2f78283edee59f1af21d42f2741c19e93c`. All backend runtime file hashes match the prior deployed source. The existing API image was retained and tagged for release consistency; only the web container was recreated. The backend, worker, database and shared JVD container identities and backend configuration were checked unchanged. No migration, data import or record reset was performed.

Protected backup: `/opt/pulso/backups/20261121T075651Z-resident-correction`, including validated database/files/signing archives, protected configuration, old APK metadata and a web rollback override. The previous application release and `pulso-web:rollback-resident-20261121-web` image remain available. Web rollback restores the old build configuration/current symlink and web image, then validates/reloads PULSO and edge Nginx. If APK publication must be reversed, atomically restore the backup's `android-latest.json` pointer while retaining all versioned packages. Never automatically restore the database or delete evidence/volumes during application recovery. No live rollback drill was performed.

Published Android test build: **2.4.40 / code 41**, **51,045,208 bytes**, SHA-256 `5e5f7e1bfbd2ea86cad58e8c35710881402d53fb770dd4e210eaeb62c6120874`; metadata time `2026-11-21T07:53:33.747Z`. The persistent signer remains `4f18947582ad1246813567b152d1cd5a2d0591db5c63c5deee45a9c6e665986a`. Release signature, non-debuggable/HTTPS-only native configuration and the hosted-challenge code in the downloaded APK were checked. Source version 40 is preserved in the prebuild manifest; `deployment-overlay.json` records generated version 41, and local version properties were synchronized after verified publication.

Acceptance: 27 focused client checks, 21 backend CAPTCHA checks, native report capture/recovery browser cases, actual sign-in component plus origin/source/nonce rejection/reset/error cases in English/Filipino, resident navigation/settings/preferences and native report-photo browser checks in both themes passed. Existing browser fixtures were corrected to intercept relative API requests and avoid a hard-coded private-LAN assertion; no application media behavior was changed to satisfy them. Both web and native public-mode bundles built. Focused lint has no errors (existing warnings remain); the scoped design detector returned no findings. Runtime secret scan again found only the two published development CAPTCHA fixtures and no unresolved private secret.

Live acceptance rendered the **real Google checkbox** both on the public website and in the actual hosted page inside a simulated `https://localhost` native sign-in, without a localhost-domain error. It did not solve a real challenge, submit login credentials or claim physical Android WebView acceptance. Staff reads/chat scope/reopening stale-version guard and truthful model/hazard unavailability passed again. Public route/access checks, complete APK size/hash/header verification and all four live English/Filipino landing/dialog QR decodes passed. The stable download URL remains unchanged. Existing installations need to update to build 41 to receive the bundled fix; publishing the web page alone does not replace build 40's sign-in component.

Evidence: ignored `scratch/resident-regression-2026-11-21/`, server release manifest/overlay and protected activation records; durable source dispositions are in the correction manifest. Repository changes remain uncommitted; no push is claimed. The original GOV-04/GOV-05/GOV-06 external dependencies are unchanged. Last validated: 21 November 2026.
