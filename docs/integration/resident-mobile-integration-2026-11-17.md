# Resident/mobile source reconciliation — 17 November 2026

Status: implemented and verified locally under **GOV-01**. This integrates the existing incoming resident/native update against the authoritative government backend; it does not introduce a new design system, change LGU responsibility policy or publish an APK/release.

## Source and disposition

The incoming branch was fetched and remains `origin/FinalIntegratedMarcPulso-deployment` at `634e24e2e59a6527625701a3dda1993a09e5295a`. Its 70 changed paths are compared against baseline `cbe1a467` in the [source disposition manifest](resident-mobile-integration-2026-11-17.manifest.json). Each path records its source digest, integrated digest when applicable, and adoption/adaptation/exclusion reason. Line-ending differences do not represent a behavioral integration.

Disposition totals: 37 adopted, 18 adapted, 6 retained at the baseline contract, 5 reconciled in prior backend increments, and 4 excluded. Every incoming path has a recorded decision.

The current branch remains `codex/government-backend-completion-2026-11-17`. Prior local chat repair, transactional inspection/retry fixes, reopening, authorization, multi-category reports and government workflow changes remain intact. This is selective source reconciliation, not a wholesale merge or a replacement of the local backend.

The orphan `PULSO-android` gitlink is excluded. The existing local directory is untouched. The reproducible application wrapper remains `frontend/android`.

## Reconciled behavior

| Area | Integrated result | Retained boundaries and failure behavior |
|---|---|---|
| Native guest entry | Existing bottom sheet offers guest reporting or sign-in with an allowlisted `/report` return path; signed-in residents continue directly | Native back/Escape and keyboard focus return work. Guest reporting remains available; no validation checkbox or account requirement is added. |
| Home and guide layout | Incoming inset, scrolling and content-overflow handling support narrow phones, landscape and enlarged text | Both themes/languages retain their controls. Existing photos, palette and components are reused; no Figma work or replacement visual direction is introduced. |
| Capture and categories | Incoming safe-area/control fixes and full-frame native default are retained. Camera and upload analysis send selected categories separately, including multi-category selections | Capture time and measured device fix remain distinct from the issue pin. Denied GPS still permits capture. Original capture evidence is not stamped with explanatory text; the existing capture-status rail stays outside the image. No exact-location certification is claimed. |
| Location and drafts | Shared accuracy badge displays measured uncertainty. Optional location correction remains available on Android and web | Incoming removal of the correction action, lookup-failure notices and unsent/draft notices is not adopted. Provider failure is not rendered as a successful/empty address result. New correction copy has English/Filipino parity. |
| Photo screening | New scene/category signals produce bounded bilingual staff-review guidance and prevent silent auto-advance past warnings | Suspected screens, private interiors, category mismatches, unknown ownership and provider outage remain reviewable. Only the backend's explicit current upload restriction blocks a photo. Incoming client helpers/tests that forced uncertainty into rejection are reconciled to the authoritative backend. |
| Development QR/download | QR/download uses the application backend endpoint, replacing the separate port-4174 dependency | Metadata is validated on the selected Wi-Fi host. Changing hosts invalidates the old link; missing/malformed/unavailable metadata offers recovery instead of an unverified APK link. Download fixture tests are hermetic and contain clearly marked sample bytes, not executable packages. |
| Native update notices | Native job service, release-policy validation, notification resources, locale handling and cold/warm notification taps open the existing update sheet | Public metadata checks are anonymous and bounded. Native notification permission remains under Android control. Download and installation require user action; no automatic installer is added. Denied/unavailable notices retain the manual update action. |

The incoming image-overlay component, its CSS and overlay-specific tests are excluded. The actual camera component is tested with a synthetic camera/GPS/API instead, including both category labels, no burned-in text, device-fix provenance and denied-GPS capture. Camera crop/zoom/JPEG encoding remain existing capture behavior; the test does not claim byte-identical sensor frames or physical authenticity.

## Android recovery correction

The incoming receiver put `BOOT_COMPLETED`, `MY_PACKAGE_REPLACED` and a `package:` data scheme in one intent filter. Android matches action and data together; a no-data broadcast does not match a filter requiring URI data. The integrated filter handles reboot and this app's replacement without a URI requirement. The unused package-added/first-install assumption is removed; first app launch configures the normal schedule. This follows the [Android intent-filter data matching rules](https://developer.android.com/guide/components/intents-filters#DataTest).

