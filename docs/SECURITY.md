# Security

This page describes controls visible in the current source and template. It also calls out gaps that matter before using the public API for sensitive operational data.

## Implemented controls

### Lambda IAM role

The SAM template names the Lambda role with the `ApiExecutionRoleName` parameter, which defaults to `opssentinel-backend-execution-role` for the existing production deployment. Its trust policy allows the Lambda service to assume the role. Its inline policy grants:

- DynamoDB `GetItem`, `PutItem`, and `Query` on the OpsSentinel table and `EntityTimeIndex`, plus `TransactWriteItems` on the table for atomic business and audit writes.
- CloudWatch Logs `CreateLogStream` and `PutLogEvents` on the configured Lambda log group.

The role does not grant general resource administration or remediation execution permissions. A second stack in the same account must pass a distinct `ApiExecutionRoleName`. `ApiStageName` also defaults to `prod`; staging deployments should override it so the staging API URL is clearly separated.

### Data storage and request handling

- DynamoDB server-side encryption is enabled in the template.
- The template uses on-demand DynamoDB billing. `EnableDataProtection` defaults to `false` to preserve existing production behavior; staging deployment sets it to `true`, enabling deletion protection and seven-day point-in-time recovery. The seven-day recovery window is bounded to limit staging backup retention and cost.
- `EnableMonitoring` defaults to `false`. When enabled for staging, the template creates an API access log group, a Lambda error alarm, a Lambda duration alarm, and an API Gateway 5xx alarm. `LogRetentionDays` defaults to seven days and staging can set it to 14 days.
- Request bodies are parsed as JSON, limited to 64 KiB, validated by route, and rejected when they contain unsupported fields.
- Incident and remediation text fields have explicit length bounds; choice fields use enumerated values.
- Repository writes use conditional expressions to reject duplicate IDs and stale updates. Incident, event, remediation, timeline-bearing incident, and audit writes that belong to one operation use DynamoDB transactions.
- Incident and remediation create endpoints support optional actor- and operation-scoped idempotency keys. The idempotency record and business writes are committed in the same transaction, and keys expire after 24 hours. Existing clients that omit the header retain their previous behavior.
- The DynamoDB table enables TTL on the `expiresAt` attribute for expired idempotency records. DynamoDB TTL deletion is asynchronous; application checks enforce expiration independently.
- Unexpected server exceptions are logged server-side and return a generic `INTERNAL_ERROR` message instead of exception text.
- New audit entries use the authenticated Cognito `sub` as actor. Historical entries retain their original actor strings.
- The browser API adapter omits fetch credentials and has a request timeout.
- The browser API adapter rejects non-HTTPS API endpoints except HTTP on localhost, and rejects configured URL credentials, query strings, and fragments before sending access tokens.

### Cognito authentication and backend authorization

- The SAM template defines an invite-only Cognito User Pool, a public browser app client, a hosted UI domain, three application groups, and the `opssentinel-api/access` scope.
- The browser app client permits the authorization-code grant and has no client secret. The frontend uses AWS Amplify Auth v6 with Cognito-managed redirect login, PKCE, the API access scope, and tab-scoped `sessionStorage` token storage.
- The installed Amplify Auth package stores OAuth transient state and the PKCE verifier through its internal `defaultStorage`, which is localStorage in a browser. The public token-provider `setKeyValueStorage` setting does not configure that internal OAuth store, and the installed package does not expose a supported public setting to replace it. The flow clears transient OAuth values after completion or failure; they remain in localStorage while a redirect is pending.
- `sessionStorage` limits token persistence after a browser tab closes. Tokens and OAuth transient values remain accessible to same-origin JavaScript, so an active XSS can read them. Amplify's OAuth state and PKCE verifier use its internal localStorage while a redirect is pending; this implementation does not patch dependency internals. The frontend does not place access tokens in `localStorage`, log tokens, or send ID tokens as API credentials.
- Demo mode does not configure Cognito, request tokens, or call the AWS API. AWS mode fails closed when the required public Cognito configuration is missing.
- API Gateway HTTP API has a default JWT authorizer on the Lambda proxy route. It checks the configured User Pool issuer, app-client audience, bearer token and access scope. `/health` is protected with the other application routes.
- API Gateway handles CORS preflight without an access token. Preflight is an API Gateway response and must not invoke an unprotected application operation.
- Lambda extracts `sub`, `cognito:groups`, and scopes only from `requestContext.authorizer.jwt`. Missing identity or scope is rejected; a token with no supported role receives `403`.
- Backend services enforce role and record-access rules. UI visibility is not an authorization boundary.
- Cognito TOTP MFA is required. Access tokens last 15 minutes; refresh tokens last 7 days with rotation enabled.

### CORS

The API template allows the exact hosted frontend origin through `AllowedOrigin` and the exact local development origin through `LocalDevelopmentOrigin`. It allows `Authorization`, `Content-Type`, and `Idempotency-Key` headers for `GET`, `POST`, `PATCH`, and preflight `OPTIONS`, with a 600-second preflight cache. API Gateway handles preflight without invoking the Lambda and adds its configured CORS headers to integration responses, including Lambda error responses. Lambda does not add competing CORS headers. CORS only governs browser cross-origin requests; the JWT authorizer and backend role checks enforce access on actual API routes.

