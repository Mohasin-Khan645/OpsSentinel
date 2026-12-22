"""Server-authored audit records for operational state changes."""

from datetime import datetime, timezone
from uuid import uuid4
from typing import Any

from repository import DynamoRepository


def utc_now() -> str:
    timestamp = datetime.now(timezone.utc).isoformat(timespec="microseconds")
    return timestamp.replace("+00:00", "Z")


class AuditLogger:
    def __init__(self, repository: DynamoRepository, actor: str) -> None:
        self.repository = repository
        self.actor = actor

    def record(
        self,
        action: str,
        resource: str,
        incident_id: str | None,
        result: str,
    ) -> dict[str, Any]:
        entry = {
            "id": f"AUD-{uuid4().hex[:12].upper()}",
            "at": utc_now(),
            "actor": self.actor,
            "action": action,
            "resource": resource,
            "incidentId": incident_id,
            "result": result,
        }
        self.repository.create("AUDIT", entry["id"], entry)
        return entry
