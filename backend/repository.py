"""DynamoDB persistence with conditional writes for state transitions."""

from dataclasses import dataclass
from typing import Any, Callable

from errors import ConflictError

INDEX_NAME = "EntityTimeIndex"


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


class DynamoRepository:
    def __init__(
        self,
        table: Any | None = None,
        key_condition_factory: Callable[[str], Any] | None = None,
        *,
        table_name: str | None = None,
        region: str | None = None,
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

    def get(self, entity_type: str, identifier: str) -> StoredRecord | None:
        response = self.table.get_item(Key=self._key(entity_type, identifier))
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
        return {
            **cls._key(entity_type, identifier),
            "gsi1pk": entity_type,
            "gsi1sk": f"{timestamp}#{identifier}",
            "version": version,
            "record": record,
        }

    @staticmethod
    def _is_conditional_failure(error: Exception) -> bool:
        response = getattr(error, "response", {})
        details = response.get("Error", {}) if isinstance(response, dict) else {}
        return details.get("Code") == "ConditionalCheckFailedException"
