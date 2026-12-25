# AWS and frontend deployment

This guide documents the backend deployment represented by `template.yaml` and the frontend hosting details available in this checkout. Backend deployment creates or updates AWS resources. Review the CloudFormation changeset and account/region before approving a deployment.

The source contains Cognito, frontend authentication, and backend authorization configuration, but this phase has not deployed or integration-tested it. Do not deploy this protected API configuration to production for normal use until the frontend public configuration is populated and staging integration tests are complete. The commands below describe a future operator action; they were not run as part of this code change.

## Deployment values

| Setting              | Value                                                          |
| -------------------- | -------------------------------------------------------------- |
| AWS region           | `ap-south-1`                                                   |
| CloudFormation stack | `opssentinel-backend`                                          |
| Lambda function      | `opssentinel-backend-api`                                      |
| DynamoDB table       | `opssentinel-backend-records`                                  |
| API base URL         | `https://7we3ub2hzl.execute-api.ap-south-1.amazonaws.com/prod` |
| SAM artifact bucket  | `opssentinel-sam-artifacts-555744195060`                       |
| Live frontend        | `https://opssentinel.mohasinkhan9825.workers.dev/`             |

The resource names above correspond to the provided deployment and the template's `${AWS::StackName}` naming. Verify the stack outputs and resources in the target account before using these values; another account or stack can have a different API ID.

## Prerequisites and AWS identity

- AWS CLI and AWS SAM CLI installed and available in PowerShell.
- A supported Python runtime for SAM's local build process and Node.js/npm for the frontend.
- An AWS identity authorized to deploy CloudFormation, the SAM resources, Cognito User Pool resources, API Gateway authorizer, Lambda/IAM, DynamoDB, CloudWatch Logs, and upload to the artifact bucket.
- The artifact bucket must already exist, be in `ap-south-1`, and be writable by the deployment identity.

Use your organization's approved credential provider. For IAM Identity Center/SSO, set the profile name to your configured profile and sign in:

```powershell
$awsProfile = "opssentinel"
aws sso login --profile $awsProfile
aws sts get-caller-identity --profile $awsProfile
$env:AWS_PROFILE = $awsProfile
$env:AWS_DEFAULT_REGION = "ap-south-1"
```

If you use another AWS credential provider, omit `aws sso login` and set `AWS_PROFILE` to a configured profile or rely on the provider's normal credential chain. Never place credentials in this repository or in a command example.

Verify the tools and target region:

```powershell
aws --version
sam --version
aws configure get region --profile $awsProfile
```

The explicit `--region ap-south-1` on deployment and inspection commands remains authoritative even if the profile's default region differs.

## Check the artifact bucket

Confirm the configured bucket is available and check its location:

```powershell
aws s3api head-bucket `
  --bucket opssentinel-sam-artifacts-555744195060 `
  --region ap-south-1

aws s3api get-bucket-location `
  --bucket opssentinel-sam-artifacts-555744195060
```

The `head-bucket` command must succeed for the current identity. The bucket location should resolve to `ap-south-1` (`GetBucketLocation` reports `ap-south-1` as `ap-south-1`). If the bucket is missing, in another region, or not writable, stop and use an approved bucket configured in the target region.

## Validate, build, and deploy the backend

From the repository root, validate the SAM template and prepare the Lambda artifact:

```powershell
sam validate --lint --template-file template.yaml

$buildDirectory = Join-Path $env:TEMP "opssentinel-production-build"
sam build --template-file template.yaml --build-dir $buildDirectory
```

For a future deployment, pass the exact hosted frontend origin, a unique Cognito domain prefix for `ap-south-1`, and exact callback/logout URLs. Production URLs must use HTTPS and match the browser configuration. The template defaults for callback/logout are localhost development URLs; they are not production values. `CognitoDomainPrefix` has no default because the chosen value must be available in the target region. API CORS allows the configured `AllowedOrigin` and `LocalDevelopmentOrigin` values.

```powershell
sam deploy `
  --template-file (Join-Path $buildDirectory "template.yaml") `
  --stack-name opssentinel-backend `
  --region ap-south-1 `
  --s3-bucket opssentinel-sam-artifacts-555744195060 `
  --capabilities CAPABILITY_NAMED_IAM `
  --parameter-overrides `
    ParameterKey=AllowedOrigin,ParameterValue=https://<production-frontend-origin> `
    ParameterKey=LocalDevelopmentOrigin,ParameterValue=http://localhost:5173 `
    ParameterKey=CognitoDomainPrefix,ParameterValue=<unique-domain-prefix> `
    ParameterKey=CognitoCallbackUrls,ParameterValue=https://<production-frontend-origin>/auth/callback `
    ParameterKey=CognitoLogoutUrls,ParameterValue=https://<production-frontend-origin>/