## Monitoring and access logs

With `EnableMonitoring=true`, API Gateway access logs record only request ID, route key, status, response latency, and response length. The log format excludes authorization headers, request bodies, query strings, source IP addresses, and user identity claims. Lambda and API access logs use the `LogRetentionDays` parameter. The three alarms use standard service metrics and five-minute periods: Lambda errors (three or more), average Lambda duration above eight seconds for two consecutive periods, and API Gateway 5xx responses (three or more). No detailed per-route metrics are enabled.

The alarms have no notification actions because no SNS topic or alert destination was provided. They can enter and display alarm state after deployment, but an operator must connect an approved notification path before treating them as an alerting system. No alarms or API access logs are active until the template is deployed with monitoring enabled.

## Browser security headers

The Vite build copies `public/_headers` into `dist/_headers`. Cloudflare Workers Static Assets applies that file to static asset responses. `wrangler.json` points the existing Worker-style deployment at `dist` and configures SPA route fallback. The CSP permits same-origin scripts, API Gateway and Cognito hosted-UI endpoints in `ap-south-1`, and the Google Fonts stylesheet/font hosts used by the current UI. The API Gateway and Cognito hosts use regional wildcards because staging identifiers are not known yet; narrow these to deployment-specific hosts after staging outputs are available. Backend JWT validation remains the access control. Inline styles remain allowed because current React pages set dynamic widths and colors in style attributes; inline scripts are not allowed. Other headers include HSTS, `nosniff`, frame denial, a referrer policy, and a restrictive permissions policy.

These headers are verified from repository files and the Vite output, not from a live Cloudflare response. Confirm the Worker name `opssentinel` and dashboard build/deploy commands before connecting or publishing. Local Vite development is not served through Cloudflare and does not enforce the static `_headers` policy.

## Implemented authentication and remaining release boundary

The current source and SAM template contain Cognito, frontend authentication, and backend authorization configuration, but they have **not been deployed or verified against API Gateway**. No production security claim follows from local tests. The deployed API and Cognito resources may not match this source. Do not make a production cutover before configuration review and staging integration tests.

The access boundary is one shared workspace. Admins and responders can view incidents; approvers can view incidents associated with remediation proposals. Responders see only their own remediation proposals. No team IDs, ownership fields, or DynamoDB indexes were added.

### Staging verification still required

Local unit tests use mocked API Gateway authorizer context. They do not verify JWT signature, issuer, expiry, app-client audience, deployed route coverage, CORS preflight, or Lambda permission source ARN. Verify those items in a staging stack before any production update. The deployed API must have no unauthenticated proxy or application fallback route.

HTTP API JWT authorization is stateless. A role removal or refresh-token revocation may not invalidate an already issued access token at API Gateway before its 15-minute expiry. Also verify that no other IAM principal can invoke the Lambda directly with a fabricated event; the Lambda trusts authorizer context because it is intended to be invoked through the API Gateway permission.

Approval and rejection remain recorded decisions only. The Lambda execution role has no permissions to modify application infrastructure, and no remediation executor is present. Cognito group changes and user administration remain an operator-controlled AWS process; the application has no user-management endpoint.

### Secrets and environment variables

The frontend variables `VITE_DATA_MODE`, `VITE_API_BASE_URL`, `VITE_AUTH_MODE`, and `VITE_COGNITO_*` are compiled into public browser assets. The API URL, User Pool ID, app client ID, hosted UI domain, region, and redirect URLs are public configuration, not credentials. Never put AWS keys, tokens, passwords, client secrets, or other secrets in a `VITE_` variable, `.env` file intended for public source control, or client code.

Use an approved AWS identity method such as IAM Identity Center/SSO for operators. Keep credentials in the AWS CLI credential provider rather than documentation, source files, or command history. Cognito domain prefix, callback URLs, logout URLs, and CORS origins are deployment parameters. They are public configuration, not secrets. The complete frontend variables and SAM parameters (`AllowedOrigin`, `LocalDevelopmentOrigin`, `CognitoDomainPrefix`, `CognitoCallbackUrls`, and `CognitoLogoutUrls`) are documented in [AWS deployment](AWS_DEPLOYMENT.md); real deployment values remain outside source control.

## Data and logging notes

The current API persists submitted incident and remediation fields and writes audit records to DynamoDB. Avoid putting credentials or unrelated personal data in those fields. Lambda logs default to seven-day retention; staging can set 14 days. Access logs and alarms are opt-in template resources and are not active until deployed.

Demo mode stores demo data in browser `localStorage` and does not affect AWS resources. AWS mode sends supported records to the configured API. Switching modes does not migrate records.

## Review before public or sensitive use

1. Populate and review the public Cognito frontend configuration, then verify login, callback, refresh, logout, role mapping, 401 handling, and 403 handling in staging.
2. Run staging integration tests for JWT signature, issuer, expiration, audience, route authorization, CORS preflight, group membership, and Lambda invocation permissions.
3. Review API exposure, throttling, monitoring, data retention, and incident response controls for the account.
4. Keep remediation execution separate and narrowly permissioned if it is added later; require explicit safeguards and independent verification.
5. Review deployment permissions and Cognito group administration through the organization's identity process; do not store credentials in this repository.
