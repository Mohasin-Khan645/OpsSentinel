# Phase 4 — Staging Readiness and Security Validation

**Review date:** 2026-12-23  
**Scope:** Local source, SAM template, repository configuration, and documentation only.  
**AWS and production access:** Not used. No stack, API, Cognito pool, or production data was queried or changed.

## Readiness summary

The source has a protected Cognito/API design and locally tested backend authorization and DynamoDB transaction behavior. The SAM template can now describe a distinct staging stack: `ApiStageName` and `ApiExecutionRoleName` are parameters, with defaults that retain the existing production names. A staging deployment must override both parameters.

Staging integration is **BLOCKED** until AWS identity, an approved artifact bucket, and a unique Cognito domain prefix are available. The project specifies `http://localhost:5173` as the initial local staging frontend origin; a hosted staging origin still requires approval. The repository's `.env.production` has the AWS data mode and production API URL but no Cognito frontend settings. That file was not changed, and the deployed Cloudflare build environment was not inspected. Do not infer the live site's configuration from the local file.

No staging authentication or live API tests were run. The local Cognito and API tests use mocks; backend tests use a fake DynamoDB implementation.

## Scope and inspected sources

Inspected `template.yaml`, `.env.example`, `.env.production` (only allowed public configuration keys were printed), `.gitignore`, `package.json`, `README.md`, `docs/ARCHITECTURE.md`, `docs/AWS_DEPLOYMENT.md`, `docs/API_REFERENCE.md`, `docs/SECURITY.md`, and `docs/TESTING.md`. No `samconfig.toml` is present.

Inspected backend authorization, router, handler, validation, error responses, audit writer, incident and remediation services, repository transaction code, and fake DynamoDB tests. Inspected frontend data-mode setup, Cognito configuration/client/provider/gate, API adapter, application provider/routing entry points, and the UI cancellation permission helper.

## Source and infrastructure findings

| ID    | Severity      | Finding and evidence                                                                                                                                                                                                                                                       | Status / recommendation                                                                                                                                                                                                                                                                   |
| ----- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P4-01 | Medium        | `.env.production` contains `VITE_DATA_MODE=aws` and the production `VITE_API_BASE_URL`, but no `VITE_AUTH_MODE` or `VITE_COGNITO_*` settings. `AuthProvider` initializes Cognito in AWS mode and `createCognitoConfiguration()` rejects a missing/non-`cognito` auth mode. | **Confirmed local configuration gap; live impact requires Cloudflare build-setting verification.** Keep the production file unchanged. Before an AWS frontend build, provide the actual public Cognito values through the approved production build environment and verify the built app. |
| P4-02 | Medium        | The original template used the global IAM role name `opssentinel-backend-execution-role`, which would collide with a production role when creating a second stack in the same account.                                                                                     | **Remediated in source only.** Added `ApiExecutionRoleName` with the same production default. Staging must set `opssentinel-staging-api-role`. Added `ApiStageName` with default `prod`; staging must set `staging`. No stack was deployed.                                               |
| P4-03 | Medium        | Create services generated new incident/remediation and audit IDs on each HTTP invocation, so repeated HTTP creates could produce duplicates.                                                                                                                               | **Remediated in source with optional `Idempotency-Key`.** Actor- and operation-scoped keys bind to a canonical payload and share a DynamoDB transaction with business/audit writes. Same-key/same-payload replay returns the original response for 24 hours; mismatch is rejected.        |
| P4-04 | Medium        | The DynamoDB table uses on-demand billing and SSE but initially lacked PITR and deletion protection.                                                                                                                                                                       | **Remediated in source for opt-in staging.** `EnableDataProtection=true` enables seven-day PITR and deletion protection. The default remains false to preserve production template behavior. Cloud state remains unverified.                                                              |
| P4-05 | Low           | The template initially had seven-day Lambda log retention and route throttling, but no API Gateway access logs or CloudWatch alarms.                                                                                                                                       | **Remediated in source for opt-in staging.** `EnableMonitoring=true` adds request metadata-only access logs and Lambda error/duration plus API 5xx alarms. Log retention stays seven days by default; staging can set 14 days. No notification actions are configured.                    |
| P4-06 | Medium        | Cognito access tokens use `sessionStorage`, while the installed Amplify Auth OAuth state and PKCE verifier use its internal browser `localStorage` during a redirect. Same-origin script can access browser storage.                                                       | **Confirmed implementation risk, not evidence of an XSS vulnerability.** No supported public storage override was found in the installed Amplify version. Keep dependencies unpatched; review CSP and browser headers at the actual Cloudflare origin and reduce XSS exposure.            |
| P4-07 | Informational | The stylesheet imports fonts from Google Fonts. No `dangerouslySetInnerHTML`, `innerHTML`, `eval`, or dynamic `Function` use was found in the searched frontend sources.                                                                                                   | **Remediated in source configuration.** `public/_headers` allows only the required Google Fonts stylesheet/font hosts in the CSP. The live Cloudflare response header remains unverified.                                                                                                 |
| P4-08 | Low           | `AwsApiService` accepts a Vite-configured API base URL and attaches the Cognito access token to requests.                                                                                                                                                                  | **Remediated in source.** URLs require HTTPS except for localhost development; URL credentials, query strings, and fragments are rejected. The exact expected host is still a deployment configuration responsibility.                                                                    |
| P4-09 | Informational | `npm audit` returned `audit endpoint returned an error`, including with a temporary npm cache; no advisory response was received. The repository has `package-lock.json`. No Python dependency manifest was found; the Lambda runtime supplies `boto3`.                    | **Dependency vulnerability status unknown.** No dependency changes were made. Retry an approved dependency scan when the audit endpoint is reachable and review the runtime-provided boto3 version as part of deployment operations.                                                      |

