# Production readiness audit

**Assessment date:** 2026-12-23  
**Scope:** Repository source, tests, configuration, and SAM template. No production resources were queried or changed.  
**Assessment:** The repository has a coherent, locally testable authenticated application and an isolated staging template. Production readiness is not established because Cognito/API integration, AWS resource state, dependency advisories, and deployed frontend configuration have not been verified.

## Findings

| ID     | Severity | Evidence and impact                                                                                                                                                                                                                                          | Recommended action                                                                                                                                                       | Status                                                     |
| ------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| AUD-01 | High     | Source/template authentication changes are not live-verified. The production endpoint could differ from this checkout, so the actual route protection and Cognito configuration remain unknown.                                                              | Deploy only to an isolated staging stack after approval; verify all routes, issuer, audience, scope, CORS, and Lambda invoke permissions before any production proposal. | Open; live state unknown                                   |
| AUD-02 | Medium   | DynamoDB PITR and deletion protection were absent from the template. They are now available only when `EnableDataProtection=true`, so production-preserving defaults still leave them disabled.                                                              | Enable the seven-day recovery window and deletion protection for staging; review cost and the intentional teardown procedure.                                            | Staging source control added; cloud state unknown          |
| AUD-03 | Medium   | API access logs and CloudWatch alarms were absent. They are now available only when `EnableMonitoring=true`; alarms have no notification actions and are not active before deployment.                                                                       | Enable them for staging, verify metric dimensions and delivery, and connect an approved notification path if alerting is required.                                       | Staging source control added; cloud state unknown          |
| AUD-04 | Medium   | Browser tokens and Amplify OAuth transient state remain accessible to same-origin JavaScript; Amplify uses localStorage for transient state and the PKCE verifier. A CSP is now configured for Cloudflare static responses, but live headers are unverified. | Review XSS controls and deployed response headers; test the real Cognito redirect/callback flow under CSP.                                                               | Confirmed design exposure; no XSS confirmed                |
| AUD-05 | Low      | `npm audit` returned `audit endpoint returned an error` even with a temporary npm cache. No advisory response was received. The lockfile exists; no Python dependency manifest is present.                                                                   | Retry registry-backed dependency scanning when the audit endpoint is reachable, review advisories, and document the runtime-provided boto3 version.                      | Blocked; no vulnerability claim                            |
| AUD-06 | Low      | Wrangler static-asset configuration and a `_headers` CSP are now in the repository. The Worker name is inferred from the supplied URL; dashboard build settings, branch, live headers, and production variables remain unverified.                           | Confirm the existing Worker target and provider-side settings before publishing.                                                                                         | Source configuration added; provider verification required |

## Implemented controls and improvements

- Cognito authorization code flow with PKCE is configured for AWS mode. API Gateway is configured with a JWT authorizer and required API scope; backend role and record-access checks remain authoritative.
- Request validation limits bodies to 64 KiB. Unexpected exception details are not returned to API clients.
- Incident, remediation, timeline, event, and audit changes use DynamoDB transactions and conditional version checks.
- New audit entries use the validated Cognito subject. Existing audit values are preserved.
- Optional idempotency keys for incident and remediation creation bind the key to actor, operation, and canonical request. The key record and business writes commit atomically; backend expiration checks enforce a 24-hour window.
- The frontend validates the configured API URL before attaching an access token: HTTPS is required except for localhost development, and credentials, query strings, and fragments are rejected.
- The Vite build copies a CSP and security headers file into the Workers Static Assets output. Local tests check that configuration but cannot prove headers are active on the live Worker.
- Staging can opt into deletion protection, seven-day PITR, API access logs, and Lambda/API alarms without changing the template defaults used by the existing production stack.
- The Lambda role is limited to the application table/index and its CloudWatch log group. It has no infrastructure mutation or remediation-execution permissions.

## Verification boundaries

Backend and frontend automated tests use mocks/fakes for Cognito, API Gateway claims, network requests, and DynamoDB. They demonstrate source-level behavior, not cloud integration. SAM validation and build only check the local template and package. No AWS deployment, production API call, Cloudflare publish, or production-data operation was performed during this sprint.

The application does not ingest CloudWatch telemetry, discover resource inventory, execute approved remediations, or verify recovery. A remediation approval is a recorded decision. Demo data is not evidence of AWS state.

## Prioritized work

1. Establish an approved AWS identity, artifact bucket, unique Cognito domain prefix, and staging frontend origin; deploy an isolated staging stack with data protection and monitoring enabled after change-set review.
2. Complete staging authentication, authorization, transaction, idempotency, CORS, and browser-flow tests with test users and data.
3. Review backup/deletion controls, access logging, alarms, CSP/security headers, and deployment permission boundaries.
4. Run dependency advisories once registry access is available and remediate based on confirmed results.
5. Consider production changes only in a separately reviewed release with a rollback plan and verified production frontend build settings.