```

`CAPABILITY_NAMED_IAM` is needed because the template gives the Lambda role the fixed name `opssentinel-backend-execution-role`. A role with that name must not already be owned by another stack or unrelated deployment. Review the changeset before confirming the deployment. The `sam deploy` command writes a CloudFormation stack; it is not a local check.

The template creates a `prod` API stage by default and outputs `ApiBaseUrl`, the Cognito User Pool ID, public app client ID, and hosted UI URL. It configures the exact hosted and local development origins, and allows `Authorization`, `Content-Type`, and `Idempotency-Key` headers. The JWT authorizer protects `/health` and every application route; API Gateway handles CORS preflight without invoking the Lambda. Do not create an unauthenticated fallback route. The SAM Lambda event references this specific `ApiId`, so SAM generates a Lambda invoke permission scoped to the configured API route. The Lambda execution role does not need Cognito permissions because API Gateway supplies verified claims.

The database protection and monitoring parameters default to production-preserving values: `EnableDataProtection=false`, `EnableMonitoring=false`, and `LogRetentionDays=7`. The staging-only procedure in [DEPLOYMENT.md](DEPLOYMENT.md) explicitly enables PITR, deletion protection, access logs, alarms, and 14-day log retention. Enabling PITR and log retention has ongoing cost; deletion protection also requires an explicit disable operation before table teardown.

## Verify the deployed stack

Check stack status and retrieve the API output:

```powershell
aws cloudformation describe-stacks `
  --stack-name opssentinel-backend `
  --region ap-south-1 `
  --query "Stacks[0].StackStatus" `
  --output text

$apiBase = aws cloudformation describe-stacks `
  --stack-name opssentinel-backend `
  --region ap-south-1 `
  --query "Stacks[0].Outputs[?OutputKey=='ApiBaseUrl'].OutputValue | [0]" `
  --output text

$apiBase
```

The stack should reach `CREATE_COMPLETE` or `UPDATE_COMPLETE`. The Cognito resources in the current source are not proof that these resources exist in AWS. The template adds authentication resources without changing the DynamoDB schema; existing records and historical audit actor values are not rewritten. Inspect any future changeset to ensure it does not replace the table or other data-bearing resources. Confirm the named resources and outputs only after an approved staging deployment:

```powershell
aws lambda get-function-configuration `
  --function-name opssentinel-backend-api `
  --region ap-south-1 `
  --query "{State:State,Runtime:Runtime,Role:Role}" `
  --output table

aws dynamodb describe-table `
  --table-name opssentinel-backend-records `
  --region ap-south-1 `
  --query "{Status:Table.TableStatus,IndexNames:Table.GlobalSecondaryIndexes[].IndexName}" `
  --output json