### Confirmed source controls

- Cognito is configured as an invite-only User Pool with software-token MFA required, a public browser app client (`GenerateSecret: false`), authorization-code OAuth flow, `opssentinel-api/access` scope, and Admin, Responder, and Approver groups. Access tokens are configured for 15 minutes; refresh tokens for 7 days with rotation and a 10-second retry grace period.
- The frontend uses Amplify redirect sign-in with `responseType: code`; Amplify handles PKCE for the authorization-code flow. The User Pool ID, public client ID, domain, redirect URLs, and region are required in AWS mode. Demo mode bypasses Cognito and AWS API requests.
- API Gateway's JWT authorizer uses the stack User Pool issuer and app client audience. The Lambda proxy route requires `opssentinel-api/access`; the API has a default authorizer. CORS allows the `AllowedOrigin` and `LocalDevelopmentOrigin` parameters, methods `GET`, `POST`, `PATCH`, and `OPTIONS`, and headers `Authorization`, `Content-Type`, and `Idempotency-Key`. API Gateway handles configured CORS preflight. Default route throttling is 100 requests/second with burst 50.
- The Lambda builds its principal only from API Gateway's authorizer JWT context and requires a non-empty `sub`, recognized group, and API scope. Backend services enforce roles and responder proposal ownership. There is no `SERVICE_ACTOR` fallback for authenticated actions. No unauthenticated proxy route is defined by the template.
- Request JSON is limited to 64 KiB and route validators reject invalid values and unsupported fields. Error responses omit exception details. Application logs include method, path, status, and server-side exception logs; no access token or request body is explicitly logged.
- The template grants `GetItem`, `PutItem`, and `Query` on the table/index, `TransactWriteItems` on the table, and CloudWatch log stream/event writes on the Lambda log group. It does not grant general AWS resource mutation or remediation-execution permissions.
- DynamoDB uses on-demand billing and SSE. Opt-in `EnableDataProtection=true` enables seven-day PITR and deletion protection; the default omits both to preserve the previous production behavior.
- Opt-in `EnableMonitoring=true` adds access logging and three alarms with standard metrics. The alarms have no notification actions and are not active until the stack is deployed with the parameter enabled.
- Transaction writes use conditional create keys, expected record versions, and an incident existence check for proposal creation. Business state and related audit/timeline records are submitted in one transaction. The template does not change the existing DynamoDB record schema.

