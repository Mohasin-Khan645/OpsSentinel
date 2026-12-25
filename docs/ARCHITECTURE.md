# Architecture

OpsSentinel has a browser application, an HTTP API, and a serverless persistence layer. The frontend supports a browser-local demo mode and an AWS API mode. These data sources are separate and are not synchronized.

## System view

```mermaid
flowchart TD
    Browser[Browser]
    Browser -->|demo mode| Demo[React demo repository]
    Demo --> Seed[Seed data]
    Demo --> Storage[(Browser localStorage)]
    Browser -->|aws mode over HTTPS| Cloudflare[Cloudflare-hosted React application]
    Cloudflare --> Cognito[Amazon Cognito User Pool]
    Cognito -->|Authorization Code with PKCE| Cloudflare
    Cloudflare -->|Bearer access token| HttpApi[HTTP API JWT authorizer]
    HttpApi -->|verified HTTP API payload v2| Lambda[AWS Lambda · Python 3.13]
    Lambda --> Authz[Principal extraction and role checks]
    Authz --> Router[Router and request validation]
    Router --> IncidentService[Incident service]
    Router --> RemediationService[Remediation service]
    IncidentService --> Repository[DynamoDB repository]
    RemediationService --> Repository
    IncidentService --> Audit[Audit logger]
    RemediationService --> Audit
    Audit --> Repository
    Repository --> Table[(Amazon DynamoDB table)]
    Lambda --> Logs[CloudWatch Logs]
```

## Frontend responsibilities

The React application in `src/` renders the console pages, holds a view of the selected data source, and invokes the shared service contract in `src/services/contracts.ts`. `src/app/OpsProvider.tsx` creates the service selected by `VITE_DATA_MODE`.

- Demo mode uses `src/data/seed.ts` and `src/services/demoRepository.ts`. Mutations update deterministic demo state stored in browser `localStorage`.
- AWS mode uses `src/services/awsApiService.ts`. It calls the configured base URL, loads the available API collections, and refreshes state after supported writes.
- AWS mode initializes Cognito only after the mode is selected, uses authorization code with PKCE, stores tokens in browser `sessionStorage`, and attaches the access token to API requests. Demo mode does not initialize Cognito or request an AWS token.
- Frontend role visibility is derived from Cognito access-token groups for usability. The backend remains authoritative for role and record-access checks. The API adapter skips initial collection requests that the current role cannot access.
- AWS API errors do not trigger an automatic switch to demo data. On refresh failure, the adapter clears the loaded API records and exposes an error state.
- Vite `VITE_` variables are public build-time configuration. They are not a place for secrets.

The interface contains charts and sample operational summaries in demo mode. In AWS mode, those views are constrained by what the API returns; the system does not ingest CloudWatch telemetry or populate AWS resources automatically.

## Backend responsibilities

`backend/app.py` is the Lambda handler. It extracts an authenticated principal from API Gateway's validated authorizer context before parsing the request or creating a repository. It converts expected `ApiError` instances to JSON and hides unexpected exception details from clients. The handler does not decode or trust a raw JWT from request input.

`backend/authorization.py` requires a non-empty `sub`, the `opssentinel-api/access` authorizer scope, and at least one recognized Cognito group. It maps the groups to application roles and denies unrecognized users by default.

`backend/router.py` reads API Gateway HTTP API payload format 2.0, normalizes the method and path, parses JSON bodies (including base64-encoded bodies), and dispatches only implemented routes. For a named API Gateway stage it removes the exact stage prefix from `rawPath`; `$default` and paths without that exact prefix are preserved.

`backend/validation.py` validates JSON object shapes, rejects unknown fields, enforces text bounds and allowed choices, and limits request bodies to 64 KiB at the router boundary. The route definitions and exact request shapes are listed in the [API reference](API_REFERENCE.md).

## Services, persistence, and audit

`backend/services/incidents.py` creates engineer-reported incidents, retrieves them, and enforces both role checks and allowed status transitions. Admins and responders can view incidents. Approvers can view incidents that are related to a remediation proposal. Incident creation also creates an API event record and an audit entry. Status changes add a timeline entry and an audit entry.

