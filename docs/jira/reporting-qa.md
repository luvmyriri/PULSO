# PULSO RELogic reporting QA

**Run recorded** 23–24 November 2026. Workspace candidate based on teammate commit `84e8a295` plus local onboarding and reporting changes. The end-to-end test ran the actual resident frontend and FastAPI against disposable PostGIS. GPS, AI responses, email delivery, and CAPTCHA were simulated. Public Maps checks on build 43 were a separate run.

## Test cases and observed results

| Case | How to test | Expected | Observed |
| --- | --- | --- | --- |
| RF-01 · Guest with two categories | From the Android home, tap Report a problem → Report as a guest. Attach a fixture photo, select Roads & Bridges and Drainage & Flooding, enter report details and a fixture name and email, then submit. | One pending ticket, both categories, and a tracking receipt. | **Pass.** One report and receipt with both categories. |
| RF-02 · Sign in and resume | Start signed out, choose Sign in from the reporting sheet, complete the security check and sign in, then submit. | The wizard opens after sign-in and saves the new ticket under the signed-in resident. | **Pass.** Signed-in ticket visible under its owner. |
| RF-03 · Signup and guest claim | From the guest receipt, create an account using name, email and password. Confirm email, sign in, and explicitly link the guest report. | The original ticket appears in My Reports after the user confirms the link. | **Pass.** The original report ID survived the claim and one claim audit event was recorded. |
| RF-04 · Location and original evidence | Use a fixture GPS fix with 28 m reported accuracy and upload a test image. Submit and check staff screening and receipt-authorized photo retrieval. | Coordinates, accuracy and the photo survive transfer. The unconfirmed device fix stays unconfirmed. | **Pass.** Accuracy reached the staff record and downloaded bytes matched the upload. |
| RF-05 · Retry the same submission | Send the same report operation again with the original request and same operation key. | Same report ID and tracking receipt. A single screening and assignment audit event per submission. | **Pass.** Two independent submissions produced two reports in total despite the retry. |
| RF-06 · Tracking and account privacy | Open valid receipt, try an invalid tracking code, then try another resident's My Reports and an already-claimed receipt. | Correct receipt works. Invalid tracking returns 404, unrelated account reads return 403, and an attempted second-owner claim returns 409. Tracking omits contact fields. | **Pass.** All four outcomes matched. |
| RF-07 · Outside city boundary | Submit a fixture point outside Caloocan. | Intake returns a jurisdiction error and creates no report. | **Pass.** HTTP 400 and total report count unchanged. |
| RF-08 · Assignment and clarification | Seed an eligible available reviewer. Submit both reports, open My Work and the docket, request more information, deliver in-app notifications, and reply as resident. | Both tickets auto-assign; reviewer and resident see updates on the same record. No work order is created at intake or clarification. | **Pass.** Both automatic assignments and notifications persisted. Reply returned the report to pending in the same docket. |
| RF-09 · RELogic screening | Run backend regression scenarios for invalid precheck images, suspected screen capture, provider uncertainty and submission-time reevaluation. | Unusable precheck photos fail validation. Uncertain findings can be reviewed by staff. The server evaluates the submitted inputs. | **Pass in regression tests.** Model response fixtures exercise the policy decision. |
| RF-10 · Nearby concern suggestions | Submit nearby reports using fixture records that include reviewed and unreviewed concerns. | Suggestions show only eligible public context, and each resident submission retains its ticket. | **Pass in regression tests.** Proximity does not confirm duplicate identity. |
| RF-11 · Entry controls | Exercise the guest/sign-in sheet in English and Filipino at narrow widths. Try keyboard dismissal, Android Back, reduced motion and the signed-in shortcut. | Both choices work, dismissal returns focus, reduced motion is honored, and signed-in users open the form directly. | **Pass in browser tests.** |
| RF-12 · Android source attribution | Submit one guest and one signed-in Android report. Inspect the submitted and stored source. | Source identifies the Android channel and keeps reporter type accurate. | **Fail.** Android submits `web_guest` and `web_resident`. See [BUG-25 / PULSO-10](https://cedpulso.atlassian.net/browse/PULSO-10). |
| RF-13 · Release candidate handset acceptance | Install the candidate on a physical Android phone. Exercise camera/GPS, Maps/address search, hosted CAPTCHA, email confirmation, report tracking and in-app updates with approved test data. | Critical flows work with real services and sensor inputs. Record provider and build results. | **Pending.** Browser and local backend evidence are available. Physical-device and live-provider acceptance for this candidate are still open. |
| RF-14 · Guest contact requirement | Reach the contact step as a guest and leave the name or email empty. | Behavior follows the approved contact requirement or optional-contact rule. | **Decision needed.** Current form disables Continue until both fields are valid. BA-01 records the decision. |

## Execution evidence

- **Backend suite** — 91 passed, zero failed or skipped. Local JUnit evidence was captured in `backend/.pytest_cache/government-core-77a65ded66df.xml`.
- **Browser → backend → PostGIS** — Five flow checks recorded in `scratch/report-flow-2026-11-23/checks.json`. The supplemental database and clarification checks used `scratch/report-flow-2026-11-23/verify_feedback.py`. These are local run artifacts.
- **Published Maps and updates** — Android 2.4.42 build 43 loaded map tiles in a browser test of its signed bundle. Live web reverse geocoding and place search returned results. The emulator found and installed build 43 over build 42. This evidence applies to the published build.

To run the backend coverage from the repository root, use the guarded local database verifier. It prepares a named disposable PostGIS schema.

```powershell
backend\.venv\Scripts\python.exe scripts/verify_government_core.py tests/test_integrated_resident_government.py tests/test_address_privacy.py tests/test_report_creation_receipts.py tests/test_report_screening.py tests/test_report_media.py tests/test_report_intelligence.py tests/test_resident_government_integration.py
```

Relevant source tests include [resident-to-government integration](../../backend/tests/test_resident_government_integration.py), [onboarding and report claim](../../backend/tests/test_integrated_resident_government.py), [RELogic screening](../../backend/tests/test_report_screening.py), and [native reporting entry](../../frontend/tests/native-report-entry.browser.mjs).
