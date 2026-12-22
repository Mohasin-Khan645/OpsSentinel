"""Small in-memory DynamoDB table double for deterministic unit tests."""

from copy import deepcopy
from typing import Any

from repository import KeyCondition


class ConditionalCheckFailed(Exception):
    def __init__(self) -> None:
        super().__init__("Conditional check failed.")
        self.response = {"Error": {"Code": "ConditionalCheckFailedException"}}


class FakeDynamoTable:
    def __init__(self) -> None:
        self.items: dict[tuple[str, str], dict[str, Any]] = {}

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
