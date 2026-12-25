"""DynamoDB persistence with conditional writes for state transitions."""

from collections.abc import Mapping
from dataclasses import dataclass
import json
import logging
import re
from typing import Any, Callable, Sequence

from errors import ConflictError

INDEX_NAME = "EntityTimeIndex"
LOGGER = logging.getLogger(__name__)

TRANSACTION_REASON_CODES = {
    "ConditionalCheckFailed",
    "ItemCollectionSizeLimitExceeded",
    "None",
    "ProvisionedThroughputExceeded",
    "ThrottlingError",
    "TransactionConflict",
    "ValidationError",
}

MAX_DIAGNOSTIC_MESSAGE_LENGTH = 512
DIAGNOSTIC_REDACTIONS = (
    (
        re.compile(
            r"\b(?:eyJ[A-Za-z0-9_-]+\.){2}[A-Za-z0-9_-]+\b",
            re.IGNORECASE,
        ),
        "[REDACTED_JWT]",
    ),
    (
        re.compile(r"\b(?:AKIA|ASIA)[A-Z0-9]{16}\b"),
        "[REDACTED_AWS_ACCESS_KEY]",
    ),
    (
        re.compile(
            r"\b(?:AWS_SECRET_ACCESS_KEY|AWS_SESSION_TOKEN|"
            r"AWS_ACCESS_KEY_ID)\b\s*[:=]\s*[^\s,;]+",
            re.IGNORECASE,
        ),
        "[REDACTED_AWS_CREDENTIAL]",
    ),
    (
        re.compile(r"\bBearer\s+[^\s,;]+", re.IGNORECASE),
        "Bearer [REDACTED]",
    ),
    (
        re.compile(r"[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}", re.IGNORECASE),
        "[REDACTED_EMAIL]",
    ),
    (
        re.compile(
            r"\b(password|secret|token|authorization)\b(\s*[:=]\s*)[^\s,;]+",
            re.IGNORECASE,
        ),
        r"\1\2[REDACTED]",
    ),
)


def _transaction_reason_category(code: str, message: Any) -> str:
    if code != "ValidationError" or not isinstance(message, str):
        return code.lower()

    normalized_message = message.casefold()
    categories = (
        (
            "index_key_type_mismatch",
            ("type mismatch for index key", "index key type mismatch"),
        ),
        (
            "key_schema_mismatch",
            ("provided key element", "does not match the schema"),
        ),
        (
            "condition_expression_invalid",
            ("condition expression", "invalid"),
        ),
        (
            "update_expression_invalid",
            ("update expression", "invalid"),
        ),
        (
            "item_size_limit",
            ("item size", "maximum allowed size"),
        ),
        (
            "empty_attribute_value",
            ("empty string", "attribute value"),
        ),
        (
            "attribute_value_invalid",
            ("attribute value", "invalid"),
        ),
    )
    for category, required_fragments in categories:
        if all(fragment in normalized_message for fragment in required_fragments):
            return category

    return "validation_error_unclassified"


def _transaction_diagnostic_summary(
    error: Exception,
    operations: Sequence["TransactionOperation"],
) -> str:
    reasons = _cancellation_reasons(error)
    if not isinstance(reasons, list):
        return "reason_codes=unavailable"

    details: list[str] = []
    operation_messages: list[str] = []
    for index, operation in enumerate(operations):
        reason = reasons[index] if index < len(reasons) else {}
        if not isinstance(reason, Mapping):
            reason = {}

        raw_code = reason.get("Code")
        code = (
            raw_code
            if isinstance(raw_code, str) and raw_code in TRANSACTION_REASON_CODES
            else "Unknown"
        )
        raw_message = reason.get("Message")
        category = _transaction_reason_category(code, raw_message)
        details.append(f"{operation.entity_type}:{code}:{category}")

        if code != "None":
            safe_message = _safe_diagnostic_message(raw_message)
            operation_messages.append(
                "operation_index=%s operation=%s code=%s message=%s"
                % (index, operation.entity_type, code, safe_message)
            )

    summary = ",".join(details)
    if operation_messages:
        summary += f" operation_details=[{' | '.join(operation_messages)}]"
    return summary


