"""Incident creation, lookup, and status transitions."""

from typing import Any
from uuid import uuid4

from audit import AuditLogger, utc_now
from errors import ConflictError, NotFoundError
from repository import DynamoRepository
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
    def __init__(self, repository: DynamoRepository, audit: AuditLogger) -> None:
        self.repository = repository
        self.audit = audit

    def list(self) -> list[dict[str, Any]]:
        return self.repository.list("INCIDENT")

    def get(self, identifier: str) -> dict[str, Any]:
        stored = self.repository.get("INCIDENT", identifier)
        if not stored:
            raise NotFoundError("Incident", identifier)
        return stored.record

    def create(self, request_body: Any) -> dict[str, Any]:
        values = validate_incident_input(request_body)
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
        self.repository.create("INCIDENT", identifier, incident)
        event = {
            "id": f"EVT-{uuid4().hex[:12].upper()}",
            "at": detected_at,
            "source": "OpsSentinel API",
            "type": "Incident reported",
            "severity": incident["severity"],
            "description": incident["title"],
            "incidentId": identifier,
        }
        self.repository.create("EVENT", event["id"], event)
        self.audit.record(
            "Incident created",
            incident["resourceId"],
            identifier,
            "Open",
        )
        return incident

    def update_status(self, identifier: str, request_body: Any) -> dict[str, Any]:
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
        self.repository.update("INCIDENT", identifier, updated, stored.version)
        self.audit.record(
            "Incident status changed",
            incident["resourceId"],
            identifier,
            f"{current_status} -> {next_status}",
        )
        return updated
