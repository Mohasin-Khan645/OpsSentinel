# Submission checklist

## Project and documentation

- [ ] README explains the problem, objectives, features, architecture, stack, setup, environment, authentication, roles, API, testing, AWS deployment, security, limitations, and future work.
- [ ] Architecture diagram and workflow documentation match implemented behavior.
- [ ] API contract, staging procedure, security audit, demo script, and limitations are included.
- [ ] Screenshots are captured from the actual application and clearly identify demo or staging mode.
- [ ] No credentials, access tokens, secret values, or unredacted personal data are included.

## Local verification

- [ ] Run backend unit tests and record the exact test count.
- [ ] Run Python compilation.
- [ ] Run frontend tests, TypeScript/Vite production build, and formatting check.
- [ ] Run SAM lint validation and SAM build.
- [ ] Confirm the SAM build output was written outside tracked `.aws-sam/build` artifacts.
- [ ] Verify `public/_headers` is present in the Vite `dist` output and review the CSP against actual staging Cognito/API endpoints.
- [ ] Validate the Wrangler config and SPA fallback. Confirm the target Worker name in Cloudflare before any publish.
- [ ] Run dependency scanning when package registry access is available; do not treat an unavailable audit endpoint as a clean scan.
- [ ] Inspect `git status` and preserve pre-existing user changes. Do not commit generated build output, credentials, `.env` files, or deployment artifacts.

## Staging and security gates

- [ ] Verify AWS CLI identity without displaying credentials.
- [ ] Confirm an approved artifact bucket exists in `ap-south-1` and is writable; do not create one as part of this checklist.
- [ ] Select a unique Cognito domain prefix and approved staging frontend origin.
- [ ] Review a staging-only CloudFormation change set and confirm no production resource is changed or replaced.
- [ ] Deploy only with `ApiStageName=staging` and `ApiExecutionRoleName=opssentinel-staging-api-role` after explicit approval.
- [ ] For staging only, set `EnableDataProtection=true`, `EnableMonitoring=true`, and `LogRetentionDays=14` after reviewing expected backup, log, and alarm costs.
- [ ] Confirm DynamoDB deletion protection and seven-day PITR are active in staging; document how protection will be disabled for approved teardown.
- [ ] Confirm the API access-log format contains no headers, body, source IP, or user claims, and connect alarm actions to an approved notification path if needed.
- [ ] Verify authentication, role access, object-level checks, CORS, API errors, transactions, retries, idempotency, and audit attribution against staging.
- [ ] Review logging, backup/recovery settings, API throttling, IAM permissions, and browser security headers.
- [ ] Keep production deployment and frontend publication as separate, explicitly reviewed work.

## Current status at this sprint

- [x] Local backend/frontend, SAM, security-header config, and formatting checks were run; exact results belong in the current sprint report and staging readiness record.
- [ ] AWS identity is available and valid. The latest recorded check was blocked by the absence of an AWS credential provider.
- [ ] Staging bucket and Cognito domain prefix are approved and verified.
- [ ] Staging stack and frontend integration have been deployed and tested.
- [ ] Production API and Cloudflare frontend are verified against the reviewed release.

Do not mark a cloud item complete based on local source inspection, mocks, a generated build, or a proposed command.
