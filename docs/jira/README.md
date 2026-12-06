# PULSO development and QA in Jira

Updated 24 November 2026. This workflow applies across PULSO. The live Jira project contains the development history from the first recorded Git snapshot on 26 February 2026, plus current work on RELogic, Android onboarding and government review.

## Live Jira workspace

- [Delivery playbook and team roles](https://cedpulso.atlassian.net/browse/PULSO-42) records responsibilities, peer review, sprint planning and QA gates.
- [Scrum board](https://cedpulso.atlassian.net/jira/software/c/projects/PULSO/boards/4) and [Kanban board](https://cedpulso.atlassian.net/jira/software/c/projects/PULSO/boards/3) use the same PULSO backlog. [Sprint 01 planning and release decision](https://cedpulso.atlassian.net/browse/PULSO-45) links candidate preparation, Android source attribution and physical-device acceptance. Sprint dates and capacity are for team planning.
- [Government SLA rules and QA evidence](https://cedpulso.atlassian.net/browse/PULSO-40) records the configured initial review target, the submission-based clock and passing automated cases. [Service-clock approval](https://cedpulso.atlassian.net/browse/PULSO-41) tracks the policy owner, priority mapping, calendar and other unresolved rules for public commitments.
- [October sprint and pilot plan](https://cedpulso.atlassian.net/browse/PULSO-44) preserves the original roadmap and connects it to the later government acceptance evidence. The [release governance epic](https://cedpulso.atlassian.net/browse/PULSO-17) links six published release records to their Jira versions. The onboarding candidate is recorded as unreleased.

| Development history | Jira epic | Repository starting point |
| --- | --- | --- |
| First frontend, backend, dashboard and mobile milestones | [PULSO-12](https://cedpulso.atlassian.net/browse/PULSO-12) | Git history beginning at `4b23c332` |
| Business discovery, service design and accessibility | [PULSO-13](https://cedpulso.atlassian.net/browse/PULSO-13) | [Product principles](../../PRODUCT.md), [design dossier](../ui-ux-audit/README.md), [government research and proposals](../government-system-proposal/README.md) |
| Resident reporting and Android integration | [PULSO-14](https://cedpulso.atlassian.net/browse/PULSO-14) | [Original reporting milestones](../../PROJECT.md), [Android integration handoff](../integration/resident-mobile-integration-2026-11-17.md) |
| Government operations and case lifecycle | [PULSO-15](https://cedpulso.atlassian.net/browse/PULSO-15) | [Government implementation status](../GOVERNMENT_IMPLEMENTATION_STATUS.md), [bounded government backlog](../integration/government-backend-backlog.md) |
| GIS, matching, outcome history and predictive experiments | [PULSO-16](https://cedpulso.atlassian.net/browse/PULSO-16) | [Report intelligence foundation](../integration/report-intelligence-foundation-2026-11-01.md), [offline experiment](../integration/checkpoint-lightgbm-experiment-2026-11-07.md) |
| Integration, testing, releases and delivery governance | [PULSO-17](https://cedpulso.atlassian.net/browse/PULSO-17) | [October production release](../integration/production-release-2026-10-29.md), [November government release](../integration/production-government-completion-release-2026-11-17.md) |
| RELogic and current resident onboarding | [PULSO-1](https://cedpulso.atlassian.net/browse/PULSO-1) | [RELogic plan](../government-system-proposal/47-pulso-relogic-development-plan-2026-11-12.md), [reporting QA](reporting-qa.md) |

Historical Jira records cite the original Git or handoff dates. Jira creation dates show when the archive was entered. The evidence identifies what was proposed, verified locally or deployed.

The [numbered defect register](https://cedpulso.atlassian.net/issues/?jql=project%20%3D%20PULSO%20AND%20issuetype%20%3D%20Bug%20ORDER%20BY%20summary%20ASC) covers the documented fixes and current findings. The first pass was numbered by documented fix or observation date, starting with the 30 March 2026 account schema fix. Keep assigned bug numbers stable and record the original date and evidence when adding an older finding. Preserve the Jira issue key in links from tests and release records.

## How the team works

| Step | Jira record | What the team records before moving forward |
| --- | --- | --- |
| 1. Business analysis | Epic and analysis task | Who needs the change, the problem, service coverage, decision owner, rules, exceptions, and measurable acceptance criteria. Record unresolved policy decisions explicitly. |
| 2. Refine the work | Story and implementation tasks | The user outcome, inputs, expected output, backend rules, roles, dependencies, and cases that need manual review. Link test cases before development starts. |
| 3. Develop and integrate | Implementation task | Branch or pull request, changes to routes and data, database migration if needed, and how overlapping changes were reconciled. Record the candidate build used for QA. |
| 4. Review and test | QA task and linked bugs | Steps, expected result, actual result, environment, test data, evidence, and disposition. Record which providers or hardware inputs were simulated. Retest fixes against the original steps. |
| 5. Accept and release | Release task | Product acceptance, QA evidence, remaining issues, and the exact build or commit tested. Record deployment and smoke-test results after publication. |

Suggested board progression is **To Do → In Progress → Review → QA → Done**. Use **Blocked** when a named decision or external dependency stops progress. Use the team's existing Jira statuses if the board already has equivalents. A passing test establishes the behavior in its stated environment. Mark a release task Done once the team has verified the intended deployment.

## Business analysis baseline

| Business rule | Current behavior or decision | Jira trace |
| --- | --- | --- |
| Residents can report without an account | Android offers **Report as a guest** and **Sign in**. The current guest form still requires a name and email. The backend supports guest intake. Confirm with the product owner whether the app's contact requirement is intentional. | BA-01, DEV-01, RF-01, RF-14 |
| An account adds continuity | Regular signup confirms email. A resident can manage their own report history and explicitly link a guest receipt to the same ticket. Account confirmation and residency are separate facts. | DEV-02, RF-02, RF-03, RF-06 |
| A report is a single record | Multiple categories can belong to one ticket. A retry of the same submission returns its original receipt. Nearby suggestions may point to the same concern while independent submissions retain their own tickets. | DEV-04, RF-01, RF-05, RF-10 |
| Geotags and AI findings support review | Store the observed fix and measured accuracy separately from any confirmed incident pin. The location check and authorized service coverage are separate decisions. Uncertain AI findings can reach staff review. | BA-01, DEV-04, RF-04, RF-07, RF-09 |
| Government work is traceable | An eligible available reviewer can receive the ticket in My Work. Requests for information and resident replies update that same record. | DEV-03, RF-08 |

**Open decision on service coverage.** Product documentation focuses on North Caloocan. The current intake boundary rejects points outside Caloocan. The City Engineering service-policy owner should confirm the supported areas and facility referral rules before the team treats facility ownership or an AI finding as grounds for automatic rejection.

**Current release status.** The backend/frontend integration in the workspace includes teammate changes through `84e8a295`. The onboarding and slide-up choice were tested in the workspace and remained pending release at this handoff. The published Android **2.4.42 build 43** Maps and update checks are evidence for that published build.

## Jira issue and test templates

**Story** — User and outcome, business rules, acceptance criteria, alternate and failure paths, dependencies, linked tests, evidence.

**Development task** — Change, affected components and data contracts, branch or pull request, integration check, build, linked stories and tests.

**QA result** — Case ID, build or commit, platform, test data, steps, expected result, actual result, verdict, evidence, linked bug, retest.

**Bug** — Environment, reproduction steps, expected outcome, actual outcome, impact, evidence, fix reference, retest.

Use synthetic or redacted evidence in Jira. Tracking codes, working credentials, personal contact details, and unredacted resident photos should stay out of tickets.

## Import into Jira Cloud

The [Jira import CSV](pulso-relogic-jira.csv) is the portable RELogic seed for a fresh project. The live PULSO project already contains the Epic and ten corresponding work items under PULSO-1. The CSV keeps workflow status and assignee for the receiving project to set. The descriptions record the observed outcomes.

1. In the destination Jira Software project, open **Settings → System → External system import → CSV** and choose the PULSO project. Access depends on the Jira project and your permissions.
2. Map **Work type**, **Summary**, **Description**, **Work item ID**, and **Parent**. Keep the Epic above its child work items. Review the import preview and expected row count.
3. After import, verify that ten items are under the Epic. Record the actual Jira keys against the reference IDs and relate each QA task or bug to its story where useful. Check the project for existing equivalents before importing again.

[Atlassian guide to importing into an existing project](https://support.atlassian.com/jira-software-cloud/docs/import-issues-into-an-existing-space-in-jira-using-csv/) · [Atlassian guide to CSV fields and hierarchy](https://support.atlassian.com/jira-software-cloud/docs/prepare-a-csv-file-for-import/)

See the [QA cases and execution record](reporting-qa.md) for reusable scripts, observed results, and release checks.