def _cancellation_reasons(error: Exception) -> list[Any] | None:
    response = getattr(error, "response", None)
    if isinstance(response, Mapping):
        reasons = response.get("CancellationReasons")
        if isinstance(reasons, list):
            return reasons

    for attribute_name in ("cancellation_reasons", "CancellationReasons"):
        reasons = getattr(error, attribute_name, None)
        if isinstance(reasons, list):
            return reasons

    return None


def _safe_diagnostic_message(message: Any) -> str:
    if not isinstance(message, str) or not message.strip():
        return "unavailable"

    sanitized = re.sub(r"[\x00-\x1f\x7f]+", " ", message).strip()
    sanitized = re.sub(r"\s+", " ", sanitized)
    for pattern, replacement in DIAGNOSTIC_REDACTIONS:
        sanitized = pattern.sub(replacement, sanitized)

    if len(sanitized) > MAX_DIAGNOSTIC_MESSAGE_LENGTH:
        sanitized = sanitized[:MAX_DIAGNOSTIC_MESSAGE_LENGTH] + "…"

    return json.dumps(sanitized, ensure_ascii=True)


@dataclass(frozen=True)
class KeyCondition:
    name: str
    value: str


class SimpleKey:
    """Test-only key builder used when a table is injected without boto3."""

    def __init__(self, name: str) -> None:
        self.name = name

    def eq(self, value: str) -> KeyCondition:
        return KeyCondition(self.name, value)


@dataclass(frozen=True)
class StoredRecord:
    record: dict[str, Any]
    version: int


@dataclass(frozen=True)
class ExistingRecord:
    entity_type: str
    identifier: str


@dataclass(frozen=True)
class CreateRecord:
    entity_type: str
    identifier: str
    record: dict[str, Any]


@dataclass(frozen=True)
class UpdateRecord:
    entity_type: str
    identifier: str
    record: dict[str, Any]
    expected_version: int


TransactionOperation = ExistingRecord | CreateRecord | UpdateRecord
TransactionExecutor = Callable[[Sequence[TransactionOperation], str | None], None]


