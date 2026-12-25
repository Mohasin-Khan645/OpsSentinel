# OpsSentinel demonstration script

**Suggested duration:** 6–8 minutes. Use demo mode unless a separately provisioned staging environment is available and approved. Never present demo records as AWS telemetry or a real incident.

## Before the demonstration

- Open the application at the local development URL or the approved staging URL.
- In demo mode, confirm the data-mode indicator identifies demo data. Demo actions stay in browser demo storage and do not affect AWS resources.
- If showing staging, verify the URL is the staging API and use an assigned test account. Do not display access tokens, user secrets, or personal information.
- Prepare one incident scenario, such as elevated queue processing delay, and one proposed response. Avoid using real account/resource identifiers.

## Walkthrough

1. **Context (45 seconds):** Explain OpsSentinel as an incident and proposed-remediation workflow. State which mode is active and where its records come from.
2. **Incident overview (1 minute):** Show the incident list and status/severity context. In demo mode, identify sample content as deterministic demo data. In staging, identify records as test reports entered through the application.
3. **Incident detail (1 minute):** Open an incident and review its timeline and submitted context. Explain that the details are user-reported application data; the app is not discovering resources or reading CloudWatch telemetry.
4. **Status update (1 minute):** Move the example through an allowed investigation status. Explain the backend authorization check and transaction-backed audit/timeline behavior when demonstrating staging; do not claim AWS integration from demo mode.
5. **Propose remediation (1 minute):** Submit a proposal with reason, expected result, prerequisites, risk, and rollback plan. Emphasize that it is a proposal record, not an executed action.
6. **Review decision (1 minute):** With an authorized Approver account in staging, approve or reject the proposal and show the recorded status. In demo mode, show the workflow as simulated application data and label it accordingly. Approval does not invoke AWS changes.
7. **Audit and close (1 minute):** If the active role allows it, show the audit entry and explain that AWS-mode audit actors are the verified Cognito subject. Summarize the boundary: no automatic detection, remediation execution, or recovery verification is implemented.

## Actual screenshots to capture

Capture these from the real application only after confirming the active mode and removing sensitive information:

- Dashboard with mode clearly identified.
- Incident list with a selected example record.
- Incident detail and timeline.
- Remediation proposal form or saved proposal.
- Approver decision state, if using an authorized staging account.
- Audit history, if using an Admin account.
- Responsive layout on a narrow viewport.

Do not create or label mockups as screenshots. Do not include tokens, email addresses, account IDs, or live resource identifiers. Record the mode and environment alongside each screenshot in submission materials.