```

Verify the protected health route with an access token from the Cognito PKCE flow:

```powershell
curl.exe --include --header "Authorization: Bearer $accessToken" "$apiBase/health"
```

```powershell
$health = Invoke-RestMethod -Method Get -Uri "$apiBase/health" -Headers @{ Authorization = "Bearer $accessToken" }
$health.data
```

Expect HTTP `200` and `data.status` equal to `ok`. This is a DynamoDB reachability check, not live service telemetry. The API reference contains record-write examples; those writes persist and there is no delete endpoint, so use a suitable test environment.

## Configure and deploy the frontend

The existing frontend build configuration uses:

```dotenv
VITE_DATA_MODE=aws
VITE_API_BASE_URL=https://7we3ub2hzl.execute-api.ap-south-1.amazonaws.com/prod
```

These values configure the API target and data mode. This file does not contain the Cognito public values required for AWS login, and the frontend will show an authentication configuration error until those values are supplied by the deployment build environment or an uncommitted environment file. The backend and frontend changes in source do not prove that Cognito resources or the protected API are deployed.

Set the following public values to match the Cognito outputs, configured domain, and exact browser URLs:

```dotenv
VITE_AUTH_MODE=cognito
VITE_COGNITO_USER_POOL_ID=<user-pool-id>
VITE_COGNITO_CLIENT_ID=<public-app-client-id>
VITE_COGNITO_DOMAIN=<hosted-ui-domain>
VITE_COGNITO_REDIRECT_SIGN_IN=https://<frontend-origin>/auth/callback
VITE_COGNITO_REDIRECT_SIGN_OUT=https://<frontend-origin>/
VITE_COGNITO_REGION=ap-south-1
```

The app client is public and must not have a client secret. Do not place AWS credentials, client secrets, or tokens in Vite variables.

Use the actual `ApiBaseUrl` output if it differs. Keep the base URL free of a trailing slash. `VITE_` values are compiled into public JavaScript and must not contain secrets. Build the frontend from the repository root:

```powershell
npm.cmd ci
npm.cmd run build
```

The static frontend output is `dist/`. Verify the CORS `AllowedOrigin` parameter matches the production host and `LocalDevelopmentOrigin` matches the local browser origin, then open the deployed frontend and confirm it reports AWS mode and can load API-backed records. The live application URL supplied for this project is `https://opssentinel.mohasinkhan9825.workers.dev/`.

### Cloudflare and GitHub integration

The supplied live URL is a Cloudflare Workers URL. This repository checkout contains no `wrangler.json`, `wrangler.jsonc`, `wrangler.toml`, or Cloudflare deployment workflow, so it does not establish the current Worker name, GitHub production branch, build/deploy commands, or whether the live site is connected to this repository. Check the existing Cloudflare dashboard configuration before changing or reconnecting the production Worker.

The repository now includes `wrangler.json` for Workers Static Assets, with Vite's `dist/` output and SPA fallback, plus `public/_headers` for CSP and security headers. The Worker name `opssentinel` is inferred from the supplied workers.dev URL and must be confirmed in the Cloudflare dashboard. For Workers Builds, verify the build command `npm run build` and deploy command `npx wrangler deploy`; Wrangler is not a package dependency. Follow the current [Workers Builds configuration guide](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/), [Static Assets guide](https://developers.cloudflare.com/workers/static-assets/), and [Static Assets headers guide](https://developers.cloudflare.com/workers/static-assets/headers/). Do not publish until the Worker target and header responses have been checked.

Set `VITE_DATA_MODE=aws`, `VITE_API_BASE_URL`, and all required Cognito public values as production build-time variables in the connected deployment configuration. Configure the API's `AllowedOrigin` to the exact hosted frontend origin and use matching Cognito callback/logout URLs. Verify authentication and protected API access in staging before any production cutover. Do not add Cloudflare or AWS secrets to Vite variables.

## Common deployment problems

| Symptom                                           | Checks                                                                                                                                                                                  |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CloudFormation rejects IAM capabilities           | The template names the role. Include `--capabilities CAPABILITY_NAMED_IAM`.                                                                                                             |
| Role creation reports a name conflict             | `opssentinel-backend-execution-role` is fixed and must be available to this stack. Identify the existing owner before changing or removing anything.                                    |
| SAM cannot upload artifacts                       | Confirm bucket existence, region `ap-south-1`, S3 permissions, and the selected AWS profile.                                                                                            |
| API health returns `503 DEPENDENCY_UNAVAILABLE`   | Inspect Lambda logs and confirm the stack's table exists, the Lambda `TABLE_NAME` is correct, and the execution role can read the table.                                                |
| Browser reports a CORS or network error           | Confirm `AllowedOrigin` or `LocalDevelopmentOrigin` exactly matches the browser origin and the API URL includes `/prod`. PowerShell/curl success alone does not test browser CORS.      |
| Frontend loads but API records are empty          | Confirm `VITE_DATA_MODE=aws`, the API base URL, a successful health check, and whether the requested collection has a backend writer. Resources and recovery may legitimately be empty. |
| Cloudflare build does not publish the Vite output | Confirm the build produces `dist/` and that the Worker has a valid Wrangler Static Assets configuration pointing to it. This repository does not currently include that configuration.  |

For endpoint body fields, error codes, and request examples, see the [API reference](API_REFERENCE.md). For local checks that do not deploy anything, see [Testing](TESTING.md).
