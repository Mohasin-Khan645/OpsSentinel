"""Small in-memory DynamoDB table double for deterministic unit tests."""

from copy import deepcopy
from typing import Any

from repository import (
    CreateRecord,
    DynamoRepository,
    ExistingRecord,
    KeyCondition,
    TransactionOperation,
    UpdateRecord,
)


class ConditionalCheckFailed(Exception):
    def __init__(self) -> None:
        super().__init__("Conditional check failed.")
        self.response = {"Error": {"Code": "ConditionalCheckFailedException"}}


class TransactionCanceled(Exception):
    def __init__(self, cancellation_reasons: list[str]) -> None:
        super().__init__("Transaction canceled.")
        self.response = {
            "Error": {"Code": "TransactionCanceledException"},
            "CancellationReasons": [
                {"Code": reason} for reason in cancellation_reasons
            ],
        }


class FakeDynamoTable:
    def __init__(self) -> None:
        self.items: dict[tuple[str, str], dict[str, Any]] = {}
        self.completed_transactions: dict[str, tuple[TransactionOperation, ...]] = {}
        self.next_transaction_error: Exception | None = None

    def get_item(self, *, Key: dict[str, str], **_options: Any) -> dict[str, Any]:
        item = self.items.get((Key["pk"], Key["sk"]))
        return {"Item": deepcopy(item)} if item else {}

    def put_item(
        self,
        *,
        Item: dict[str, Any],
        ConditionExpression: str,
        ExpressionAttributeValues: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        key = (Item["pk"], Item["sk"])
        existing = self.items.get(key)
        if ConditionExpression == "attribute_not_exists(pk)" and existing:
            raise ConditionalCheckFailed()
        if ConditionExpression == "version = :expected_version":
            expected = (ExpressionAttributeValues or {})[":expected_version"]
            if not existing or existing.get("version") != expected:
                raise ConditionalCheckFailed()
        self.items[key] = deepcopy(Item)
        return {}

    def query(self, **query: Any) -> dict[str, Any]:
        condition = query["KeyConditionExpression"]
        if not isinstance(condition, KeyCondition):
            raise AssertionError("Unexpected fake query condition.")

        matching = [
            item
            for item in self.items.values()
            if item.get(condition.name) == condition.value
        ]
        matching.sort(
            key=lambda item: item["gsi1sk"],
            reverse=not query["ScanIndexForward"],
        )

        start_key = query.get("ExclusiveStartKey")
        if start_key:
            start = next(
                (
                    index
                    for index, item in enumerate(matching)
                    if item["pk"] == start_key["pk"] and item["sk"] == start_key["sk"]
                ),
                -1,
            )
            matching = matching[start + 1 :]

        limit = query["Limit"]
        page = matching[:limit]
        result: dict[str, Any] = {"Items": deepcopy(page)}
        if len(matching) > limit:
            last_item = page[-1]
            result["LastEvaluatedKey"] = {
                "pk": last_item["pk"],
                "sk": last_item["sk"],
            }
        return result

    def transact_write(
        self,
        operations: list[TransactionOperation],
        client_request_token: str | None,
    ) -> None:
        transaction = tuple(deepcopy(operations))

        if client_request_token and client_request_token in self.completed_transactions:
            if self.completed_transactions[client_request_token] != transaction:
                raise RuntimeError(
                    "A transaction token cannot be reused with different operations."
                )
            return

        if self.next_transaction_error is not None:
            error = self.next_transaction_error
            self.next_transaction_error = None
            raise error

        cancellation_reasons = self._validate_transaction(operations)
        if cancellation_reasons:
            raise TransactionCanceled(cancellation_reasons)

        for operation in operations:
            if isinstance(operation, CreateRecord):
                item = DynamoRepository._item(
                    operation.entity_type,
                    operation.identifier,
                    operation.record,
                    version=1,
                )
                self.items[(item["pk"], item["sk"])] = deepcopy(item)
            elif isinstance(operation, UpdateRecord):
                item = DynamoRepository._item(
                    operation.entity_type,
                    operation.identifier,
                    operation.record,
                    version=operation.expected_version + 1,
                )
                self.items[(item["pk"], item["sk"])] = deepcopy(item)

        if client_request_token:
            self.completed_transactions[client_request_token] = transaction

    def _validate_transaction(
        self,
        operations: list[TransactionOperation],
    ) -> list[str]:
        cancellation_reasons: list[str] = []
        operation_keys: set[tuple[str, str]] = set()

        for operation in operations:
            key = DynamoRepository._key(operation.entity_type, operation.identifier)
            key_tuple = (key["pk"], key["sk"])
            if key_tuple in operation_keys:
                raise RuntimeError(
                    "A transaction cannot contain multiple operations for one record."
                )
            operation_keys.add(key_tuple)

            existing = self.items.get(key_tuple)
            if isinstance(operation, ExistingRecord):
                cancellation_reasons.append(
                    "None" if existing else "ConditionalCheckFailed"
                )
            elif isinstance(operation, CreateRecord):
                cancellation_reasons.append(
                    "ConditionalCheckFailed" if existing else "None"
                )
            elif isinstance(operation, UpdateRecord):
                version_matches = (
                    existing is not None
                    and existing.get("version") == operation.expected_version
                )
                cancellation_reasons.append(
                    "None" if version_matches else "ConditionalCheckFailed"
                )

        if any(reason != "None" for reason in cancellation_reasons):
            return cancellation_reasons

        return []