class DynamoRepository:
    def __init__(
        self,
        table: Any | None = None,
        key_condition_factory: Callable[[str], Any] | None = None,
        *,
        table_name: str | None = None,
        region: str | None = None,
        transaction_executor: TransactionExecutor | None = None,
    ) -> None:
        if table is None:
            import boto3
            from boto3.dynamodb.conditions import Key

            if not table_name:
                raise ValueError("table_name is required when no table is injected.")
            resource = boto3.resource("dynamodb", region_name=region)
            table = resource.Table(table_name)
            key_condition_factory = key_condition_factory or Key
        else:
            key_condition_factory = key_condition_factory or SimpleKey

        self.table = table
        self.key_condition_factory = key_condition_factory
        self.transaction_executor = (
            transaction_executor or self._execute_dynamodb_transaction
        )

    def get(
        self,
        entity_type: str,
        identifier: str,
        *,
        consistent_read: bool = False,
    ) -> StoredRecord | None:
        response = self.table.get_item(
            Key=self._key(entity_type, identifier),
            ConsistentRead=consistent_read,
        )
        item = response.get("Item")
        if not item:
            return None
        return StoredRecord(
            record=dict(item["record"]),
            version=int(item.get("version", 1)),
        )

    def list(self, entity_type: str, limit: int = 500) -> list[dict[str, Any]]:
        if limit <= 0:
            return []

        condition = self.key_condition_factory("gsi1pk").eq(entity_type)
        records: list[dict[str, Any]] = []
        start_key: dict[str, Any] | None = None
        while len(records) < limit:
            query: dict[str, Any] = {
                "IndexName": INDEX_NAME,
                "KeyConditionExpression": condition,
                "ScanIndexForward": False,
                "Limit": min(100, limit - len(records)),
            }
            if start_key:
                query["ExclusiveStartKey"] = start_key

            response = self.table.query(**query)
            records.extend(dict(item["record"]) for item in response.get("Items", []))
            start_key = response.get("LastEvaluatedKey")
            if not start_key:
                break

        return records[:limit]

    def create(self, entity_type: str, identifier: str, record: dict[str, Any]) -> None:
        item = self._item(entity_type, identifier, record, version=1)
        try:
            self.table.put_item(
                Item=item,
                ConditionExpression="attribute_not_exists(pk)",
            )
        except Exception as error:
            if self._is_conditional_failure(error):
                raise ConflictError(
                    f"{entity_type.lower()} '{identifier}' already exists."
                ) from error
            raise

    def update(
        self,
        entity_type: str,
        identifier: str,
        record: dict[str, Any],
        expected_version: int,
    ) -> None:
        item = self._item(entity_type, identifier, record, version=expected_version + 1)
        try:
            self.table.put_item(
                Item=item,
                ConditionExpression="version = :expected_version",
                ExpressionAttributeValues={":expected_version": expected_version},
            )
        except Exception as error:
            if self._is_conditional_failure(error):
                raise ConflictError(
                    "The record changed during this request. Refresh and retry."
                ) from error
            raise

    def transact_write(
        self,
        *,
        creates: Sequence[CreateRecord] = (),
        updates: Sequence[UpdateRecord] = (),
        required_records: Sequence[ExistingRecord] = (),
        client_request_token: str | None = None,
    ) -> None:
        operations: list[TransactionOperation] = [
            *required_records,
            *creates,
            *updates,
        ]

        if not operations:
            raise ValueError(
                "A DynamoDB transaction must contain at least one operation."
            )

        try:
            self.transaction_executor(operations, client_request_token)
        except Exception as error:
            response = getattr(error, "response", {})
            error_details = (
                response.get("Error", {}) if isinstance(response, dict) else {}
            )
            if (
                isinstance(error_details, dict)
                and error_details.get("Code") == "TransactionCanceledException"
            ):
                LOGGER.error(
                    "dynamodb_transaction_canceled operation_reasons=%s",
                    _transaction_diagnostic_summary(error, operations),
                )
            if self._is_transaction_conditional_failure(error):
                raise ConflictError(
                    "The record changed or already exists. Refresh and retry."
                ) from error
            raise

    def _execute_dynamodb_transaction(
        self,
        operations: Sequence[TransactionOperation],
        client_request_token: str | None,
    ) -> None:
        from boto3.dynamodb.types import TypeSerializer

        serializer = TypeSerializer()
        transact_items: list[dict[str, Any]] = []

        for operation in operations:
            if isinstance(operation, ExistingRecord):
                transact_items.append(
                    {
                        "ConditionCheck": {
                            "TableName": self.table.name,
                            "Key": self._serialize_item(
                                self._key(operation.entity_type, operation.identifier),
                                serializer,
                            ),
                            "ConditionExpression": "attribute_exists(pk)",
                        }
                    }
                )
                continue

            if isinstance(operation, CreateRecord):
                item = self._item(
                    operation.entity_type,
                    operation.identifier,
                    operation.record,
                    version=1,
                )
                transact_items.append(
                    {
                        "Put": {
                            "TableName": self.table.name,
                            "Item": self._serialize_item(item, serializer),
                            "ConditionExpression": "attribute_not_exists(pk)",
                        }
                    }
                )
                continue

            item = self._item(
                operation.entity_type,
                operation.identifier,
                operation.record,
                version=operation.expected_version + 1,
            )
            transact_items.append(
                {
                    "Put": {
                        "TableName": self.table.name,
                        "Item": self._serialize_item(item, serializer),
                        "ConditionExpression": "version = :expected_version",
                        "ExpressionAttributeValues": {
                            ":expected_version": serializer.serialize(
                                operation.expected_version
                            )
                        },
                    }
                }
            )

        request: dict[str, Any] = {"TransactItems": transact_items}
        if client_request_token:
            request["ClientRequestToken"] = client_request_token

        key_type_summary = self._validate_transaction_key_types(transact_items)
        LOGGER.info(
            "dynamodb_transaction_key_types operations=%s",
            key_type_summary,
        )
        self.table.meta.client.transact_write_items(**request)

    @staticmethod
    def _validate_transaction_key_types(
        transact_items: Sequence[dict[str, Any]],
    ) -> str:
        operation_summaries: list[str] = []

        for operation_index, transaction_item in enumerate(transact_items):
            if len(transaction_item) != 1:
                raise ValueError(
                    "A DynamoDB transaction item must contain one operation."
                )

            operation_name, operation_body = next(iter(transaction_item.items()))
            if not isinstance(operation_body, Mapping):
                raise ValueError(
                    "A DynamoDB transaction operation must be an object."
                )

            if operation_name == "Put":
                item = operation_body.get("Item")
            elif operation_name in {"ConditionCheck", "Delete", "Update"}:
                item = operation_body.get("Key")
            else:
                item = None

            key_types: dict[str, str] = {}
            for key_name in ("pk", "sk"):
                attribute_value = (
                    item.get(key_name) if isinstance(item, Mapping) else None
                )
                attribute_type = DynamoRepository._attribute_value_type(
                    attribute_value
                )
                key_types[key_name] = attribute_type

                is_string_key = (
                    isinstance(attribute_value, Mapping)
                    and set(attribute_value) == {"S"}
                    and isinstance(attribute_value.get("S"), str)
                    and bool(attribute_value["S"])
                )
                if not is_string_key:
                    LOGGER.error(
                        "dynamodb_transaction_invalid_key operation_index=%s "
                        "operation=%s attribute=%s attribute_type=%s",
                        operation_index,
                        operation_name,
                        key_name,
                        attribute_type,
                    )
                    raise ValueError(
                        "DynamoDB transaction primary keys must be non-empty strings."
                    )

            operation_summaries.append(
                f"{operation_index}:{operation_name}:"
                f"pk={key_types['pk']}:sk={key_types['sk']}"
            )

        return ",".join(operation_summaries)

    @staticmethod
    def _attribute_value_type(attribute_value: Any) -> str:
        if not isinstance(attribute_value, Mapping):
            return "missing"

        attribute_types = (
            "S",
            "N",
            "B",
            "BOOL",
            "NULL",
            "M",
            "L",
            "SS",
            "NS",
            "BS",
        )
        found_types = [
            attribute_type
            for attribute_type in attribute_types
            if attribute_type in attribute_value
        ]
        return found_types[0] if len(found_types) == 1 else "invalid"

    @staticmethod
    def _serialize_item(item: dict[str, Any], serializer: Any) -> dict[str, Any]:
        serialized: dict[str, Any] = {}
        for attribute_name, attribute_value in item.items():
            if attribute_name in {"pk", "sk"}:
                if not isinstance(attribute_value, str) or not attribute_value:
                    raise ValueError(
                        f"DynamoDB primary key '{attribute_name}' "
                        "must be a non-empty string."
                    )
                serialized[attribute_name] = {"S": attribute_value}
                continue

            serialized[attribute_name] = serializer.serialize(attribute_value)

        return serialized

    def health_check(self) -> None:
        self.table.get_item(
            Key={"pk": "HEALTHCHECK#NOT_FOUND", "sk": "STATE"},
            ConsistentRead=True,
        )

    @staticmethod
    def _key(entity_type: str, identifier: str) -> dict[str, str]:
        return {"pk": f"{entity_type}#{identifier}", "sk": "RECORD"}

    @classmethod
    def _item(
        cls,
        entity_type: str,
        identifier: str,
        record: dict[str, Any],
        *,
        version: int,
    ) -> dict[str, Any]:
        timestamp = (
            record.get("detectedAt")
            or record.get("requestedAt")
            or record.get("at")
            or record.get("createdAt")
            or identifier
        )
        item = {
            **cls._key(entity_type, identifier),
            "gsi1pk": entity_type,
            "gsi1sk": f"{timestamp}#{identifier}",
            "version": version,
            "record": record,
        }

        expires_at = record.get("expiresAt")
        if type(expires_at) is int:
            item["expiresAt"] = expires_at

        return item

    @staticmethod
    def _is_conditional_failure(error: Exception) -> bool:
        response = getattr(error, "response", {})
        details = response.get("Error", {}) if isinstance(response, dict) else {}
        return details.get("Code") == "ConditionalCheckFailedException"

    @classmethod
    def _is_transaction_conditional_failure(cls, error: Exception) -> bool:
        if cls._is_conditional_failure(error):
            return True

        response = getattr(error, "response", {})
        if not isinstance(response, dict):
            return False

        error_details = response.get("Error", {})
        if not isinstance(error_details, dict):
            return False
        if error_details.get("Code") != "TransactionCanceledException":
            return False

        cancellation_reasons = response.get("CancellationReasons", [])
        return any(
            isinstance(reason, dict) and reason.get("Code") == "ConditionalCheckFailed"
            for reason in cancellation_reasons
        )
