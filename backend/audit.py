"""Server-authored audit records for operational state changes."""

from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from repository import CreateRecord, DynamoRepository


def utc_now() -> str:
    timestamp = datetime.now(timezone.utc).isoformat(timespec="microseconds")
    return timestamp.replace("+00:00", "Z")


class AuditLogger:
    def __init__(self, repository: DynamoRepository, actor: str) -> None:
        self.repository = repository
        self.actor = actor

    def build_entry(
        self,
        action: str,
        resource: str,
        incident_id: str | None,
        result: str,
    ) -> dict[str, Any]:
        return {
            "id": f"AUD-{uuid4().hex[:12].upper()}",
            "at": utc_now(),
            "actor": self.actor,
            "action": action,
            "resource": resource,
            "incidentId": incident_id,
            "result": result,
        }

    def record(
        self,
        action: str,
        resource: str,
        incident_id: str | None,
        result: str,
    ) -> dict[str, Any]:
        entry = self.build_entry(action, resource, incident_id, result)
        self.repository.create("AUDIT", entry["id"], entry)
        return entry

    @staticmethod
    def as_create_record(entry: dict[str, Any]) -> CreateRecord:
        return CreateRecord("AUDIT", entry["id"], entry)