AWS's documented HTTP API JWT authorizer validates signature and token claims, checks route scopes when configured, and passes validated claims to the integration. Its claim pass-through preserves JSON types; Cognito documents `cognito:groups` as an array. This matches the current backend parser's list/tuple expectation. See [HTTP API JWT authorizers](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html), [passing claims to an API Gateway integration](https://docs.aws.amazon.com/apigateway/latest/developerguide/rest-api-jwt-authorizer-claims.html), and [Cognito access-token claims](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-access-token.html). This documentation review is not a deployed integration test.

### Deployment facts that source inspection cannot confirm

The template is not proof of deployed settings. Staging or approved operator inspection must verify the actual JWT issuer/audience/scope, route authorizer coverage, Lambda resource policy and invoke source ARN, role trust and attached policies, CORS and throttle settings, table encryption/PITR/deletion protection, log retention/access logging/alarms, and absence of additional unauthenticated routes or direct Lambda invocation paths. Deployment caller permissions and `iam:PassRole` restrictions are not represented in this repository.

## Staging resource isolation assessment

The template creates a new User Pool, app client, Cognito domain, HTTP API, Lambda function, DynamoDB table, IAM role, and Lambda log group per stack. User Pool/function/table/log-group names derive from `AWS::StackName`; the API is a newly created resource. The Cognito domain prefix must be unique and is supplied as a parameter. There are no hardcoded production API/table references in the template.

Two names needed explicit staging values. The template now accepts `ApiExecutionRoleName` and `ApiStageName`; their defaults remain `opssentinel-backend-execution-role` and `prod`. The staging command below overrides them. The artifact bucket is external to the stack and must be an approved bucket in `ap-south-1`; it is not safe to assume the documented production artifact bucket is available or approved for staging.

Data protection and monitoring are opt-in parameters so template defaults do not alter the current production behavior. The staging command must enable both and choose a log retention period. Review the staging change set for table updates and log/alarm additions before approval. The API route's generated Lambda permission should be checked in the staging stack after deployment.

## Staging configuration checklist

| Setting                               | Required staging value                                             | State                                                                             |
| ------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| Stack name                            | `opssentinel-staging`                                              | Proposed                                                                          |
| Region                                | `ap-south-1`                                                       | Known from project instructions                                                   |
| API stage                             | `staging`                                                          | Supported by new `ApiStageName` parameter                                         |
| Lambda role name                      | `opssentinel-staging-api-role`                                     | Supported by new `ApiExecutionRoleName` parameter                                 |
| DynamoDB PITR and deletion protection | Enabled                                                            | Set `EnableDataProtection=true`; seven-day recovery period                        |
| Access logs and alarms                | Enabled                                                            | Set `EnableMonitoring=true`; no alarm actions until separately configured         |
| Log retention                         | 14 days                                                            | Set `LogRetentionDays=14`; default remains seven days                             |
| Cognito domain prefix                 | Unique unused prefix in `ap-south-1`                               | Must be chosen/verified before deployment                                         |
| Staging frontend origin               | `http://localhost:5173` (initial local setup)                      | Provided by project instructions; use an approved HTTPS origin for hosted staging |
| Sign-in callback                      | `http://localhost:5173/auth/callback`                              | Must match local frontend settings exactly                                        |
| Sign-out callback                     | `http://localhost:5173/`                                           | Must match local frontend settings exactly                                        |
| User Pool ID / App Client ID          | CloudFormation stack outputs                                       | Available only after approved staging deployment                                  |
| Resource server / scope               | `opssentinel-api` / `access` (full scope `opssentinel-api/access`) | Defined in template                                                               |
| Staging API URL                       | `ApiBaseUrl` stack output                                          | Available only after deployment; do not copy the production API URL               |
| SAM artifact bucket                   | Approved staging-capable bucket in `ap-south-1`                    | Not verified/provided                                                             |

Use this empty build-environment example only after the staging stack outputs and frontend origin are available. It contains no fabricated resource IDs:

```dotenv
VITE_DATA_MODE=aws
VITE_API_BASE_URL=
VITE_AUTH_MODE=cognito
VITE_COGNITO_USER_POOL_ID=
VITE_COGNITO_CLIENT_ID=
VITE_COGNITO_DOMAIN=
VITE_COGNITO_REDIRECT_SIGN_IN=
VITE_COGNITO_REDIRECT_SIGN_OUT=
VITE_COGNITO_REGION=ap-south-1
```

All `VITE_*` settings are public build configuration and must not contain credentials or client secrets. Keep this staging example separate from `.env.production`.

## Proposed staging deployment command — not executed

Replace the artifact bucket and Cognito domain prefix only after they are approved and verified. The project specifies localhost as the initial staging origin. Build and review the template first. The command intentionally has no `--no-confirm-changeset` flag so a future operator can review the CloudFormation change set.

```powershell
$buildDirectory = Join-Path $env:TEMP "opssentinel-staging-build"
sam build --template-file template.yaml --build-dir $buildDirectory

sam deploy `
  --template-file (Join-Path $buildDirectory "template.yaml") `
  --stack-name opssentinel-staging `
  --region ap-south-1 `
  --s3-bucket <approved-staging-artifact-bucket> `
  --capabilities CAPABILITY_NAMED_IAM `
  --parameter-overrides `
    ParameterKey=ApiStageName,ParameterValue=staging `
    ParameterKey=ApiExecutionRoleName,ParameterValue=opssentinel-staging-api-role `
    ParameterKey=EnableDataProtection,ParameterValue=true `
    ParameterKey=EnableMonitoring,ParameterValue=true `
    ParameterKey=LogRetentionDays,ParameterValue=14 `
    ParameterKey=AllowedOrigin,ParameterValue=https://opssentinel.mohasinkhan9825.workers.dev `
    ParameterKey=LocalDevelopmentOrigin,ParameterValue=http://localhost:5173 `
    ParameterKey=CognitoDomainPrefix,ParameterValue=<unique-staging-domain-prefix> `
    ParameterKey=CognitoCallbackUrls,ParameterValue=http://localhost:5173/auth/callback `
    ParameterKey=CognitoLogoutUrls,ParameterValue=http://localhost:5173/
```

This is a proposal only. No SAM deployment or AWS mutation was performed.

## Authentication test matrix

The following are **real staging checks**. All are **BLOCKED** until the isolated stack and test users are provisioned. Never print or record token contents; capture only status codes, sanitized messages, and pass/fail.

| Test                               | Staging outcome | Safe expected result                                                    |
| ---------------------------------- | --------------- | ----------------------------------------------------------------------- |
| Successful Cognito login           | BLOCKED         | Redirect flow completes and the application role is loaded              |
| Authorization Code + PKCE callback | BLOCKED         | Callback completes without exposing code/verifier in logs or report     |
| Session restoration after refresh  | BLOCKED         | Existing session is restored or a clean sign-in state is shown          |
| Access-token refresh               | BLOCKED         | Amplify refreshes a valid session; no token contents are recorded       |
| Logout                             | BLOCKED         | Local session is cleared and configured Cognito logout redirect is used |
| Expired access token               | BLOCKED         | API rejects expired token; UI requests sign-in again                    |
| Invalid access token               | BLOCKED         | API Gateway rejects request with `401`                                  |
| Missing access token               | BLOCKED         | API Gateway rejects request with `401`                                  |
| Incorrect issuer                   | BLOCKED         | API Gateway rejects token with `401`                                    |
| Incorrect audience                 | BLOCKED         | API Gateway rejects token with `401`                                    |
| Missing required scope             | BLOCKED         | Gateway/backend denies request (`403` where forwarded to backend)       |
| User without recognized group      | BLOCKED         | Backend denies request with `403`                                       |

Local mocked tests **PASS** for Cognito setup/login/callback/logout flow shape, group-to-role union, missing authorizer claims/subject/scope, and unknown group handling. These do not validate JWT signatures, issuer, audience, expiration, refresh against Cognito, or deployed API Gateway behavior.

## Authorization matrix

Source behavior is backend-authoritative. Local tests use mocked claims and storage, not real Cognito users. Staging calls for every cell remain **BLOCKED**.

| Operation                  | ADMIN       | RESPONDER   | APPROVER    | Combined-role notes                                                                                  |
| -------------------------- | ----------- | ----------- | ----------- | ---------------------------------------------------------------------------------------------------- |
| Read incidents             | All         | All         | Linked only | Roles are unioned; approver-only filtering remains backend-side                                      |
| Create incident            | Yes         | Yes         | No          | ADMIN/RESPONDER intersection check                                                                   |
| Update incident status     | Yes         | Yes         | No          | ADMIN/RESPONDER intersection check                                                                   |
| Read remediation proposals | All         | Own         | All         | Responder ownership compares verified subject with `requestedBy`                                     |
| Create proposal            | Yes         | Yes         | No          | ADMIN/RESPONDER intersection check                                                                   |
| Approve proposal           | Yes         | No          | Yes         | ADMIN/APPROVER intersection check                                                                    |
| Reject proposal            | Yes         | No          | Yes         | ADMIN/APPROVER intersection check                                                                    |
| Cancel proposal            | Any pending | Own pending | No          | ADMIN has global pending cancellation; Responder ownership still required for non-Admin combinations |
| Read audit history         | Yes         | No          | No          | ADMIN only                                                                                           |

Local role and ownership tests **PASS** for the existing mocked suite. Staging must additionally change a responder-owned proposal ID manually and confirm another responder receives `403`; a hidden UI control is not evidence of authorization.

## Atomic transaction test results

| Scenario                                          | Local mocked result                                                   | Real staging result |
| ------------------------------------------------- | --------------------------------------------------------------------- | ------------------- |
| Incident creation transaction failure             | PASS — no partial incident/event/audit writes                         | BLOCKED             |
| Incident status update transaction failure        | PASS — no partial incident/timeline/audit update                      | BLOCKED             |
| Remediation proposal creation transaction failure | PASS — no partial proposal/audit write                                | BLOCKED             |
| Approval transaction failure                      | PASS — no partial proposal/incident/audit update                      | BLOCKED             |
| Rejection transaction failure                     | PASS — no partial proposal/incident/audit update                      | BLOCKED             |
| Cancellation transaction failure                  | PASS — no partial proposal/incident/audit update                      | BLOCKED             |
| Conditional/version conflict                      | PASS — stale update is rejected and audit is not written              | BLOCKED             |
| Actor identity                                    | PASS — new audit actor and decision actor remain the verified subject | BLOCKED             |
| Replay with the same transaction token            | PASS — no duplicate audit entry in the fake transaction test          | BLOCKED             |
| Same idempotency key and payload                  | PASS — original result returned with no duplicate records or audit    | BLOCKED             |
| Key payload mismatch / actor scope                | PASS — conflict and actor isolation are enforced                      | BLOCKED             |
| Expired key reuse and failed transaction retry    | PASS — key can be reused; no partial records are retained             | BLOCKED             |

The fake table applies operations atomically after checking conditions. It does not prove AWS transaction behavior or IAM enforcement. Cross-request idempotency is covered by local service tests, but has not been verified against DynamoDB in staging.

## Safe staging security validation plan

All items below are **BLOCKED** as real staging tests. Run only after explicit approval, only against the isolated staging API, and with low request volume:

- Missing/invalid/expired JWT, missing scope, and unauthorized role.
- Cross-user proposal lookup and cancellation by manually changing the ID.
- Invalid JSON, invalid field values, unexpected fields, and one bounded over-limit payload to confirm the 64 KiB application limit.
- CORS preflight from the configured staging origin and a browser request from a controlled unapproved origin.
- Throttling with a small controlled request sequence; do not load-test.
- Review sanitized CloudWatch logs for absence of tokens and request bodies.
- Confirm the Lambda role can perform only required table operations and cannot change infrastructure; confirm the API Gateway invoke permission scope.
- Verify the stack's table encryption, backups/deletion protection, log retention/access logs, alarms, and actual route authorizers.

## Local verification and execution status

| Check                                 | Result                                                                             |
| ------------------------------------- | ---------------------------------------------------------------------------------- |
| Backend unit tests                    | PASS — 49 tests                                                                    |
| Backend compile                       | PASS — `python -m compileall backend`                                              |
| Frontend mocked tests                 | PASS — 21 tests                                                                    |
| Frontend build                        | PASS — `npm.cmd run build`                                                         |
| Format check                          | PASS — `npm.cmd run format:check`                                                  |
| SAM lint validation                   | PASS — `sam validate --lint --template-file template.yaml`                         |
| SAM build                             | PASS — `sam build --template-file template.yaml --build-dir <temporary-directory>` |
| npm advisory audit                    | BLOCKED — audit endpoint returned an error; no advisory response was received      |
| Real Cognito/API/DynamoDB integration | NOT RUN — no staging resources or approved configuration                           |
| Production verification               | NOT RUN — production API and frontend were not contacted                           |
| Deployment/resource creation          | NOT RUN                                                                            |

Local tests distinguish mocked authentication from real integration. SAM validation/build are local template checks. None proves the deployed AWS resources match this source.

## Remaining blockers and next actions

1. Approve/provision the separate staging stack only after reviewing the proposed change set and confirming the account/region. Obtain an approved artifact bucket and unique Cognito domain prefix.
2. Use `http://localhost:5173` consistently for initial local staging API CORS, Cognito callback/logout parameters, and frontend build settings; approve matching values before using a hosted staging origin.
3. After deployment, record non-secret stack outputs (API URL, User Pool ID, app client ID, domain) in the approved deployment environment, then execute the staging matrices above without displaying tokens.
4. Verify production Cloudflare build variables separately. The repository's `.env.production` alone is incomplete for the current Cognito-authenticated AWS frontend, but the actual hosted build settings were not queried.
5. Verify idempotency behavior against DynamoDB in staging, including same-key replay, payload mismatch, actor isolation, expiration, and transaction failure.
6. Review PITR/deletion protection, API access logging/alarms, CSP/security headers, and dependency advisories before production use.

No production readiness or production security claim is made by this report.

## Phase 5 — Final staging deployment preparation

**Deployment decision: BLOCKED.** This phase performed local checks and a read-only AWS identity check only. No deployment or AWS resource mutation was run.

| Check                      | Result                                                                                                                                                                                                                                                                                                                                               |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AWS identity               | **BLOCKED** — `aws sts get-caller-identity` failed because no AWS credential provider is available. Identity output was suppressed; no credentials were displayed.                                                                                                                                                                                   |
| SAM validation             | **PASS** — `sam validate --lint --template-file template.yaml`                                                                                                                                                                                                                                                                                       |
| SAM build                  | **PASS** — `sam build --template-file template.yaml --build-dir <temporary-directory>`                                                                                                                                                                                                                                                               |
| Git branch                 | `main`                                                                                                                                                                                                                                                                                                                                               |
| Git working tree           | **DIRTY** — 39 tracked files changed, 28 untracked files, and 0 staged changes. This includes existing user work; review it before any deployment.                                                                                                                                                                                                   |
| Staging resource isolation | **PASS by template inspection** — the template creates Cognito, API Gateway, Lambda, DynamoDB, IAM, and CloudWatch log resources for the stack. Staging must override `ApiExecutionRoleName=opssentinel-staging-api-role` and `ApiStageName=staging`; defaults remain the production role name and `prod`. The Cognito domain prefix must be unique. |
| Staging artifact bucket    | **NOT VERIFIED** — no staging bucket name is configured or supplied. The documented artifact bucket is for the existing deployment and was not queried. No bucket was created.                                                                                                                                                                       |

### Configuration required before deployment

Deployment arguments and template parameters:

- Stack name: `opssentinel-staging` (proposed), region: `ap-south-1`.
- An approved artifact bucket name in `ap-south-1` for `--s3-bucket`.
- `ApiStageName=staging` and `ApiExecutionRoleName=opssentinel-staging-api-role` to avoid the production-preserving defaults.
- `EnableDataProtection=true`, `EnableMonitoring=true`, and `LogRetentionDays=14` for staging PITR/deletion protection, access logs/alarms, and 14-day log retention.
- `AllowedOrigin=https://opssentinel.mohasinkhan9825.workers.dev`, `LocalDevelopmentOrigin=http://localhost:5173`, `CognitoCallbackUrls=http://localhost:5173/auth/callback`, and `CognitoLogoutUrls=http://localhost:5173/` for the staging frontend origins.
- A unique `CognitoDomainPrefix` and approved artifact bucket remain unknown and must be supplied and verified before deployment. Use an approved HTTPS origin instead if the staging frontend is hosted.
- `CAPABILITY_NAMED_IAM` is required for the named execution role.

The User Pool ID, App Client ID, hosted UI URL, and API URL are stack outputs and cannot be supplied until after an approved deployment. The staging frontend build will then need the actual output values for `VITE_COGNITO_USER_POOL_ID`, `VITE_COGNITO_CLIENT_ID`, `VITE_COGNITO_DOMAIN`, and `VITE_API_BASE_URL`, plus `VITE_DATA_MODE=aws`, `VITE_AUTH_MODE=cognito`, `VITE_COGNITO_REGION=ap-south-1`, and exact `VITE_COGNITO_REDIRECT_SIGN_IN` / `VITE_COGNITO_REDIRECT_SIGN_OUT` URLs. These are public build settings, not secrets. No production frontend configuration was changed.

### Exact proposed command — not executed

Replace the angle-bracket placeholders with approved values. The actual SAM parameter names below match `template.yaml`.

```powershell
$buildDirectory = Join-Path $env:TEMP "opssentinel-staging-build"
sam build --template-file template.yaml --build-dir $buildDirectory

sam deploy `
  --template-file (Join-Path $buildDirectory "template.yaml") `
  --stack-name opssentinel-staging `
  --region ap-south-1 `
  --s3-bucket <approved-staging-artifact-bucket> `
  --capabilities CAPABILITY_NAMED_IAM `
  --parameter-overrides `
    ParameterKey=ApiStageName,ParameterValue=staging `
    ParameterKey=ApiExecutionRoleName,ParameterValue=opssentinel-staging-api-role `
    ParameterKey=EnableDataProtection,ParameterValue=true `
    ParameterKey=EnableMonitoring,ParameterValue=true `
    ParameterKey=LogRetentionDays,ParameterValue=14 `
    ParameterKey=AllowedOrigin,ParameterValue=https://opssentinel.mohasinkhan9825.workers.dev `
    ParameterKey=LocalDevelopmentOrigin,ParameterValue=http://localhost:5173 `
    ParameterKey=CognitoDomainPrefix,ParameterValue=<unique-staging-domain-prefix> `
    ParameterKey=CognitoCallbackUrls,ParameterValue=http://localhost:5173/auth/callback `
    ParameterKey=CognitoLogoutUrls,ParameterValue=http://localhost:5173/
```

**Stop point:** do not run the command until AWS identity is configured, all staging placeholders are resolved, the dirty Git tree is reviewed, and deployment is explicitly approved. Production API, stack, table, Cognito resources, and frontend configuration were not touched.