The built manifest was inspected: the recovery receiver is non-exported; the job service requires `BIND_JOB_SERVICE`; the no-data reboot/replacement actions are present. Download configuration now uses the same strict origin policy as update checks: no embedded credentials/path/query/fragment, and no insecure production origin. These structural/unit checks do not prove physical-device boot delivery, manufacturer battery behavior or prompt timing. OS-managed periodic work is best effort, not a real-time delivery commitment.

## Verification

- **114 client checks passed** across existing utility and UI suites, including draft/recovery, updates, privacy, multi-category context and advisory screening.
- **48 backend compatibility checks passed** for screening, actual resident-to-government intake and isolated Android-update endpoints, using a named disposable PostGIS database.
- **44 home/guide layout cases passed**, including all five guide steps, 320–480 px phone widths, landscape, sampled Android insets and 200% Filipino text.
- Actual native-entry components passed guest/sign-in routes, focus return, native back/Escape, signed-in bypass, measured accuracy, optional correction, denied-location fallback and bilingual narrow/enlarged layouts.
- Real camera component passed four synthetic-camera/GPS cases: English/Filipino with available/denied GPS, separate category context, reviewable suspected-screen/mismatch findings and preserved capture provenance.
- Report automation regressions passed full and quick submission with zero validation checkboxes, account prefill and truthful location provenance. RELogic browser regressions passed uncertain screen/scope signals, superseded requests, provider outage and 320 px/200% reflow.
- Native update cold/warm tap tests passed in both languages, with no automatic download and explicit download confirmation. LAN download/link tests passed host changes, matching sample bytes, unavailable metadata and retry.
- Production web and Android-public web bundles built. Capacitor sync, Android `testDebugUnitTest` and `assembleDebug` passed; the three update-policy Java tests have no failures. The existing example unit test is not evidence of update correctness.
- Focused lint has no errors; existing warnings remain. The requested Impeccable detector returned no findings for the integrated target components. Screenshots were inspected; all contain synthetic fixture state and remain in ignored scratch storage.

Validation tools were isolated: a checksum-verified portable Microsoft JDK 21 and Playwright live under ignored `scratch/gov01-tools`; no system JDK or project dependency manifest was changed for those tools. Android build configuration was inspected inside the APK: the configured API/update origin is HTTPS, mixed content/cleartext and WebView debugging are disabled in the bundled configuration, and the new native update classes are present.

Final local debug validation artifact: **60,038,480 bytes**, SHA-256 `a66ce9972d7a41299e778907b8681435ff9b7e712e93cec953d37e29b96af2ce`. This is not a signed public release. Whitespace checks passed. Gitleaks scanned all 85 changed/new files across the local increments with no leaks found; the unrelated pre-existing reporting-process document remains untouched.

The incoming source version at this batch was **2.4.38, code 39**. The generated debug APK is a local compilation artifact, not a public installer. This batch did not replace the signing identity, update-publication pointer, production QR or VPS release. Subsequent [GOV-02 deployment](production-government-completion-release-2026-11-17.md) published signed **2.4.39, code 40** and synchronized the generated version properties afterward; this handoff and its disposition manifest retain the earlier source-reconciliation evidence.

## Completion and limits

GOV-01 source reconciliation is complete in the shared workspace. Physical phone installation/camera/GPS, background notification delivery, field matching accuracy, real outcome collection and model performance are not established by these synthetic checks. They retain the existing GOV-02/GOV-04/GOV-05/GOV-06 boundaries; no new backlog area is created.

Implementation owner: repository development with the user. Artifact status: observed local implementation and test evidence. Version: 1. Last validated: 17 November 2026. Figma was not used, following the user's explicit instruction. Deployment and commit/push are not claimed by this handoff.

### Superseding presentation correction — 21 November 2026

The user rejected presentation restored during this integration. The [corrective release evidence](production-government-completion-release-2026-11-17.md#21-november-resident-and-native-sign-in-correction) and [exact-source manifest](resident-mobile-correction-2026-11-21.manifest.json) supersede the earlier choices to restore routine draft notices, intermediate native footer copy and the routine native location editor. Native resync is hidden during the normal automatic capture path; denied/invalid-location recovery remains. The coworker's newer `d7d4b899` modular resident/map files are adopted unchanged. Native CAPTCHA now uses the public-origin hosted challenge with server verification retained, published in Android 2.4.40/code 41. Future integration must preserve the coworker's presentation removals unless the user requests a specific change; do not treat a helpful-looking notice or extra control as automatically authorized to restore. Historical test/version data above remain the record of the earlier batch.
