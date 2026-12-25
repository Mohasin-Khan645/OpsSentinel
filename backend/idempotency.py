"""Actor-scoped idempotency support for API create operations."""

from dataclasses import dataclass
from hashlib import sha256
import json
import time
from typing import Any

from errors import ConflictError
from repository import CreateRecord, DynamoRepository, StoredRecord, UpdateRecord

IDEMPOTENCY_RETENTION_SECONDS = 24 * 60 * 60


@dataclass(frozen=True)
class IdempotencyContext:
    record_identifier: str
    request_hash: str
    expires_at: int

    def record(self, entity_type: str, entity_identifier: str) -> dict[str, Any]:
        return {
            "requestHash": self.request_hash,
            "entityType": entity_type,
            "entityId": entity_identifier,
            "expiresAt": self.expires_at,
        }


def create_context(
    actor: str,
    operation: str,
    key: str | None,
    request: dict[str, Any],
    *,
    now: int | None = None,
) -> IdempotencyContext | None:
    if key is None:
        return None

    canonical_request = json.dumps(
        request,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    request_hash = sha256(canonical_request.encode("utf-8")).hexdigest()
    identity = f"{actor}\0{operation}\0{key}".encode("utf-8")
    record_identifier = sha256(identity).hexdigest()
    current_time = int(time.time()) if now is None else now

    return IdempotencyContext(
        record_identifier=record_identifier,
        request_hash=request_hash,
        expires_at=current_time + IDEMPOTENCY_RETENTION_SECONDS,
    )


def find_replay(
    repository: DynamoRepository,
    context: IdempotencyContext,
    *,
    now: int | None = None,
) -> tuple[dict[str, Any] | None, StoredRecord | None]:
    stored_key = repository.get(
        "IDEMPOTENCY",
        context.record_identifier,
        consistent_read=True,
    )
    if stored_key is None:
        return None, None

    current_time = int(time.time()) if now is None else now
    expires_at = stored_key.record.get("expiresAt")
    if not isinstance(expires_at, int) or expires_at <= current_time:
        return None, stored_key

    if stored_key.record.get("requestHash") != context.request_hash:
        raise ConflictError(
            "This idempotency key was already used for a different request."
        )

    entity_type = stored_key.record.get("entityType")
    entity_identifier = stored_key.record.get("entityId")
    if not isinstance(entity_type, str) or not isinstance(entity_identifier, str):
        raise RuntimeError("The idempotency record is incomplete.")

    original = repository.get(entity_type, entity_identifier, consistent_read=True)
    if original is None:
        raise RuntimeError("The idempotency record references a missing result.")

    return original.record, stored_key


def create_record_operation(
    context: IdempotencyContext,
    stored_key: StoredRecord | None,
    entity_type: str,
    entity_identifier: str,
) -> CreateRecord | UpdateRecord:
    record = context.record(entity_type, entity_identifier)

    if stored_key is None:
        return CreateRecord("IDEMPOTENCY", context.record_identifier, record)

    return UpdateRecord(
        "IDEMPOTENCY",
        context.record_identifier,
        record,
        stored_key.version,
    )
