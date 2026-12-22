"""Remediation request review and auditable approval decisions."""

from typing import Any
from uuid import uuid4

from audit import AuditLogger, utc_now
from errors import ConflictError, NotFoundError
from repository import DynamoRepository
from services.incidents import timeline_entry
from validation import validate_rejection_input, validate_remediation_input


class RemediationService:
    def __init__(self, repository: DynamoRepository, audit: AuditLogger) -> None:
        self.repository = repository
        self.audit = audit

    def list(self) -> list[dict[str, Any]]:
        return self.repository.list("REMEDIATION")

    def create(self, request_body: Any) -> dict[str, Any]:
        values = validate_remediation_input(request_body)
        incident = self.repository.get("INCIDENT", values["incidentId"])
        if not incident:
            raise NotFoundError("Incident", values["incidentId"])

        requested_at = utc_now()
        identifier = f"REM-{uuid4().hex[:12].upper()}"
        remediation = {
            "id": identifier,
            **values,
            "status": "Pending approval",
            "requestedBy": self.audit.actor,
            "requestedAt": requested_at,
        }
        self.repository.create("REMEDIATION", identifier, remediation)
        self.audit.record(
            "Remediation requested",
            remediation["resourceId"],
            remediation["incidentId"],
            "Pending approval",
        )
        return remediation

    def approve(self, identifier: str) -> dict[str, Any]:
        return self._decide(identifier, "Approved", "Remediation approved", None)

    def reject(self, identifier: str, request_body: Any) -> dict[str, Any]:
        reason = validate_rejection_input(request_body)
        return self._decide(identifier, "Rejected", "Remediation rejected", reason)

    def cancel(self, identifier: str) -> dict[str, Any]:
        return self._decide(identifier, "Cancelled", "Remediation cancelled", None)

    def _decide(
        self,
        identifier: str,
        next_status: str,
        action: str,
        reason: str | None,
    ) -> dict[str, Any]:
        stored = self.repository.get("REMEDIATION", identifier)
        if not stored:
            raise NotFoundError("Remediation", identifier)

        current = stored.record
        if current["status"] != "Pending approval":
            raise ConflictError(
                "Remediation can only be decided while pending approval; "
                f"current status is '{current['status']}'."
            )

        at = utc_now()
        updated = {
            **current,
            "status": next_status,
            "decisionAt": at,
            "decisionBy": self.audit.actor,
        }
        if reason:
            updated["rejectionReason"] = reason

        self.repository.update("REMEDIATION", identifier, updated, stored.version)

        incident_stored = self.repository.get("INCIDENT", current["incidentId"])
        if incident_stored:
            incident = incident_stored.record
            timeline_title = f"Remediation {next_status.lower()}"
            timeline_detail = reason or (
                f"{current['action']} was {next_status.lower()} through the API."
            )
            updated_incident = {
                **incident,
                "updatedAt": at,
                "timeline": [
                    *incident.get("timeline", []),
                    timeline_entry(
                        timeline_title,
                        timeline_detail,
                        "warning" if next_status == "Rejected" else "info",
                        at,
                    ),
                ],
            }
            self.repository.update(
                "INCIDENT",
                current["incidentId"],
                updated_incident,
                incident_stored.version,
            )

        self.audit.record(
            action,
            current["resourceId"],
            current["incidentId"],
            reason or current["action"],
        )
        return updated