`backend/services/remediations.py` validates a proposal against an existing incident and stores it as pending approval. Responders can view and cancel proposals they submitted. Admins and approvers can view, approve, and reject proposals. Admins can also cancel proposals. Each decision updates the remediation, appends an incident timeline entry when the incident still exists, and records an audit entry. Approval does not invoke infrastructure.

`backend/repository.py` stores records in one DynamoDB table. A partition key identifies the entity and record ID; the `EntityTimeIndex` GSI supports newest-first entity queries. Conditional writes prevent duplicate IDs and reject stale updates. The repository defaults to listing up to 500 records; the audit route sets a 200-record limit.

`backend/audit.py` retains the existing string actor field. New actions use the verified Cognito subject passed by the request handler; remediation `decisionBy` uses the same subject. Historical actor values are not rewritten, and tokens or full JWT claims are not stored.

The API has list routes for resources and recovery records, but this implementation has no API path that creates either type. They can therefore be empty in AWS mode. The events route returns API-recorded events, including an event created for each incident report; it is not a CloudWatch event feed.

## AWS infrastructure and SAM

`template.yaml` is an AWS SAM template. SAM expands its resources through the AWS SAM CloudFormation transform, builds the Lambda artifact, and deploys a CloudFormation stack. With the supplied stack name, the generated Lambda and table names are `opssentinel-backend-api` and `opssentinel-backend-records`.

The template defines:

- A Cognito User Pool with invite-only users, TOTP MFA, a public authorization-code app client, refresh-token rotation, configurable callback/logout URLs and domain prefix, and three OpsSentinel role groups.
- An API Gateway HTTP API with a `prod` stage, a JWT authorizer as the default for the `ANY /{proxy+}` Lambda integration, the `opssentinel-api/access` scope, CORS for the configured primary and local development origins, and route throttling values.
- A Python 3.13 ARM64 Lambda function with a 10-second timeout and 256 MB memory.
- An on-demand DynamoDB table with the `EntityTimeIndex` GSI, server-side encryption, and idempotency-record TTL. Staging can opt into deletion protection and seven-day PITR; production-preserving defaults leave both disabled.
- A seven-day Lambda log group by default and an execution role with table/index read, query, and write access plus Lambda log stream/write access.
- Optional staging API Gateway access logs and CloudWatch Lambda error, Lambda duration, and API 5xx alarms. They are created only when `EnableMonitoring=true`; no notification action is configured.

The static frontend has a Wrangler configuration for the existing Workers Static Assets deployment shape and `public/_headers` for CSP/security response headers. The Worker name is inferred from the supplied workers.dev URL and must be confirmed with the provider. The local build verifies the files, not the hosted headers or dashboard configuration.

The Lambda role has a fixed name, `opssentinel-backend-execution-role`, so deployment uses the `CAPABILITY_NAMED_IAM` acknowledgement and the role name must be available in the account.

## Request and response flow

1. The browser selects a data mode at build/runtime configuration and calls the matching service adapter.
2. AWS mode starts Cognito authorization code with PKCE, restores or refreshes the authenticated session, and sends the access token as a bearer token. Demo mode skips Cognito initialization.
3. API Gateway validates the token and sends verified claims and scopes in the HTTP API v2 authorizer context. Lambda rejects missing identity or scope and maps groups to roles.
4. The router removes an exact named stage prefix when present, decodes the request body, and selects an implemented route. Backend services enforce role permissions before state changes.
5. Validators and service rules either reject the request or construct a state change. The repository reads or writes DynamoDB items; a successful business operation may also write timeline, event, and audit records.
6. The handler returns JSON with a `data` property for success or an `error` object for expected errors. The frontend updates or refreshes its loaded records.

`GET /health` performs a DynamoDB read check. It reports database reachability, not end-to-end application or infrastructure health. See [API reference](API_REFERENCE.md) for status codes and response structures.

## Boundaries

The Cognito resources and authorization checks in source have not been deployed or integration-tested. The frontend auth flow has not been tested against a deployed Cognito User Pool or protected API. The architecture has no telemetry ingestion, automatic incident detection, resource discovery, remediation executor, or recovery verifier. The demo repository can show simulated records and outcomes, but those do not represent AWS state. These boundaries are described further in [Security](SECURITY.md) and [Workflow](WORKFLOW.md).
