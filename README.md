# OpsSentinel

OpsSentinel is an operations console for engineer-reported incidents, investigation context, remediation proposals, human approval decisions, and audit history. It offers a browser-local demo workspace and an AWS API mode. The demo and AWS data paths are separate.

**Current AWS staging API:** `https://rlop7mbb6a.execute-api.ap-south-1.amazonaws.com/staging`  
**Live application URL:** [opssentinel.mohasinkhan9825.workers.dev](https://opssentinel.mohasinkhan9825.workers.dev/)  
**Repository:** [Mohasin-Khan645/OpsSentinel](https://github.com/Mohasin-Khan645/OpsSentinel)

> **Staging blocker:** Incident creation has a confirmed unresolved DynamoDB failure. A live `POST /incidents` returned HTTP 500; CloudWatch reported `Type mismatch for key pk expected: S actual: M` during `TransactWriteItems`. Do not treat staging incident persistence as working until a deployed fix is verified with a real create, retrieve, and DynamoDB read.

## 1. Project overview

OpsSentinel brings incident records, investigation notes, proposed responses, review decisions, and audit records into one interface. Incidents are submitted by people; the application does not detect incidents from production systems. Remediation approval records a decision and does not run infrastructure actions.

The application can run in:

- **Demo mode:** deterministic sample data and browser-local state.
- **AWS mode:** Cognito sign-in and API requests to the configured AWS backend.

## 2. Problem statement

Operational response work can be spread across separate dashboards and records. OpsSentinel provides a focused place to record a report, follow status changes, associate a proposed response, and review who made supported decisions. It currently depends on user-entered records and does not connect to an observability or resource-inventory feed.

## 3. Project objectives

- Keep incident summaries, status, timeline, and investigation context together.
- Make proposed remediation review and approval boundaries visible.
- Record supported API operations in an audit history.
- Provide a demo that is clearly separate from AWS-backed records.
- Enforce authentication, scope, role, and record-access checks in the backend for AWS requests.

## 4. Key features and implementation status

| Feature                                              | Status                                                           | Boundary                                                                            |
| ---------------------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Dashboard and operational pages                      | Implemented                                                      | Demo summaries are sample data; AWS views depend on API records.                    |
| Incident reporting, detail, and status workflow      | Implemented in source; staging write is blocked                  | The latest staging create returned the DynamoDB key-type error above.               |
| Remediation proposals and decisions                  | Implemented in source; staging integration requires verification | Approval/rejection/cancellation records decisions only.                             |
| Audit records                                        | Implemented for supported backend writes                         | New AWS audit actors come from the verified Cognito subject.                        |
| Demo mode                                            | Implemented                                                      | Local sample records do not call the AWS API.                                       |
| Cognito AWS mode                                     | Implemented in source                                            | Must be tested against the deployed user pool and protected API.                    |
| Infrastructure/resource inventory                    | Partial                                                          | API can list resource records, but no discovery or ingestion writer is implemented. |
| Event stream                                         | Partial                                                          | AWS API returns application-created event records, not CloudWatch events.           |
| Recovery history                                     | Partial                                                          | A read route exists; no recovery writer or verifier is implemented.                 |
| Telemetry ingestion and automatic incident detection | Not implemented                                                  | No monitoring feed or automatic detector is present.                                |
| Infrastructure remediation execution                 | Not implemented                                                  | No executor or AWS mutation permission is present.                                  |

## 5. System architecture

The frontend chooses one service adapter from the configured data mode. AWS requests pass through Cognito and API Gateway before Lambda applies application authorization and calls the DynamoDB repository. Demo operations stay in the browser.

## 6. Architecture diagram

```mermaid
flowchart LR
    Browser[React browser application]
    Browser -->|demo mode| Demo[Demo service]
    Demo --> Seed[Seeded sample data]
    Demo --> LocalStorage[(Browser localStorage)]

    Browser -->|AWS mode| Cognito[Amazon Cognito Hosted UI]
    Cognito -->|Authorization Code with PKCE| Browser
    Browser -->|Bearer access token| API[API Gateway HTTP API]
    API -->|Verified JWT claims and scope| Lambda[AWS Lambda]
    Lambda --> Authz[Backend role and access checks]
    Authz --> Router[Request validation and routing]
    Router --> Incident[Incident service]
    Router --> Remediation[Remediation service]
    Incident --> Repository[DynamoDB repository]
    Remediation --> Repository
    Repository --> Table[(Single-table DynamoDB)]
    Incident --> Audit[Audit records]
    Remediation --> Audit
    Audit --> Repository
    Lambda --> Logs[CloudWatch Logs]
```

## 7. Technology stack

- **Frontend:** React 18, TypeScript, Vite, React Router, Tailwind CSS, Recharts, Lucide React, and Zod.
- **AWS authentication:** Amazon Cognito User Pool, Hosted UI, and AWS Amplify Auth v6.
- **API:** API Gateway HTTP API, JWT authorizer, and Python 3.13 Lambda.
- **Persistence:** DynamoDB with a single-table layout and `EntityTimeIndex`.
- **Infrastructure as code:** AWS SAM / CloudFormation.
- **Static hosting:** Cloudflare Workers Static Assets using Wrangler configuration.
- **Tests:** Node’s built-in test runner and Python `unittest`.

Dependency declarations are in `package.json` and `package-lock.json`. No `requirements.txt` is present; the Lambda runtime provides boto3.

## 8. AWS services and responsibilities

| AWS service/resource                          | Responsibility                                                                    | Current verification boundary                                                                                              |
| --------------------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Cognito User Pool, app client, domain, groups | Browser identity, Hosted UI, MFA and role-group claims                            | Defined in `template.yaml`; deployed settings must be checked in AWS.                                                      |
| API Gateway HTTP API                          | Routes requests, checks JWT issuer/audience/scope, and applies CORS               | Staging API ID is `rlop7mbb6a`, region `ap-south-1`, stage `staging`; verify live route settings before relying on source. |
| Lambda `opssentinel-staging-api`              | Request parsing, validation, authorization, workflow logic, and persistence calls | The latest known incident transaction fails with a DynamoDB key-type error.                                                |
| DynamoDB `opssentinel-staging-records`        | Stores application records                                                        | Incident create persistence is not currently verified; no live success should be inferred.                                 |
| IAM execution role                            | Grants the Lambda access to the application table/index and logs                  | The role has no remediation-execution permission in the template.                                                          |
| CloudWatch Logs and optional alarms           | Lambda/API diagnostics and operational signals                                    | Alarm and access-log resources are template-configurable; confirm deployed state.                                          |

`template.yaml` defaults the API stage and execution-role name to production-preserving values. A separate staging deployment must use the staging stack and explicit staging values. Deletion protection, point-in-time recovery, access logs, and alarms are opt-in template settings; their presence in source does not prove they are enabled in AWS.

## 9. Frontend architecture

`src/main.tsx` initializes the React router and authentication providers. `AuthProvider` selects local demo authentication or Cognito based on the configured data mode. `AuthGate` prevents the workspace from rendering until authentication is resolved. `OpsProvider` builds the shared operations service.

- `src/services/demoRepository.ts` supplies seeded records and browser-local demo mutations.
- `src/services/awsApiService.ts` calls the configured API, attaches the Cognito access token, handles API errors, and refreshes the in-memory view after writes.
- `src/features/` contains the dashboard, infrastructure, incident list/detail, event, remediation, recovery, audit, settings, and profile pages.
- `src/app/navigationAccess.ts` applies frontend page visibility. Backend checks remain authoritative.

The current Cognito frontend role mapping recognizes `OpsSentinel-Admin` as `ADMIN`. Registered local demo accounts have no privileged role. Demo UI visibility does not authorize AWS API operations.

## 10. Backend architecture

`backend/app.py` is the Lambda entry point and error boundary. It handles preflight early, parses the API Gateway HTTP API v2 request, extracts the verified authorizer principal, and dispatches to `backend/router.py`.

- `backend/authorization.py` requires a subject, the `opssentinel-api/access` scope, and a recognized Cognito group.
- `backend/validation.py` checks body size, object shape, allowed fields, string limits, and choice values.
- `backend/services/incidents.py` implements incident creation, lookup, and status transitions.
- `backend/services/remediations.py` implements proposal visibility and human decisions.
- `backend/audit.py` builds server-authored audit records.
- `backend/repository.py` implements DynamoDB reads, conditional writes, and transactions.
- `backend/idempotency.py` binds optional create-request keys to an actor, operation, and request payload.

Unexpected server errors return a generic API error; detailed failures remain server-side. The unresolved DynamoDB incident error is an actual integration failure, not a frontend validation result.

## 11. Database design and data flow

The template defines a single DynamoDB table with string partition and sort keys, `pk` and `sk`. Application items use a key pattern of `TYPE#identifier` and `RECORD`. The `EntityTimeIndex` uses `gsi1pk` for entity type and `gsi1sk` for a timestamp/identifier ordering. Stored items also contain a version and a nested `record` document; idempotency records can include an expiry attribute.

Supported writes are intended to use conditional DynamoDB transactions so the main record and associated event, timeline, idempotency, or audit writes commit together. This keeps application changes atomic when DynamoDB accepts the request.

**Current production/staging limitation:** the latest reported incident transaction was rejected because DynamoDB received a Map for `pk` where the table requires a String. The precise source and successful deployed repair are not established by this documentation task. Incident creation, retrieval, related event/audit writes, and status updates must be reverified after a fix is deployed.

The table uses on-demand billing and server-side encryption in the template. PITR and deletion protection can be enabled for staging by parameters; verify the deployed table before relying on them.

## 12. Authentication and role-based authorization

### AWS mode

The browser uses Cognito Authorization Code flow with PKCE. Amplify restores or refreshes the session and the API adapter sends the access token in the `Authorization: Bearer` header. API Gateway validates the token and configured scope; Lambda reads verified claims supplied by API Gateway and enforces application roles.

The required API scope is `opssentinel-api/access`. The backend supports these Cognito groups:

- `OpsSentinel-Admin` → `ADMIN`
- `OpsSentinel-Responder` → `RESPONDER`
- `OpsSentinel-Approver` → `APPROVER`

The current frontend role mapping is Admin-only. A group assignment or role shown in the UI must not be treated as proof that a live AWS request is authorized.

Backend permissions are:

| Role      | Allowed operations                                                                                                               |
| --------- | -------------------------------------------------------------------------------------------------------------------------------- |
| ADMIN     | Supported incident and remediation operations, all proposal decisions, and audit history.                                        |
| RESPONDER | Create/read incidents, change allowed incident statuses, create proposals, read own proposals, and cancel own pending proposals. |
| APPROVER  | Read proposals and linked incidents; approve or reject pending proposals. Cannot modify incidents or cancel proposals.           |

### Demo mode

The challenge Admin account is configured by `VITE_DEMO_ADMIN_NAME`, `VITE_DEMO_ADMIN_EMAIL`, and `VITE_DEMO_ADMIN_PASSWORD`. These are Vite variables and therefore become public in a built client bundle. Use only non-sensitive demo values; this is not production authentication.

New demo registrations are stored in browser `localStorage` with salted PBKDF2 password hashes. Accounts and sessions are local to that browser and do not synchronize between devices. Registered demo users do not receive ADMIN, RESPONDER, or APPROVER privileges. A local demo session is not a Cognito token and cannot authorize AWS API requests.

## 13. API endpoints and descriptions

Base URL for the known staging API: `https://rlop7mbb6a.execute-api.ap-south-1.amazonaws.com/staging`.

Except for CORS preflight, application routes require a valid Cognito access token and backend authorization. `/health` is protected too.

| Method        | Path                         | Description                                                                         |
| ------------- | ---------------------------- | ----------------------------------------------------------------------------------- |
| `OPTIONS`     | `/{proxy+}`                  | CORS preflight; expected to return a successful 2xx response without a JWT.         |
| `GET`         | `/health`                    | Checks whether the configured DynamoDB table can be read; not telemetry monitoring. |
| `GET`, `POST` | `/incidents`                 | List visible incidents or submit an engineer-reported incident.                     |
| `GET`         | `/incidents/{id}`            | Retrieve an incident and its timeline when permitted.                               |
| `PATCH`       | `/incidents/{id}/status`     | Request an allowed incident status transition.                                      |
| `GET`         | `/resources`                 | Read resource records; no discovery or create endpoint exists.                      |
| `GET`         | `/events`                    | Read application event records, including incident-report events.                   |
| `GET`         | `/recovery`                  | Read recovery records; no recovery writer exists.                                   |
| `GET`         | `/remediations`              | List proposals visible to the current role.                                         |
| `GET`         | `/remediations/{id}`         | Retrieve an accessible proposal.                                                    |
| `POST`        | `/remediations`              | Submit a proposal for review.                                                       |
| `POST`        | `/remediations/{id}/approve` | Record an approval decision; does not execute a change.                             |
| `POST`        | `/remediations/{id}/reject`  | Record a rejection and reason.                                                      |
| `POST`        | `/remediations/{id}/cancel`  | Cancel a pending proposal when permitted.                                           |
| `GET`         | `/audit`                     | Read up to 200 audit entries; ADMIN only.                                           |

Successful JSON responses use a `data` envelope. Errors use an `error` object with a stable code and message. Common error statuses are 400 (validation), 401 (missing/invalid authentication), 403 (scope/role/access denied), 404 (missing route or record), 409 (state/conditional conflict), 500 (unexpected server error), and 503 (configuration or dependency unavailable). API Gateway may return 429 when throttling applies.

Request bodies are limited to 64 KiB. Unknown fields are rejected. Collection routes do not currently support pagination; the usual maximum is 500 records and audit is limited to 200. `GET /health` checks DynamoDB reachability, not application telemetry.

### Create incident: `POST /incidents`

The JSON body must contain exactly these fields:

| Field         | Type and constraint                         |
| ------------- | ------------------------------------------- |
| `title`       | String, 5–120 characters after trimming.    |
| `description` | String, 12–2,000 characters after trimming. |
| `severity`    | `Critical`, `Warning`, or `Info`.           |
| `category`    | String, 1–60 characters after trimming.     |
| `resourceId`  | String, 1–160 characters after trimming.    |
| `environment` | String, 1–60 characters after trimming.     |

Example request:

```json
{
  "title": "Queue processing delay",
  "description": "The worker queue is processing messages more slowly than expected.",
  "severity": "Warning",
  "category": "Processing",
  "resourceId": "worker-01",
  "environment": "Staging"
}
```

The intended response is HTTP 201 with the incident under `data`. The server sets the initial status to `Open`, assigns an ID and timestamps, creates initial timeline context, and submits related event/audit records with the incident transaction. The current DynamoDB failure means this intended response/persistence path is not passing staging end-to-end verification.

`PATCH /incidents/{id}/status` accepts `{"status":"Investigating"}`. Supported statuses are `Open`, `Investigating`, `Mitigated`, `Resolved`, and `False Positive`; a status must also be a valid transition from the current state.

### Create a remediation proposal: `POST /remediations`

The JSON body must contain `incidentId` (1–100 characters), `resourceId` (1–160), `action` (1–120), `risk` (`Low`, `Medium`, or `High`), `reason` (8–1,000), `expected` (1–1,000), `prerequisites` (up to 12 non-empty strings of at most 300 characters each), and `rollback` (1–1,000). Strings are trimmed before length checks. A proposal must reference an existing incident and starts as `Pending approval`.

`POST /remediations/{id}/reject` accepts a `reason` string of 8–1,000 characters. Approve and cancel routes do not require a JSON body.

### Idempotency

Incident and remediation create requests may include `Idempotency-Key` with 1–128 letters, digits, periods, underscores, tildes, or hyphens. Keys are scoped to actor and operation. Reusing a key with the same body within 24 hours returns the original result; reusing it with a different body is a conflict. Clients should keep the key when retrying an outcome-unknown create request.

## 14. Incident management workflow

1. An authorized Admin or Responder submits title, description, severity, category, resource ID, and environment.
2. The backend validates the request and constructs an `Open` incident with an initial timeline entry.
3. A successful transaction is intended to write the incident, an application event, and an audit entry together.
4. Admins and Responders can read incidents and request allowed status transitions. Approvers can read incidents linked to proposals.
5. Each accepted status change appends timeline context and an audit record.

The workflow is engineer-driven. No automatic detection, root-cause model, or real telemetry enrichment is implemented. In AWS staging, incident creation is currently blocked by the confirmed DynamoDB failure documented above.

## 15. Remediation approval workflow

An Admin or Responder can submit a proposal tied to an existing incident. The proposal includes an action description, risk, reason, expected outcome, prerequisites, and rollback notes. It begins as pending approval.

Admins and Approvers can approve or reject pending proposals. Admins can cancel any pending proposal; Responders can cancel proposals they submitted. Decisions update the record and audit history. Role and ownership checks run in the backend.

Approval is a human decision record only. The Lambda role and application have no remediation executor that changes AWS resources. Recovery completion is not automatically verified.

## 16. Audit logging

The backend creates audit entries for supported incident and remediation operations. Entries include a generated ID, timestamp, verified actor subject, action, resource, optional incident ID, and result. Callers cannot provide the actor in a request body. Historical actor values are not rewritten.

`GET /audit` is restricted to Admin. Transaction-backed audit writes are intended to stay atomic with the associated application mutation. Because incident creation currently fails in staging, its associated audit write must not be assumed to have occurred.

## 17. Project directory structure

```text
OpsSentinel/
├── backend/
│   ├── services/                 # Incident and remediation rules
│   ├── tests/                    # Python unittest suite and DynamoDB test double
│   ├── app.py                    # Lambda entry point and error boundary
│   ├── authorization.py          # Verified principal and role checks
│   ├── router.py                 # HTTP API request parsing and routing
│   ├── repository.py             # DynamoDB access and transactions
│   ├── validation.py             # Request validation
│   ├── audit.py                  # Server-authored audit records
│   └── idempotency.py            # Create-request retry handling
├── src/
│   ├── app/                      # Shell, routes, provider, page access
│   ├── auth/                     # Cognito and local demo authentication
│   ├── components/ui/            # Shared components
│   ├── config/                   # Data-mode and hosting-security checks
│   ├── data/                     # Seed data
│   ├── features/                 # Dashboard and operational pages
│   ├── services/                 # Demo and AWS API adapters
│   └── types/                    # Frontend data models
├── public/_headers               # Cloudflare static response headers/CSP
├── template.yaml                 # AWS SAM / CloudFormation template
├── wrangler.json                 # Cloudflare Workers Static Assets config
├── package.json                  # Frontend scripts and dependencies
└── package-lock.json             # Locked frontend dependency tree
```

## 18. Prerequisites and installation

For local frontend work:

- Node.js and npm supported by the locked Vite/TypeScript toolchain.
- Python 3.13 for the Lambda runtime and backend checks.
- AWS SAM CLI for template validation/build.
- AWS CLI and an approved identity only for AWS inspection/deployment.
- Wrangler and an authenticated Cloudflare account only for Worker deployment.

Install frontend dependencies from the repository root:

```powershell
npm.cmd ci
```

Do not put AWS credentials, Cognito secrets, or real passwords in frontend configuration.

## 19. Environment variables and configuration

Vite variables are public build-time configuration. Never put credentials, JWTs, client secrets, or real user passwords in any `VITE_*` variable.

### Frontend variables

| Variable                         | Purpose                                                            |
| -------------------------------- | ------------------------------------------------------------------ |
| `VITE_DATA_MODE`                 | Selects `demo` or `aws`; invalid values fail visibly.              |
| `VITE_API_BASE_URL`              | AWS API base URL, without a trailing slash.                        |
| `VITE_AUTH_MODE`                 | Set to `cognito` for AWS mode.                                     |
| `VITE_COGNITO_USER_POOL_ID`      | Public Cognito pool ID.                                            |
| `VITE_COGNITO_CLIENT_ID`         | Public browser app-client ID.                                      |
| `VITE_COGNITO_DOMAIN`            | Cognito Hosted UI domain.                                          |
| `VITE_COGNITO_REDIRECT_SIGN_IN`  | Exact OAuth callback URL.                                          |
| `VITE_COGNITO_REDIRECT_SIGN_OUT` | Exact OAuth logout URL.                                            |
| `VITE_COGNITO_REGION`            | User Pool AWS region.                                              |
| `VITE_DEMO_ADMIN_NAME`           | Local challenge Admin display name.                                |
| `VITE_DEMO_ADMIN_EMAIL`          | Local challenge Admin email.                                       |
| `VITE_DEMO_ADMIN_PASSWORD`       | Local challenge Admin demo password; shipped in the client bundle. |

`.env.example`, `.env.challenge.example`, and ignored local environment files show the supported names. The `.env.challenge` and `.env.staging` Vite files load only when the matching Vite mode is selected. Do not copy staging settings into production. The current staging API base URL is listed at the top of this README.

### Lambda runtime variables

The template supplies `TABLE_NAME` and `CORS_ALLOWED_ORIGINS`. The Lambda runtime also uses `AWS_REGION`/`AWS_DEFAULT_REGION` from the AWS environment. Do not add API credentials to Lambda environment variables.

## 20. Local development instructions

### Challenge demo

Configure non-sensitive local demo account values in the ignored `.env.challenge` file, then run:

```powershell
npm.cmd run dev -- --mode challenge
```

The demo account and registered browser-local demo accounts use local authentication only. This sign-in is not production identity management.

### AWS staging frontend

Use the staging public Cognito/API values from the approved AWS configuration in the ignored `.env.staging` file. Do not put secrets in it. Start Vite with:

```powershell
npm.cmd run dev -- --mode staging --strictPort
```

AWS mode must remain `aws` with Cognito auth enabled; authentication or API failures must not be treated as demo success. The login screen has an explicit local-demo option, which switches data mode and must remain visibly labeled.

## 21. Testing instructions

Run frontend tests, TypeScript, formatting, and production build:

```powershell
npm.cmd run test:frontend
npx.cmd tsc -b
npm.cmd run format:check
npm.cmd run build
```

Run backend tests and compile checks:

```powershell
python -m unittest discover -s backend -p "test_*.py" -v
python -m compileall backend
```

Validate and build the SAM template without deployment:

```powershell
sam validate --lint --template-file template.yaml

$buildDirectory = Join-Path $env:TEMP "opssentinel-build"
sam build --template-file template.yaml --build-dir $buildDirectory
```

These checks cover local code and generated artifacts. They do not prove Cognito, API Gateway, Cloudflare, or DynamoDB behavior in a live environment. In particular, the staging DynamoDB incident failure remains open.

## 22. AWS infrastructure and deployment

The template defines Cognito, an HTTP API, a Python Lambda, DynamoDB, IAM, CloudWatch log groups, and optional alarms. The known staging stack is `opssentinel-staging` in `ap-south-1`. `samconfig.toml` and `requirements.txt` are not present.

For the hosted application, `AllowedOrigin` must match `https://opssentinel.mohasinkhan9825.workers.dev` exactly. `LocalDevelopmentOrigin` defaults to `http://localhost:5173`. Check the current stack parameter values before an update; these values in the README are not proof of the deployed CORS configuration.

Relevant template parameters are `ApiStageName`, `ApiExecutionRoleName`, `AllowedOrigin`, `LocalDevelopmentOrigin`, `CognitoDomainPrefix`, `CognitoCallbackUrls`, `CognitoLogoutUrls`, `EnableDataProtection`, `EnableMonitoring`, and `LogRetentionDays`. `ApiStageName` defaults to `prod`; `ApiExecutionRoleName` defaults to the existing production-preserving role name. `CognitoDomainPrefix` has no default. Callback/logout defaults are localhost development URLs. Do not deploy those defaults to another environment without reviewing them.

The template allows `GET`, `POST`, `PATCH`, and `OPTIONS`, with `Authorization`, `Content-Type`, and `Idempotency-Key` headers and a 600-second preflight cache. With `EnableDataProtection=true`, the table gets deletion protection and seven-day PITR. With `EnableMonitoring=true`, the template adds metadata-only API access logs and Lambda error, Lambda duration, and API 5xx alarms. Current source thresholds are three Lambda errors/API 5xx responses in five minutes and average Lambda duration above eight seconds for two consecutive five-minute periods. No alarm notification action is configured.

Before any backend update:

1. Verify the AWS identity without printing credentials.
2. Inspect the current `opssentinel-staging` stack parameters and outputs.
3. Verify an approved deployment artifact bucket already exists in `ap-south-1`; do not invent or create one.
4. Build into a temporary directory and inspect the SAM build output.
5. Use current staging parameter values, keep `ApiStageName=staging` and the staging IAM role name, and review the CloudFormation change set.
6. Stop if resources are unexpectedly replaced/deleted or the change affects production.

Local commands:

```powershell
aws sts get-caller-identity --region ap-south-1
aws cloudformation describe-stacks --stack-name opssentinel-staging --region ap-south-1 --query "Stacks[0].{Status:StackStatus,Parameters:Parameters,Outputs:Outputs}"

sam validate --lint --template-file template.yaml

$buildDirectory = Join-Path $env:TEMP "opssentinel-staging-build"
sam build --template-file template.yaml --build-dir $buildDirectory
```

A complete safe `sam deploy` command cannot be recorded here without the approved artifact bucket and the stack’s current Cognito/origin parameter values. Reuse those exact existing parameters rather than the template defaults. The existing template includes a named IAM role and requires `CAPABILITY_NAMED_IAM`. Deployment must target only `opssentinel-staging`; no production deployment is described or authorized here.

After a separately approved backend deployment, verify the stack update, Lambda version/configuration, API integration and authorization, then create one controlled incident and prove its retrieval and DynamoDB persistence. Do not call this integration successful based only on unit tests or a 2xx preflight.

## 23. Cloudflare deployment

`wrangler.json` points the `opssentinel` Worker at `dist/` and configures SPA fallback. `public/_headers` contains security headers and a CSP for static assets. Live dashboard settings, response headers, and current production variables require Cloudflare-side verification.

After verifying the production build environment and Worker target, the documented manual sequence is:

```powershell
npm.cmd run build
npx wrangler deploy
```

Wrangler is not declared in `package.json`; use the approved installed/pinned Wrangler toolchain for the account. Do not deploy automatically as part of local verification. Never put AWS credentials or Cognito client secrets in Vite build variables.

## 24. Security considerations

- API Gateway JWT validation and backend role/record-access checks protect AWS operations. UI-only visibility is not an authorization boundary.
- The API requires `opssentinel-api/access`; `/health` is protected. CORS preflight is the only unauthenticated API route.
- Demo sessions, accounts, and data are browser-local and can be changed by the browser owner. The demo Admin configuration is embedded in the bundle and must never contain a real credential.
- Cognito access tokens use browser session storage; Amplify transient OAuth state/PKCE data may use local storage during redirect. Same-origin script execution remains a security concern.
- `public/_headers` contains a CSP and security headers, but live Cloudflare responses have to be checked.
- Lambda API errors do not return raw exception details. Avoid storing secrets or unnecessary personal information in incident descriptions.
- The runtime role is intended for table and log operations; it does not execute proposed infrastructure changes.

## 25. Known limitations and incomplete functionality

1. **Confirmed staging incident blocker:** `POST /incidents` returned HTTP 500 with DynamoDB `Type mismatch for key pk expected: S actual: M` in a transaction. The incident was not persisted. A successful deployed end-to-end repair has not been confirmed; treat incident creation and associated event/audit persistence as blocked.
2. AWS resources and template settings must be checked in the target account; local source is not evidence of deployed state.
3. No live telemetry ingestion, CloudWatch event feed, automatic detection, root-cause analysis, or AWS resource discovery exists.
4. Remediation approvals are records only; no infrastructure action runs.
5. No recovery execution or verification exists. AWS resource and recovery lists may be empty.
6. Browser-local demo accounts do not synchronize and are not production identities.
7. Demo Admin configuration is public in client assets; it is suitable only for non-sensitive demonstration credentials.
8. Deployed monitoring alarms, retention, PITR, deletion protection, CSP headers, and Cloudflare environment settings need live verification.
9. Dependency scanning and real Cognito/API/DynamoDB integration are separate from local unit tests.

## 26. Troubleshooting

| Symptom                                          | Checks                                                                                                                                                                                     |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Demo sign-in says it is not configured           | Use the `challenge` Vite mode and set the three local demo Admin variables in ignored `.env.challenge`. Do not use real credentials.                                                       |
| Cognito screen says AWS workspace is not ready   | Confirm `VITE_DATA_MODE=aws`, `VITE_AUTH_MODE=cognito`, required public Cognito values, redirect URLs, and the exact pool region. Restart Vite after editing env files.                    |
| Authenticated account is denied                  | Check the user’s `OpsSentinel-Admin` group in the configured pool, the access-token `opssentinel-api/access` scope, and backend authorization logs. Never share tokens.                    |
| Browser reports CORS/network failure             | Check API origin against the deployed API’s exact allowed origins, request methods/headers, and browser Network response.                                                                  |
| Incident create returns HTTP 500                 | Current known staging failure is the DynamoDB `pk` type mismatch. Inspect the correlated Lambda transaction diagnostic; do not retry blindly or report success without a persisted record. |
| Resource or recovery lists are empty in AWS mode | The API has read routes but no resource discovery or recovery writer.                                                                                                                      |
| SAM validation/build fails                       | Check SAM CLI/Python runtime support and use a temporary build directory. No deployment is performed by those commands.                                                                    |
| Cloudflare response headers are missing          | Check `dist/_headers`, the existing Worker’s Static Assets configuration, and the live response headers.                                                                                   |

## 27. Future improvements

- Resolve the staging DynamoDB transaction key-type defect and add an end-to-end persistence check.
- Verify Cognito/API integration and role boundaries against an isolated AWS environment.
- Add explicitly scoped telemetry ingestion and resource inventory if the product requires them.
- Design a separately permissioned remediation executor with human approval safeguards and independent verification.
- Add recovery records only alongside a real recovery process and verification evidence.
- Add alert destinations and operational runbooks for deployed CloudWatch alarms.
- Run registry-backed dependency scanning when the audit service is available.

These are follow-up items, not current capabilities.

## 28. Project links and credits

- **Source repository:** [Mohasin-Khan645/OpsSentinel](https://github.com/Mohasin-Khan645/OpsSentinel)
- **Application:** [OpsSentinel on Cloudflare Workers](https://opssentinel.mohasinkhan9825.workers.dev/)
- **AWS staging API:** [API Gateway staging base URL](https://rlop7mbb6a.execute-api.ap-south-1.amazonaws.com/staging)
- **Maintainer:** [Mohasin Khan](https://github.com/Mohasin-Khan645)

OpsSentinel is a project implementation using React, AWS services, and Cloudflare Workers. AWS, Amazon Cognito, DynamoDB, Lambda, API Gateway, CloudWatch, Cloudflare, React, Vite, and the other listed technologies remain the property of their respective owners.
