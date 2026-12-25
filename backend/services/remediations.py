"""Remediation request review and auditable approval decisions."""

from typing import Any
from uuid import uuid4

from audit import AuditLogger, utc_now
from authorization import ADMIN, APPROVER, RESPONDER, Principal
from errors import AuthorizationError, ConflictError, NotFoundError
from idempotency import create_context, create_record_operation, find_replay
from repository import CreateRecord, DynamoRepository, ExistingRecord, UpdateRecord
from services.incidents import timeline_entry
from validation import validate_rejection_input, validate_remediation_input


class RemediationService:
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
        remediations = self.repository.list("REMEDIATION")
        if self.principal.has_any_role(ADMIN, APPROVER):
            return remediations

        return [
            remediation
            for remediation in remediations
            if remediation.get("requestedBy") == self.principal.subject
        ]

    def get(self, identifier: str) -> dict[str, Any]:
        self.principal.require_any_role(ADMIN, RESPONDER, APPROVER)
        stored = self.repository.get("REMEDIATION", identifier)
        if not stored:
            raise NotFoundError("Remediation", identifier)

        self._require_view_access(stored.record)
        return stored.record

    def create(
        self,
        request_body: Any,
        *,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        self.principal.require_any_role(ADMIN, RESPONDER)
        values = validate_remediation_input(request_body)
        idempotency = create_context(
            self.principal.subject,
            "create_remediation",
            idempotency_key,
            values,
        )
        stored_idempotency = None
        if idempotency is not None:
            replay, stored_idempotency = find_replay(self.repository, idempotency)
            if replay is not None:
                return replay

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
        audit_entry = self.audit.build_entry(
            "Remediation requested",
            remediation["resourceId"],
            remediation["incidentId"],
            "Pending approval",
        )
        creates = [
            CreateRecord("REMEDIATION", identifier, remediation),
            self.audit.as_create_record(audit_entry),
        ]
        updates: list[UpdateRecord] = []
        if idempotency is not None:
            operation = create_record_operation(
                idempotency,
                stored_idempotency,
                "REMEDIATION",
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
                required_records=(ExistingRecord("INCIDENT", values["incidentId"]),),
                client_request_token=audit_entry["id"],
            )
        except ConflictError:
            if idempotency is None:
                raise

            replay, _ = find_replay(self.repository, idempotency)
            if replay is None:
                raise
            return replay

        return remediation

    def approve(self, identifier: str) -> dict[str, Any]:
        self.principal.require_any_role(ADMIN, APPROVER)
        return self._decide(identifier, "Approved", "Remediation approved", None)

    def reject(self, identifier: str, request_body: Any) -> dict[str, Any]:
        self.principal.require_any_role(ADMIN, APPROVER)
        reason = validate_rejection_input(request_body)
        return self._decide(identifier, "Rejected", "Remediation rejected", reason)

    def cancel(self, identifier: str) -> dict[str, Any]:
        self.principal.require_any_role(ADMIN, RESPONDER)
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
        if next_status == "Cancelled":
            self._require_cancel_access(current)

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

        incident_stored = self.repository.get("INCIDENT", current["incidentId"])
        updates = [UpdateRecord("REMEDIATION", identifier, updated, stored.version)]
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
            updates.append(
                UpdateRecord(
                    "INCIDENT",
                    current["incidentId"],
                    updated_incident,
                    incident_stored.version,
                )
            )

        audit_entry = self.audit.build_entry(
            action,
            current["resourceId"],
            current["incidentId"],
            reason or current["action"],
        )
        self.repository.transact_write(
            creates=(self.audit.as_create_record(audit_entry),),
            updates=updates,
            client_request_token=audit_entry["id"],
        )
        return updated

    def _require_view_access(self, remediation: dict[str, Any]) -> None:
        if self.principal.has_any_role(ADMIN, APPROVER):
            return
        if remediation.get("requestedBy") != self.principal.subject:
            raise AuthorizationError(
                "Responders can view only remediation proposals they submitted."
            )

    def _require_cancel_access(self, remediation: dict[str, Any]) -> None:
        if self.principal.has_any_role(ADMIN):
            return
        if remediation.get("requestedBy") != self.principal.subject:
            raise AuthorizationError(
                "Responders can cancel only remediation proposals they submitted."
            )
