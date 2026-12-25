# Testing and verification

Run commands from the repository root. The frontend has mocked Cognito/API adapter tests, Cloudflare config/header checks, a production build, and Prettier checks. The backend uses Python's built-in `unittest` framework and a fake DynamoDB table for unit tests. These local checks do not require AWS credentials and do not create cloud resources.

## Frontend

Install dependencies:

```powershell
npm.cmd install
```

Build the production frontend and check formatting:

```powershell
npm.cmd run test:frontend
npm.cmd run build
npm.cmd run format:check
```

The build runs TypeScript project builds and Vite, writing output to `dist/`. The formatting script checks the files listed in `package.json`, including `README.md`; documentation files under `docs/` can also be checked directly with Prettier:

```powershell
npx.cmd prettier --check README.md docs/*.md
```

## Backend unit tests and compilation

```powershell
python -m unittest discover -s backend -p "test_*.py" -v
python -m compileall backend
```

The unit tests use mocked HTTP API authorizer context and a fake DynamoDB table. They cover missing claims and subject, unknown role groups and scope, ADMIN/RESPONDER/APPROVER permissions, denied updates without DynamoDB mutations, responder proposal visibility, approver incident scope, audit actor and decision actor attribution, the existing operational workflows, transaction failures for all audited writes, stale-version transaction conflicts, transaction-token replay, and no-partial-write behavior. They do not validate real JWT signatures or call AWS.

The browser demo remains independent of Cognito and AWS API calls. The frontend test suite covers missing Cognito configuration, Cognito initialization, login, redirect callback handling, logout, access-token injection, group-to-role mapping, 401 and 403 behavior, demo-mode isolation, remediation cancellation visibility for Admin, Responder, Approver, and dual-role users, Wrangler SPA output configuration, and security headers required by Cognito, API Gateway, and Google Fonts.

Node tests use Vite's SSR loader and mocked Cognito/network behavior. The focused demo-mode test can also be run separately:

```powershell
npm.cmd run test:demo
```

## SAM validation and build

Install AWS SAM CLI and run:

```powershell
sam validate --lint --template-file template.yaml

$buildDirectory = Join-Path $env:TEMP "opssentinel-build"
sam build --template-file template.yaml --build-dir $buildDirectory
```

Validation checks template structure and lint rules. Build prepares the Lambda artifact in the selected temporary directory; neither command deploys resources. The Lambda uses Python 3.13. The template does not include a dependency manifest for a separately vendored `boto3`; the Lambda runtime provides it.

## Current local verification results

Results recorded for this checkout on 2026-12-23:

- Backend unit tests: **49 passed** with `python -m unittest discover -s backend -p "test_*.py" -v`.
- Python compilation: **passed** with `python -m compileall backend`.
- Frontend tests: **21 passed** with `npm.cmd run test:frontend`.
- TypeScript and Vite production build: **passed** with `npm.cmd run build`.
- Prettier check: **passed** with `npm.cmd run format:check`.
- SAM lint validation: **passed** with `sam validate --lint --template-file template.yaml`.
- SAM build: **passed** with `sam build --template-file template.yaml --build-dir <temporary-directory>` so the repository's existing `.aws-sam` files were not overwritten.

The frontend suite also validates the local Wrangler JSON and `_headers` contents. `npm audit --json --audit-level=moderate --fetch-timeout=8000 --fetch-retries=0 --cache <temporary-directory> --registry=https://registry.npmjs.org/` was attempted, but npm reported that the audit endpoint returned an error and provided no advisory response. No deployment or live AWS test is part of local verification. The current Codex shell has no active AWS profile or named profiles; STS is unavailable here. This does not establish whether credentials are available in a separate Windows PowerShell session.

No ESLint script or ESLint dependency is configured in `package.json`; therefore no ESLint result is claimed. A CloudFormation change set, live API test, actual Cloudflare response-header check, and deployed alarm/backup state check require deployment access and were not run.

## Manual AWS integration verification

These checks call a deployed API and create persistent records. They require a valid Cognito access token, should run only in an approved staging environment, and do not execute infrastructure remediation. Local automated tests do not use real Cognito credentials or production API endpoints.

1. Obtain a token with the configured Cognito client using Authorization Code with PKCE and confirm it carries `opssentinel-api/access`.
2. Call `GET /health` with `Authorization: Bearer <access-token>` and confirm `data.status` is `ok` and `data.database` is `reachable`.
3. `POST /incidents` with a unique test title and valid incident body as ADMIN or RESPONDER; save `data.id`.
4. `GET /incidents/{id}` and `PATCH /incidents/{id}/status` as ADMIN or RESPONDER.
5. `POST /remediations` for that incident as ADMIN or RESPONDER; save its returned ID.
6. As APPROVER, call `GET /remediations/{id}` and choose `POST /remediations/{id}/approve` or `/reject` with a valid reason. Confirm a RESPONDER receives `403` for approval and cannot change the proposal.
7. As ADMIN, call `GET /audit` and confirm new `actor` and `decisionBy` values are the corresponding Cognito subjects. Approval updates records only; verify that no infrastructure operation is implied by the response.

The [API reference](API_REFERENCE.md) contains request bodies and PowerShell examples. The repository does not currently define a separate end-to-end browser test suite or automated live AWS integration test.
