"""Incident creation, lookup, and status transitions."""

from typing import Any
from uuid import uuid4

from audit import AuditLogger, utc_now
from authorization import ADMIN, APPROVER, RESPONDER, Principal
from errors import AuthorizationError, ConflictError, NotFoundError
from idempotency import create_context, create_record_operation, find_replay
from repository import CreateRecord, DynamoRepository, UpdateRecord
from validation import validate_incident_input

ALLOWED_TRANSITIONS = {
    "Open": {"Investigating", "Mitigated", "Resolved", "False Positive"},
    "Investigating": {"Open", "Mitigated", "Resolved", "False Positive"},
    "Mitigated": {"Investigating", "Resolved", "False Positive"},
    "Resolved": {"Investigating"},
    "False Positive": {"Open"},
}


def timeline_entry(
    title: str,
    detail: str,
    kind: str,
    at: str | None = None,
) -> dict[str, str]:
    return {
        "id": f"TL-{uuid4().hex[:12].upper()}",
        "at": at or utc_now(),
        "title": title,
        "detail": detail,
        "kind": kind,
    }


class IncidentService:
    def __init__(
        self,
        repository: DynamoRepository,
        audit: AuditLogger,
        principal: Principal,
    ) -> None:
        self.repository = repository
        self.audit = audit
        self.principal = principal

    def list(self) -> list[dict[str, Any]]:
        self.principal.require_any_role(ADMIN, RESPONDER, APPROVER)
        incidents = self.repository.list("INCIDENT")
        if self.principal.has_any_role(ADMIN, RESPONDER):
            return incidents

        related_incident_ids = self._proposal_incident_ids()
        return [
            incident
            for incident in incidents
            if incident.get("id") in related_incident_ids
        ]

    def get(self, identifier: str) -> dict[str, Any]:
        self.principal.require_any_role(ADMIN, RESPONDER, APPROVER)
        if not self.principal.has_any_role(ADMIN, RESPONDER):
            if identifier not in self._proposal_incident_ids():
                raise AuthorizationError(
                    "Approvers can view incidents related to remediation proposals."
                )

        stored = self.repository.get("INCIDENT", identifier)
        if not stored:
            raise NotFoundError("Incident", identifier)
        return stored.record

    def create(
        self,
        request_body: Any,
        *,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        self.principal.require_any_role(ADMIN, RESPONDER)
        values = validate_incident_input(request_body)
        idempotency = create_context(
            self.principal.subject,
            "create_incident",
            idempotency_key,
            values,
        )
        stored_idempotency = None
        if idempotency is not None:
            replay, stored_idempotency = find_replay(self.repository, idempotency)
            if replay is not None:
                return replay

        detected_at = utc_now()
        date_key = detected_at[:10].replace("-", "")
        identifier = f"INC-{date_key}-{uuid4().hex[:8].upper()}"
        incident = {
            "id": identifier,
            **values,
            "status": "Open",
            "assignedTo": "Unassigned",
            "source": "Engineer report",
            "cause": (
                "Investigation is pending. "
                "No automated root-cause model is configured."
            ),
            "evidence": ["Incident was reported by an engineer."],
            "confidence": 0,
            "impact": "Impact assessment is pending engineer review.",
            "dependencies": [],
            "detectedAt": detected_at,
            "updatedAt": detected_at,
            "timeline": [
                timeline_entry(
                    "Incident created",
                    "The incident was recorded through the OpsSentinel API.",
                    "info",
                    detected_at,
                )
            ],
        }
        event = {
            "id": f"EVT-{uuid4().hex[:12].upper()}",
            "at": detected_at,
            "source": "OpsSentinel API",
            "type": "Incident reported",
            "severity": incident["severity"],
            "description": incident["title"],
            "incidentId": identifier,
        }
        audit_entry = self.audit.build_entry(
            "Incident created",
            incident["resourceId"],
            identifier,
            "Open",
        )
        creates = [
            CreateRecord("INCIDENT", identifier, incident),
            CreateRecord("EVENT", event["id"], event),
            self.audit.as_create_record(audit_entry),
        ]
        updates: list[UpdateRecord] = []
        if idempotency is not None:
            operation = create_record_operation(
                idempotency,
                stored_idempotency,
                "INCIDENT",
                identifier,
            )
            if isinstance(operation, CreateRecord):
                creates.append(operation)
            else:
                updates.append(operation)

        try:
            self.repository.transact_write(
                creates=creates,
                updates=updates,
                client_request_token=audit_entry["id"],
            )
        except ConflictError:
            if idempotency is None:
                raise

            replay, _ = find_replay(self.repository, idempotency)
            if replay is None:
                raise
            return replay

        return incident

    def update_status(self, identifier: str, request_body: Any) -> dict[str, Any]:
        self.principal.require_any_role(ADMIN, RESPONDER)
        from validation import validate_status_input

        next_status = validate_status_input(request_body)
        stored = self.repository.get("INCIDENT", identifier)
        if not stored:
            raise NotFoundError("Incident", identifier)

        incident = stored.record
        current_status = incident["status"]
        if next_status not in ALLOWED_TRANSITIONS[current_status]:
            raise ConflictError(
                "Incident status cannot change "
                f"from '{current_status}' to '{next_status}'."
            )

        at = utc_now()
        updated = {
            **incident,
            "status": next_status,
            "updatedAt": at,
            "timeline": [
                *incident.get("timeline", []),
                timeline_entry(
                    f"Status changed to {next_status}",
                    f"Status changed from {current_status} to {next_status} "
                    "through the API.",
                    "success" if next_status in {"Mitigated", "Resolved"} else "info",
                    at,
                ),
            ],
        }
        audit_entry = self.audit.build_entry(
            "Incident status changed",
            incident["resourceId"],
            identifier,
            f"{current_status} -> {next_status}",
        )
        self.repository.transact_write(
            creates=(self.audit.as_create_record(audit_entry),),
            updates=(
                UpdateRecord(
                    "INCIDENT",
                    identifier,
                    updated,
                    stored.version,
                ),
            ),
            client_request_token=audit_entry["id"],
        )
        return updated

    def _proposal_incident_ids(self) -> set[str]:
        return {
            remediation["incidentId"]
            for remediation in self.repository.list("REMEDIATION")
            if isinstance(remediation.get("incidentId"), str)
        }
