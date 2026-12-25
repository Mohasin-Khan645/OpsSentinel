import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const wranglerConfiguration = JSON.parse(
  readFileSync(new URL('../../wrangler.json', import.meta.url), 'utf8'),
);
const responseHeaders = readFileSync(new URL('../../public/_headers', import.meta.url), 'utf8');
const infrastructureTemplate = readFileSync(
  new URL('../../template.yaml', import.meta.url),
  'utf8',
);
const deploymentInstructions = readFileSync(
  new URL('../../docs/DEPLOYMENT.md', import.meta.url),
  'utf8',
);

test('Cloudflare Worker serves the Vite single-page application from dist', () => {
  assert.equal(wranglerConfiguration.name, 'opssentinel');
  assert.equal(wranglerConfiguration.assets.directory, './dist');
  assert.equal(wranglerConfiguration.assets.not_found_handling, 'single-page-application');
});

test('Cloudflare security headers support Cognito, API requests, and required fonts', () => {
  const requiredPolicies = [
    "default-src 'self'",
    "script-src 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    'https://cognito-idp.ap-south-1.amazonaws.com',
    'https://*.auth.ap-south-1.amazoncognito.com',
    'https://*.execute-api.ap-south-1.amazonaws.com',
    'https://fonts.googleapis.com',
    'https://fonts.gstatic.com',
  ];

  assert.match(responseHeaders, /Content-Security-Policy:/);

  for (const policy of requiredPolicies) {
    assert.ok(responseHeaders.includes(policy), `Expected security policy: ${policy}`);
  }

  assert.match(responseHeaders, /Referrer-Policy: strict-origin-when-cross-origin/);
  assert.match(responseHeaders, /X-Content-Type-Options: nosniff/);
  assert.match(responseHeaders, /X-Frame-Options: DENY/);
  assert.match(responseHeaders, /Strict-Transport-Security: max-age=31536000/);
  assert.doesNotMatch(responseHeaders, /Authorization|access.token|cognito:groups/i);
});

test('staging protection and monitoring leave production defaults unchanged', () => {
  assert.match(infrastructureTemplate, /EnableDataProtection:\s*Type: String\s*Default: 'false'/);
  assert.match(infrastructureTemplate, /EnableMonitoring:\s*Type: String\s*Default: 'false'/);
  assert.match(infrastructureTemplate, /LogRetentionDays:\s*Type: Number\s*Default: 7/);
  assert.match(infrastructureTemplate, /RecoveryPeriodInDays: 7/);
  assert.match(infrastructureTemplate, /Type: AWS::CloudWatch::Alarm/);
});

test('HTTP API CORS allows both exact application origins and required request headers', () => {
  assert.match(
    infrastructureTemplate,
    /CorsConfiguration:\s+AllowOrigins:\s+- !Ref AllowedOrigin\s+- !Ref LocalDevelopmentOrigin/,
  );
  assert.match(
    deploymentInstructions,
    /ParameterKey=AllowedOrigin,ParameterValue=https:\/\/opssentinel\.mohasinkhan9825\.workers\.dev/,
  );
  assert.match(
    deploymentInstructions,
    /ParameterKey=LocalDevelopmentOrigin,ParameterValue=http:\/\/localhost:5173/,
  );
  assert.match(infrastructureTemplate, /Default: http:\/\/localhost:5173/);
  assert.match(infrastructureTemplate, /AllowMethods:\s+- GET\s+- POST\s+- PATCH\s+- OPTIONS/);
  assert.match(
    infrastructureTemplate,
    /AllowHeaders:\s+- Authorization\s+- Content-Type\s+- Idempotency-Key\s+MaxAge: 600/,
  );
  assert.doesNotMatch(infrastructureTemplate, /AllowOrigins:[\s\S]{0,180}?- ['"]?\*['"]?/);

  const apiConfiguration = infrastructureTemplate.match(
    /OpsSentinelApi:\s+Type: AWS::Serverless::HttpApi\s+Properties:([\s\S]*?)\n  LambdaErrorsAlarm:/,
  );

  assert.ok(apiConfiguration, 'Expected the HTTP API resource configuration.');
  assert.match(apiConfiguration[1], /DefaultAuthorizer: CognitoJwtAuthorizer/);
  assert.match(infrastructureTemplate, /AuthorizationScopes:\s+- opssentinel-api\/access/);
});

test('the HTTP API has a public OPTIONS route and keeps the catch-all route protected', () => {
  const apiProxyEvent = infrastructureTemplate.match(
    /ApiProxy:\s+Type: HttpApi\s+Properties:([\s\S]*?)\n        CorsPreflight:/,
  );
  const corsPreflightEvent = infrastructureTemplate.match(
    /CorsPreflight:\s+Type: HttpApi\s+Properties:([\s\S]*?)\n\s+Outputs:/,
  );

  assert.ok(apiProxyEvent, 'Expected the authenticated catch-all API event.');
  assert.ok(corsPreflightEvent, 'Expected the unauthenticated OPTIONS API event.');
  assert.match(apiProxyEvent[1], /Method: ANY/);
  assert.match(apiProxyEvent[1], /Authorizer: CognitoJwtAuthorizer/);
  assert.match(apiProxyEvent[1], /AuthorizationScopes:\s+- opssentinel-api\/access/);
  assert.match(corsPreflightEvent[1], /Method: OPTIONS/);
  assert.match(corsPreflightEvent[1], /Authorizer: NONE/);
  assert.doesNotMatch(corsPreflightEvent[1], /AuthorizationScopes/);
});

test('API access logs contain only request and response metadata', () => {
  const formatMatch = infrastructureTemplate.match(/^\s+Format: '([^']+)'$/m);

  assert.ok(formatMatch, 'Expected a single-line JSON API access log format.');

  const logRecord = JSON.parse(formatMatch[1]);

  assert.deepEqual(Object.keys(logRecord), [
    'requestId',
    'routeKey',
    'status',
    'responseLatency',
    'responseLength',
  ]);
  assert.doesNotMatch(formatMatch[1], /authorization|token|body|sourceIp|identity/i);
});
