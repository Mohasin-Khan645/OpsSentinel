# OpsSentinel

**Cloud incident intelligence and controlled remediation approvals.** OpsSentinel is an operations console for reporting incidents, tracking their investigation, proposing remediation, recording human decisions, and keeping an audit history. It does not automatically detect incidents or execute approved infrastructure changes.

[Open the live application](https://opssentinel.mohasinkhan9825.workers.dev/) · [View the GitHub repository](https://github.com/Mohasin-Khan645/OpsSentinel)

## Why OpsSentinel

Operational work often spans incident context, proposed actions, review, and a record of decisions. OpsSentinel brings those records into one interface and makes the approval boundary visible. Its current backend stores engineer-submitted incidents and review decisions; it is not connected to infrastructure telemetry or an AWS resource inventory.

## Project objectives

- Keep incident details, status changes, and timeline context together.
- Make remediation proposals reviewable before recording a decision.
- Preserve an API-authored audit history of supported operations.
- Keep browser demo data separate from records persisted through the AWS API.

## Implemented capabilities

- Create and review incident records, change incident status, and read their timelines.
- Submit remediation proposals with a risk level, reason, expected outcome, prerequisites, and rollback notes.
- Record approval, rejection, or cancellation decisions for pending proposals.
- Retry incident and remediation creates with an optional actor-scoped idempotency key.
- Read API-authored event and audit records.
- Switch between deterministic browser demo data and records served by the configured AWS API.
- Build a React single-page application and deploy the backend from an AWS SAM template.

An approval currently records a decision only. It does not run an AWS operation or verify recovery. See [Workflow](docs/WORKFLOW.md) and [current limitations](#current-limitations).

## Architecture

```mermaid
flowchart LR
    Browser[Browser]
    Browser -->|Demo mode| Local[Seeded data and localStorage]
    Browser -->|AWS mode| Frontend[Cloudflare-hosted React app]
    Frontend -->|Authorization Code with PKCE| Cognito[Amazon Cognito]
    Frontend -->|bearer access token| HttpApi[HTTP API JWT authorizer]
    Cognito --> Frontend
    HttpApi --> Lambda[AWS Lambda · Python 3.13]
    Lambda --> DynamoDB[(Amazon DynamoDB)]
    Lambda --> Logs[CloudWatch Logs]
```

In AWS mode, the browser authenticates through Cognito and reads or writes supported records through the API. The API persists incident, remediation, event, and audit records in DynamoDB. Cognito and backend role checks are defined in source, but they have not been deployed or integration-tested. The backend has read routes for resources and recovery records, but no writers for those entity types. See [Architecture](docs/ARCHITECTURE.md) for the source and deployment boundaries.

### Technology stack

| Area             | Technologies                                                                     |
| ---------------- | -------------------------------------------------------------------------------- |
| Frontend         | React, TypeScript, Vite, Tailwind CSS, React Router, Recharts, Lucide React, Zod |
| Backend          | Python 3.13, AWS Lambda, API Gateway HTTP API, DynamoDB                          |
| Infrastructure   | AWS SAM and its CloudFormation transform                                         |
| Frontend hosting | Cloudflare Workers URL provided for the live application                         |

The frontend dependencies are listed in `package.json`; backend resources and runtime are defined in [`template.yaml`](template.yaml). The repository includes a Wrangler Static Assets configuration and security headers, but the live Worker's dashboard configuration, account subdomain, build branch, and Git integration remain unverified.

### AWS resources

| Resource                                     | Responsibility                                                                                                              |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| API Gateway HTTP API                         | Routes the `/prod` stage to the Lambda proxy integration and applies configured CORS and throttling settings.               |
| Cognito User Pool and JWT authorizer         | Defined in source for authenticated browser access; deployment and integration remain unverified.                           |
| Lambda function `opssentinel-backend-api`    | Runs API routing, request validation, incident/remediation services, and audit writes.                                      |
| DynamoDB table `opssentinel-backend-records` | Stores API-managed records in a single table with the `EntityTimeIndex` secondary index.                                    |
| CloudWatch Logs and alarms                   | Lambda logs use seven-day retention by default. Staging can enable API access logs, three alarms, and 14-day log retention. |
| Lambda execution role                        | Allows the function to read, query, and write the configured table/index and publish logs to its log group.                 |

Known deployment values: region `ap-south-1`, stack `opssentinel-backend`, API base URL `https://7we3ub2hzl.execute-api.ap-south-1.amazonaws.com/prod`, and SAM artifact bucket `opssentinel-sam-artifacts-555744195060`. See [AWS deployment](docs/AWS_DEPLOYMENT.md). The artifact bucket must exist in the target region and be accessible to the deploying identity.

## Incident lifecycle and review

Incidents are reported by an engineer, begin in `Open`, and can move through the defined investigation and resolution statuses. The backend validates the requested transition and appends a timeline entry and audit record when a status changes.

A remediation proposal references an existing incident. It records the action, risk, reason, expected outcome, prerequisites, and rollback plan. A pending proposal can be approved, rejected, or cancelled. Decisions update the proposal, append incident timeline context, and create an audit entry. An approved proposal is not executed by this system.

## Demo mode and AWS mode

| Mode   | Data source and behavior                                                                                                                                                                                          |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `demo` | Uses seeded data and browser `localStorage`. Demo actions stay in the browser and do not affect AWS resources.                                                                                                    |
| `aws`  | Retrieves and persists supported records through the configured API Gateway, Lambda, and DynamoDB backend. API errors are shown as connection/data errors; the frontend does not silently fall back to demo data. |

Changing the mode does not copy demo records into AWS. AWS-mode resources and recovery lists can be empty because there are no backend routes that create those records. Demo-only sample metrics, recovery examples, and simulated outcomes should not be read as live AWS state.

## Screenshots

No screenshot files are included in this repository. The placeholders below name useful captures to add when reviewed screenshots are available.

- **Dashboard** — `[Screenshot placeholder: dashboard overview]`
- **Incident detail** — `[Screenshot placeholder: incident timeline and context]`
- **Remediation review** — `[Screenshot placeholder: pending approval decision]`
- **Audit history** — `[Screenshot placeholder: audit records]`

## Repository structure

```text
OpsSentinel/
├── backend/
│   ├── services/          # Incident and remediation business rules
│   ├── tests/             # unittest coverage and DynamoDB test double
│   ├── authorization.py   # Verified API Gateway principal and role mapping
│   ├── app.py             # Lambda entry point and error boundary
│   ├── router.py          # HTTP API request parsing and routes
│   ├── validation.py      # Request validation and allowed values
│   ├── repository.py      # DynamoDB access and conditional transactions
│   ├── idempotency.py     # Actor-scoped idempotency records for create requests
│   └── audit.py           # Server-authored audit records
├── docs/                  # Architecture, API, workflow, deployment, security, tests
├── src/
│   ├── app/               # Application shell and data provider
│   ├── auth/              # Cognito session, token, and role integration
│   ├── components/ui/     # Shared interface components
│   ├── data/              # Deterministic demo seed data
│   ├── features/          # Dashboard and operational pages
│   ├── services/          # Demo repository and AWS API adapter
│   └── types/             # Frontend data models
├── .env.example           # Safe local configuration example
├── .env.production        # Production mode and public API URL
├── package.json           # Frontend scripts and dependencies
└── template.yaml          # AWS SAM / CloudFormation resources
```

## Local frontend development

Install a supported Node.js release and npm, then run these commands from the repository root. In Windows PowerShell, `npm.cmd` avoids PowerShell script execution-policy issues.

```powershell
npm.cmd install
npm.cmd run dev
```

Vite serves the local application at its displayed development URL. The default mode is demo. To use a deployed API locally, create an uncommitted `.env.local` file:

```dotenv
VITE_DATA_MODE=aws
VITE_API_BASE_URL=https://7we3ub2hzl.execute-api.ap-south-1.amazonaws.com/prod
VITE_AUTH_MODE=cognito
VITE_COGNITO_USER_POOL_ID=<user-pool-id>
VITE_COGNITO_CLIENT_ID=<public-app-client-id>
VITE_COGNITO_DOMAIN=<hosted-ui-domain>
VITE_COGNITO_REDIRECT_SIGN_IN=http://localhost:5173/auth/callback
VITE_COGNITO_REDIRECT_SIGN_OUT=http://localhost:5173/
VITE_COGNITO_REGION=ap-south-1
```

Use the exact API base URL without a trailing slash. Configure the API's `AllowedOrigin` for the hosted frontend and `LocalDevelopmentOrigin` for `http://localhost:5173`; both are explicit origins without wildcards. Vite embeds `VITE_` values into browser assets; do not put credentials or secrets in them. Restart Vite after changing environment files.

AWS mode requires the public Cognito User Pool ID, app client ID, managed hosted UI domain, redirect URLs, and region. Set `VITE_AUTH_MODE=cognito` and the `VITE_COGNITO_*` values in an uncommitted `.env.local` file or the frontend build environment. The browser client has no secret. The frontend uses Authorization Code with PKCE and tab-scoped token storage. These frontend changes do not modify or verify the deployed API.

The checked-in `.env.example` selects demo mode and leaves the API URL blank. The checked-in `.env.production` selects AWS mode and contains the public API URL above.

## Production build and checks

```powershell
npm.cmd run test:frontend
npm.cmd run build
npm.cmd run format:check
```

The production frontend output is written to `dist/`. Backend tests and SAM commands are documented in [Testing](docs/TESTING.md).

## AWS deployment overview

The backend template deploys an HTTP API, Python Lambda, DynamoDB table, log group, and Lambda execution role. For a full Windows PowerShell walkthrough, parameter guidance, verification, and troubleshooting, see [AWS deployment](docs/AWS_DEPLOYMENT.md).

The essential SAM sequence is:

```powershell
sam validate --lint --template-file template.yaml

$buildDirectory = Join-Path $env:TEMP "opssentinel-build"
sam build --template-file template.yaml --build-dir $buildDirectory
```

These local commands do not deploy. A future deployment also requires `CognitoDomainPrefix`, exact callback/logout URLs, `AllowedOrigin`, and `LocalDevelopmentOrigin`; see [AWS deployment](docs/AWS_DEPLOYMENT.md). `CAPABILITY_NAMED_IAM` is required because the template assigns the Lambda role a fixed `RoleName`. Complete staging verification before any production cutover.

## Security considerations

The frontend uses Cognito Authorization Code with PKCE and attaches access tokens to AWS API calls. It keeps tokens in `sessionStorage`, which reduces persistence across browser sessions but does not protect against active same-origin XSS. Amplify Auth also stores OAuth transient state and the PKCE verifier in browser `localStorage` while a redirect is pending; the installed package does not expose a supported setting to move those values to session storage. Cloudflare response headers are configured in `public/_headers`, including a CSP compatible with Cognito, the regional API, Google Fonts, and current inline style attributes. Header behavior is covered by local config tests but has not been checked on the live Worker. API Gateway and backend services enforce the authoritative ADMIN, RESPONDER, and APPROVER permissions. New backend audit entries use the verified Cognito subject, and related operational/audit writes use DynamoDB transactions. These changes have not been deployed or tested against a real authorizer. CORS is not an authorization control. The Lambda role remains scoped to the table/index and log group, with DynamoDB server-side encryption enabled.

Do not treat the source changes as proof that the deployed API is protected. Supply environment values and complete staging integration tests before a production cutover. See [Security](docs/SECURITY.md) for source controls and remaining release requirements.

## Current limitations

- The template can enable staging API access logs and Lambda/API alarms. They are opt-in, not active until deployed, and have no notification actions. The application does not ingest CloudWatch telemetry.
- No automated detection, anomaly analysis, or machine-learning diagnosis is implemented.
- The API does not discover or synchronize AWS resource inventory.
- Remediation approval records a decision only; it does not invoke AWS or another executor.
- No recovery execution or recovery verification is implemented in the API.
- Cognito login and backend authorization are implemented in source but have not been verified against deployed Cognito and API Gateway resources in staging.
- API-mode resource and recovery lists are read-only and may be empty.
- The Wrangler configuration is present, but the provider-side Worker identity and Git/build integration must be checked in the Cloudflare dashboard.

## Future enhancements

Potential follow-up work includes staging integration verification; explicitly scoped telemetry and resource inventory; an isolated remediation executor with safeguards; and independently verified recovery results. These are not current capabilities.

## Project documentation

- [Architecture](docs/ARCHITECTURE.md)
- [AWS deployment](docs/AWS_DEPLOYMENT.md)
- [API reference](docs/API_REFERENCE.md)
- [Deployment and staging checklist](docs/DEPLOYMENT.md)
- [Cloudflare Worker configuration](wrangler.json)
- [API overview](docs/API.md)
- [Workflow](docs/WORKFLOW.md)
- [Security](docs/SECURITY.md)
- [Testing](docs/TESTING.md)
- [Production readiness audit](docs/PRODUCTION_READINESS_AUDIT.md)
- [Demonstration script](docs/DEMO_SCRIPT.md)
- [Submission checklist](docs/SUBMISSION_CHECKLIST.md)

## Project links

- Repository: [Mohasin-Khan645/OpsSentinel](https://github.com/Mohasin-Khan645/OpsSentinel)
- Live application: [opssentinel.mohasinkhan9825.workers.dev](https://opssentinel.mohasinkhan9825.workers.dev/)
- Maintainer: [Mohasin Khan](https://github.com/Mohasin-Khan645)
