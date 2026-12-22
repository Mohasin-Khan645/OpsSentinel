# OpsSentinel

OpsSentinel is an operations console with two data modes. Demo mode uses the deterministic local workspace. AWS mode reads and writes persisted incident and remediation records through an API Gateway HTTP API backed by a Python Lambda and DynamoDB. Changing modes never converts demo seed records into AWS records.

The API records incident reports, status changes, remediation requests, approval decisions, and audit entries. It does not ingest CloudWatch metrics, discover AWS resources, execute remediation actions, or verify recovery. Empty resource and recovery lists are reported as empty; they are not filled with sample infrastructure.

## Frontend development

```sh
npm install
npm run dev
```

The default is demo mode. To use the AWS API, create `.env.local` with the API URL returned by SAM:

```dotenv
VITE_DATA_MODE=aws
VITE_API_BASE_URL=https://your-api-id.execute-api.ap-south-1.amazonaws.com/prod
```

Restart Vite after changing environment variables. To return to demo mode, set `VITE_DATA_MODE=demo`; the API URL can remain present. Do not use a trailing slash in the base URL.

## API

Responses use `{ "data": ... }` on success and `{ "error": { "code": ..., "message": ... } }` on failure.

| Method  | Path                         | Purpose                                                |
| ------- | ---------------------------- | ------------------------------------------------------ |
| `GET`   | `/health`                    | Check API and DynamoDB availability                    |
| `GET`   | `/incidents`                 | List persisted incidents, newest first                 |
| `POST`  | `/incidents`                 | Create an engineer reported incident                   |
| `GET`   | `/incidents/{id}`            | Read an incident and timeline                          |
| `PATCH` | `/incidents/{id}/status`     | Change an incident status                              |
| `GET`   | `/resources`                 | List persisted resource records                        |
| `GET`   | `/events`                    | List API recorded events                               |
| `GET`   | `/remediations`              | List remediation requests and decisions                |
| `POST`  | `/remediations`              | Create a remediation request for review                |
| `POST`  | `/remediations/{id}/approve` | Record an approval decision only                       |
| `POST`  | `/remediations/{id}/reject`  | Reject a request with a reason                         |
| `POST`  | `/remediations/{id}/cancel`  | Cancel a pending request                               |
| `GET`   | `/recovery`                  | List persisted recovery records; this API creates none |
| `GET`   | `/audit`                     | Read up to the latest 200 audit entries                |

Incident creation accepts `title`, `description`, `severity`, `category`, `resourceId`, and `environment`. Status updates accept `{ "status": "Investigating" }`. A remediation request accepts `incidentId`, `resourceId`, `action`, `risk`, `reason`, `expected`, `prerequisites`, and `rollback`. Unknown input fields are rejected. The server assigns audit actors; callers cannot select an actor in request bodies.

## Backend checks

Python 3.13 is the Lambda runtime. Run the backend unit tests from the repository root:

```sh
python -m unittest discover -s backend -p "test_*.py" -v
python -m compileall backend
```

The tests use an in-memory DynamoDB table double and do not create AWS resources. `boto3` is supplied by the Lambda runtime; the deployed function imports it only when constructing its DynamoDB repository.

## SAM build and deployment

Install the AWS SAM CLI and configure AWS credentials for the target account before deployment. The template creates a DynamoDB table, an HTTP API, one Lambda function, a seven-day Lambda log group, and a narrowly scoped Lambda IAM role. The API currently has no user authentication, so add an authorizer and production network/access controls before exposing sensitive operational data.

From the repository root, validate and build:

```sh
sam validate --lint
sam build --region ap-south-1
```

Deploy to `ap-south-1`, replacing the example origin with the exact deployed frontend origin:

```sh
sam deploy --guided --region ap-south-1 --stack-name opssentinel-backend --capabilities CAPABILITY_IAM --parameter-overrides ParameterKey=AllowedOrigin,ParameterValue=https://your-frontend.example ParameterKey=ServiceActor,ParameterValue=opssentinel-api
```

Copy the `ApiBaseUrl` stack output into `VITE_API_BASE_URL`, set `VITE_DATA_MODE=aws`, and rebuild the frontend. No AWS resource is created by the frontend build or backend test commands.

## Project layout

- `backend/` contains API routing, validation, services, DynamoDB access, audit records, and unit tests.
- `template.yaml` defines the SAM resources and least-privilege function policy.
- `src/services/contracts.ts` defines the frontend service contract.
- `src/services/demoRepository.ts` owns local demonstration behavior.
- `src/services/awsApiService.ts` calls the API and surfaces connection failures without falling back to demo data.
- `src/features/` contains the route pages and their mode-aware empty and error states.
