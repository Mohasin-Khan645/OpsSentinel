# Deployment readiness and staging procedure

This document is a staging-only operator checklist. It does not authorize deployment. The existing production stack and frontend must remain untouched until a separate production change has been reviewed and approved.

## Stack isolation

Use stack name `opssentinel-staging` in `ap-south-1`. The template creates new stack-named Cognito, API Gateway, Lambda, DynamoDB, and CloudWatch resources. The IAM role name is global, so set `ApiExecutionRoleName` to `opssentinel-staging-api-role`. Set `ApiStageName` to `staging`; template defaults remain the existing production role name and `prod` stage.

The template keeps `EnableDataProtection=false`, `EnableMonitoring=false`, and `LogRetentionDays=7` by default to preserve existing production behavior. Set `EnableDataProtection=true` for staging to turn on DynamoDB deletion protection and seven-day point-in-time recovery. Set `EnableMonitoring=true` to create access logs and three standard-metric alarms; set `LogRetentionDays=14` to retain staging Lambda and API access logs for 14 days. DynamoDB remains on-demand with server-side encryption enabled. PITR and log ingestion/retention have ongoing cost. Deletion protection blocks table deletion until protection is explicitly disabled through a reviewed stack update.

The Cognito domain prefix and SAM artifact bucket are not created by this template. Choose a unique available domain prefix and use an already approved bucket in `ap-south-1`. Do not assume either exists until an operator has checked it. The API allows the exact Cloudflare Worker origin through `AllowedOrigin` and `http://localhost:5173` through `LocalDevelopmentOrigin`; use these exact Cognito callback values while testing locally:

- `AllowedOrigin=https://opssentinel.mohasinkhan9825.workers.dev`
- `LocalDevelopmentOrigin=http://localhost:5173`
- `CognitoCallbackUrls=http://localhost:5173/auth/callback`
- `CognitoLogoutUrls=http://localhost:5173/`

Set Cognito callback/logout URLs to the approved HTTPS frontend origin when testing from the hosted frontend.

The CloudFormation deployment identity or its configured service role needs the table-update permissions required for PITR and deletion-protection changes, CloudWatch alarm permissions, and API Gateway/CloudWatch Logs delivery permissions when monitoring is enabled. Keep these deployment permissions separate from `ApiExecutionRole`, which is the Lambda runtime role and does not need to configure its own alarms or API access logs.

## Required frontend build settings

After deployment, take the API URL, User Pool ID, app client ID, and hosted UI URL from the staging stack outputs. Configure these public build settings for the staging frontend only:

```dotenv
VITE_DATA_MODE=aws
VITE_API_BASE_URL=<staging-ApiBaseUrl-output>
VITE_AUTH_MODE=cognito
VITE_COGNITO_USER_POOL_ID=<staging-CognitoUserPoolId-output>
VITE_COGNITO_CLIENT_ID=<staging-CognitoAppClientId-output>
VITE_COGNITO_DOMAIN=<staging-CognitoHostedUiUrl-host>
VITE_COGNITO_REDIRECT_SIGN_IN=http://localhost:5173/auth/callback
VITE_COGNITO_REDIRECT_SIGN_OUT=http://localhost:5173/
VITE_COGNITO_REGION=ap-south-1
```

`VITE_` variables are public and must not contain credentials or client secrets. For a hosted frontend, the redirect URLs must use its approved origin. Do not edit `.env.production` to point at staging.

## Cloudflare Workers static assets

The repository now contains a minimal `wrangler.json` for the existing Vite/Workers static-asset architecture. It points to `dist`, enables SPA navigation fallback, and uses Worker name `opssentinel`, inferred from the provided `opssentinel.mohasinkhan9825.workers.dev` URL. Verify the worker name and account subdomain in the Cloudflare dashboard before connecting or deploying; this configuration does not verify the current dashboard settings.

Vite copies `public/_headers` into `dist/_headers`. Cloudflare Workers Static Assets applies the security headers to static asset responses. The policy allows API Gateway and Cognito hosted-UI endpoint hosts in `ap-south-1` through regional wildcards because the staging API ID and Cognito prefix are not known yet; narrow these hosts for deployment-specific builds once the outputs exist. It also allows the Google Fonts hosts used by the current CSS. It permits inline styles for existing React style attributes but disallows inline scripts. Local Vite development does not consume this Cloudflare headers file, so the policy does not alter the local dev server.

The expected Workers Builds commands are `npm run build` and `npx wrangler deploy`; verify the connected build settings before using them. Wrangler is not a project dependency, and no Cloudflare deployment was run. After an approved deployment, confirm the built `dist/_headers` exists and inspect response headers on the Worker URL. Do not publish an unverified CSP or auth change to the live Worker.

## Local validation

Run these from the repository root. To avoid overwriting this checkout's tracked `.aws-sam` build output, a local operator can direct the build to a separate temporary directory:

```powershell
sam validate --lint --template-file template.yaml

$buildDirectory = Join-Path $env:TEMP "opssentinel-staging-build"
sam build --template-file template.yaml --build-dir $buildDirectory
```

Review the generated template and artifacts before deployment. Use the generated `template.yaml` in the selected build directory as the deploy input.

## Staging deployment command

The values in angle brackets are intentionally unresolved because no staging artifact bucket or Cognito domain prefix has been approved. Resolve them only after a valid AWS identity has been checked and the values are available. The command below uses the exact parameter names in `template.yaml` and preserves the project-provided localhost origin. It was prepared for review and has not been run.

```powershell
$buildDirectory = Join-Path $env:TEMP "opssentinel-staging-build"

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

Do not add `--no-confirm-changeset`. If deployment becomes authorized, inspect the proposed CloudFormation change set and confirm it targets only `opssentinel-staging`; stop if it replaces or deletes an unintended resource. Never deploy using `opssentinel-backend` as the stack name for this staging procedure.

## Verification after separately approved deployment

1. Confirm the stack reaches `CREATE_COMPLETE` and its outputs contain the staging API URL and Cognito identifiers.
2. Confirm the API URL ends in `/staging`, the role is `opssentinel-staging-api-role`, and the table and function names derive from `opssentinel-staging`.
3. Configure a staging-only frontend build with the matching API, User Pool, client, domain, origin, and redirects.
4. Verify unauthenticated requests receive `401`, users without a supported group receive `403`, and each role is checked on the backend.
5. Exercise incident creation and a remediation proposal with low-volume test data. Reuse an idempotency key only for a retry of the same operation and body.
6. Confirm that approval records a decision only; this application does not execute infrastructure remediation.
7. Review Lambda permissions, API route authorization, CORS, DynamoDB encryption, TTL, deletion protection, and point-in-time recovery. Confirm API access logs and alarms exist when monitoring is enabled; configure an approved notification action separately if alert delivery is required.

No live AWS integration result should be reported until these checks have actually run against the isolated staging stack.
