# API overview

OpsSentinel exposes a Cognito-protected API Gateway HTTP API for incidents, remediation proposals, and audit history. API Gateway validates access tokens; the Lambda independently checks application roles and record access before handling a request.

The complete route list, request schemas, response envelopes, status codes, role rules, and PowerShell examples are maintained in [API_REFERENCE.md](API_REFERENCE.md). Keep that file as the contract source when updating API behavior.

## Current boundaries

- `GET /health` checks whether the configured DynamoDB table can be read. It does not report infrastructure telemetry.
- Incident and remediation create routes accept an optional `Idempotency-Key`; details and limits are in the API reference.
- Remediation approval and rejection record a human decision. They do not execute AWS actions.
- Resource and recovery collection routes may return empty lists because the API does not discover resources or create recovery records.
- The routes in this repository have not been verified against a deployed staging Cognito pool or API Gateway.
