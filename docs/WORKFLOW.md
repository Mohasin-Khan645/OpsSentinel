# Operational workflow

OpsSentinel records engineer-reported incidents and remediation review decisions. It does not automatically detect incidents, identify root cause, or execute approved actions.

## Incident management

An engineer creates an incident with a title, description, severity, category, resource ID, and environment. The API assigns an ID, starts the status at `Open`, adds initial context and a timeline entry, and writes an event and audit record. The API does not infer a root cause or impact: those fields initially state that engineer investigation or assessment is pending.

The incident status endpoint accepts one of the supported status values, then checks the transition against this graph:

```mermaid
stateDiagram-v2
    [*] --> Open
    Open --> Investigating
    Open --> Mitigated
    Open --> Resolved
    Open --> FalsePositive: False Positive
    Investigating --> Open
    Investigating --> Mitigated
    Investigating --> Resolved
    Investigating --> FalsePositive: False Positive
    Mitigated --> Investigating
    Mitigated --> Resolved
    Mitigated --> FalsePositive: False Positive
    Resolved --> Investigating
    FalsePositive --> Open: Open
```

A successful status update appends a timeline entry and writes an audit record. A status value can be valid but still be rejected with `409 INVALID_TRANSITION` when that edge is not allowed.

Incident detail and timeline data describe records submitted through the application. There is no automatic investigation or live event stream. Event records are written when the API creates incidents.

## Remediation review

A proposal must refer to an incident that exists in the same API data store. It includes the target resource ID, action text, risk (`Low`, `Medium`, or `High`), reason, expected outcome, prerequisites, and rollback notes. The API stores it with `Pending approval` status and records the request in audit history.

A pending proposal may be approved, rejected with a reason, or cancelled. A decision records its time and the configured server actor, updates the incident timeline, and adds an audit entry. Proposals that are no longer pending cannot receive another decision.

**Remediation approval currently records an approval decision only. It does not execute a real AWS infrastructure operation.** There is no executor or recovery verification in the backend. An approved record must not be interpreted as a completed AWS change.

## Audit history

The API writes audit records for:

- Incident creation.
- Incident status changes.
- Remediation requests.
- Remediation approval, rejection, or cancellation.

Each record has an ID, timestamp, actor, action, resource, optional incident ID, and result. New authenticated backend actions use the verified Cognito `sub`; a caller cannot set the actor in a request body. Older entries retain their original service actor string. `GET /audit` is restricted to ADMIN and returns up to the latest 200 records in newest-first order.

## Sequence diagram

```mermaid
sequenceDiagram
    actor Engineer
    participant UI as OpsSentinel browser UI
    participant API as API Gateway and Lambda
    participant DB as DynamoDB

    Engineer->>UI: Submit incident fields
    UI->>API: POST /incidents
    API->>DB: Store incident, event, and audit record
    API-->>UI: 201 data with incident
    Engineer->>UI: Change incident status
    UI->>API: PATCH /incidents/{id}/status
    API->>DB: Conditionally update incident; append timeline and audit
    API-->>UI: 200 data with updated incident
    Engineer->>UI: Submit remediation proposal
    UI->>API: POST /remediations
    API->>DB: Store pending proposal and audit record
    API-->>UI: 201 data with pending proposal
    Engineer->>UI: Review and choose approve, reject, or cancel
    UI->>API: POST the matching approve, reject, or cancel route
    API->>DB: Store decision; append incident timeline and audit
    API-->>UI: 200 data with decided proposal
```

The final step writes a review decision only. It has no outgoing call to an AWS service that changes infrastructure.
