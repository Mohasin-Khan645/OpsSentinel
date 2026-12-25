"""DynamoDB repository behavior tests using an in-memory table double."""

import json
import sys
from pathlib import Path
from types import ModuleType, SimpleNamespace
from typing import Any
import unittest
from unittest.mock import patch

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app import lambda_handler
from errors import ConflictError
from repository import CreateRecord, DynamoRepository, UpdateRecord
from tests.fake_dynamodb import FakeDynamoTable


class DynamoRepositoryTests(unittest.TestCase):
    def setUp(self) -> None:
        self.table = FakeDynamoTable()
        self.repository = DynamoRepository(
            table=self.table,
            transaction_executor=self.table.transact_write,
        )

    def test_create_and_get_record(self) -> None:
        record = {
            "id": "INC-1",
            "title": "Queue delay",
            "detectedAt": "2026-01-01T00:00:00Z",
        }
        self.repository.create("INCIDENT", "INC-1", record)

        stored = self.repository.get("INCIDENT", "INC-1")

        self.assertIsNotNone(stored)
        self.assertEqual(stored.record, record)
        self.assertEqual(stored.version, 1)

    def test_duplicate_create_is_rejected(self) -> None:
        self.repository.create("INCIDENT", "INC-1", {"id": "INC-1"})

        with self.assertRaises(ConflictError):
            self.repository.create("INCIDENT", "INC-1", {"id": "INC-1"})

    def test_list_paginates_and_orders_newest_first(self) -> None:
        for day in range(1, 4):
            identifier = f"INC-{day}"
            self.repository.create(
                "INCIDENT",
                identifier,
                {"id": identifier, "detectedAt": f"2026-01-0{day}T00:00:00Z"},
            )

        records = self.repository.list("INCIDENT", limit=3)

        self.assertEqual(
            [record["id"] for record in records],
            ["INC-3", "INC-2", "INC-1"],
        )

    def test_update_requires_current_version(self) -> None:
        self.repository.create("INCIDENT", "INC-1", {"id": "INC-1", "status": "Open"})
        self.repository.update(
            "INCIDENT",
            "INC-1",
            {"id": "INC-1", "status": "Investigating"},
            expected_version=1,
        )

        with self.assertRaises(ConflictError):
            self.repository.update(
                "INCIDENT",
                "INC-1",
                {"id": "INC-1", "status": "Resolved"},
                expected_version=1,
            )

    def test_health_check_reads_the_table(self) -> None:
        self.repository.health_check()

    def test_transaction_serializes_all_repository_keys_as_string_attributes(
        self,
    ) -> None:
        class FakeAttributeSerializer:
            def serialize(self, value):
                if isinstance(value, bool):
                    return {"BOOL": value}
                if isinstance(value, str):
                    return {"S": value}
                if isinstance(value, int):
                    return {"N": str(value)}
                if isinstance(value, dict):
                    return {
                        "M": {
                            key: self.serialize(item)
                            for key, item in value.items()
                        }
                    }
                if isinstance(value, list):
                    return {"L": [self.serialize(item) for item in value]}
                raise TypeError(
                    f"Unsupported test attribute type: {type(value).__name__}"
                )

        captured_requests = []

        class RecordingClient:
            def transact_write_items(self, **request) -> None:
                captured_requests.append(request)

        table = SimpleNamespace(
            name="opssentinel-staging-records",
            meta=SimpleNamespace(client=RecordingClient()),
        )
        boto3_module = ModuleType("boto3")
        dynamodb_module = ModuleType("boto3.dynamodb")
        types_module = ModuleType("boto3.dynamodb.types")
        types_module.TypeSerializer = FakeAttributeSerializer
        boto3_module.dynamodb = dynamodb_module
        dynamodb_module.types = types_module

        repository = DynamoRepository(table=table)
        creates = (
            CreateRecord(
                "INCIDENT",
                "INC-TEST",
                {"id": "INC-TEST", "pk": {"nested": "record-value"}},
            ),
            CreateRecord("EVENT", "EVT-TEST", {"id": "EVT-TEST"}),
            CreateRecord("AUDIT", "AUD-TEST", {"id": "AUD-TEST"}),
            CreateRecord("IDEMPOTENCY", "IDEMP-TEST", {"id": "IDEMP-TEST"}),
        )

        with patch.dict(
            sys.modules,
            {
                "boto3": boto3_module,
                "boto3.dynamodb": dynamodb_module,
                "boto3.dynamodb.types": types_module,
            },
        ):
            repository.transact_write(
                creates=creates,
                updates=(
                    UpdateRecord(
                        "INCIDENT",
                        "INC-UPDATE",
                        {"id": "INC-UPDATE"},
                        expected_version=3,
                    ),
                ),
                client_request_token="transaction-test-token",
            )

        request = captured_requests[0]
        self.assertEqual(request["ClientRequestToken"], "transaction-test-token")
        self.assertEqual(len(request["TransactItems"]), 5)

        for operation in request["TransactItems"]:
            put = operation["Put"]
            item = put["Item"]
            self.assertEqual(item["pk"]["S"].split("#", 1)[0], item["gsi1pk"]["S"])
            self.assertEqual(item["sk"], {"S": "RECORD"})
            self.assertIsInstance(item["pk"]["S"], str)
            self.assertIsInstance(item["gsi1pk"]["S"], str)

        incident_item = request["TransactItems"][0]["Put"]["Item"]
        self.assertEqual(incident_item["pk"], {"S": "INCIDENT#INC-TEST"})
        self.assertEqual(
            incident_item["record"]["M"]["pk"]["M"]["nested"]["S"],
            "record-value",
        )
        updated_item = request["TransactItems"][4]["Put"]["Item"]
        self.assertEqual(updated_item["version"], {"N": "4"})

    def test_transaction_item_rejects_map_valued_primary_key_before_serialization(
        self,
    ) -> None:
        class FakeAttributeSerializer:
            def serialize(self, value):
                return {"M": value} if isinstance(value, dict) else {"S": value}

        with self.assertRaisesRegex(
            ValueError,
            "primary key 'pk' must be a non-empty string",
        ):
            self.repository._serialize_item(
                {"pk": {"nested": "value"}, "sk": "RECORD"},
                FakeAttributeSerializer(),
            )

    def test_lambda_incident_creation_serializes_all_transaction_keys_as_strings(
        self,
    ) -> None:
        class FakeAttributeSerializer:
            def serialize(self, value: Any) -> dict[str, Any]:
                if value is None:
                    return {"NULL": True}
                if isinstance(value, bool):
                    return {"BOOL": value}
                if isinstance(value, str):
                    return {"S": value}
                if isinstance(value, int):
                    return {"N": str(value)}
                if isinstance(value, dict):
                    return {
                        "M": {
                            key: self.serialize(item)
                            for key, item in value.items()
                        }
                    }
                if isinstance(value, list):
                    return {"L": [self.serialize(item) for item in value]}
                raise TypeError(
                    f"Unsupported test attribute type: {type(value).__name__}"
                )

        captured_requests: list[dict[str, Any]] = []

        class RecordingClient:
            def transact_write_items(self, **request: Any) -> None:
                captured_requests.append(request)

        class RecordingTable:
            name = "opssentinel-staging-records"

            def __init__(self) -> None:
                self.meta = SimpleNamespace(client=RecordingClient())

            def get_item(
                self,
                *,
                Key: dict[str, str],
                ConsistentRead: bool = False,
            ) -> dict[str, Any]:
                del Key, ConsistentRead
                return {}

        table = RecordingTable()
        repository = DynamoRepository(table=table)
        boto3_module = ModuleType("boto3")
        dynamodb_module = ModuleType("boto3.dynamodb")
        types_module = ModuleType("boto3.dynamodb.types")
        types_module.TypeSerializer = FakeAttributeSerializer
        boto3_module.dynamodb = dynamodb_module
        dynamodb_module.types = types_module

        request_body = {
            "title": "Queue processing delay",
            "description": (
                "The worker queue is processing messages more slowly than expected."
            ),
            "severity": "Warning",
            "category": "Processing",
            "resourceId": "worker-01",
            "environment": "Staging",
        }

        with patch.dict(
            sys.modules,
            {
                "boto3": boto3_module,
                "boto3.dynamodb": dynamodb_module,
                "boto3.dynamodb.types": types_module,
            },
        ):
            with patch("app.get_repository", return_value=repository):
                request_context = {
                    "http": {"method": "POST"},
                    "authorizer": {
                        "jwt": {
                            "claims": {
                                "sub": "test-admin-subject",
                                "cognito:groups": ["OpsSentinel-Admin"],
                            },
                            "scopes": ["opssentinel-api/access"],
                        }
                    },
                }

                invalid_response = lambda_handler(
                    {
                        "version": "2.0",
                        "rawPath": "/incidents",
                        "headers": {
                            "Idempotency-Key": "incident-create-test-invalid"
                        },
                        "body": json.dumps(
                            {
                                **request_body,
                                "pk": {"nested": "not-a-table-key"},
                            }
                        ),
                        "requestContext": request_context,
                    },
                    None,
                )

                self.assertEqual(invalid_response["statusCode"], 400)
                self.assertEqual(captured_requests, [])

                response = lambda_handler(
                    {
                        "version": "2.0",
                        "rawPath": "/incidents",
                        "headers": {"Idempotency-Key": "incident-create-test-001"},
                        "body": json.dumps(request_body),
                        "requestContext": request_context,
                    },
                    None,
                )

        self.assertEqual(response["statusCode"], 201)
        incident = json.loads(response["body"])["data"]

        self.assertTrue(incident["id"].startswith("INC-"))
        self.assertEqual(len(captured_requests), 1)
        operations = captured_requests[0]["TransactItems"]
        self.assertEqual(len(operations), 4)

        expected_records = (
            ("INCIDENT", incident["id"]),
            ("EVENT", operations[1]["Put"]["Item"]["record"]["M"]["id"]["S"]),
            ("AUDIT", operations[2]["Put"]["Item"]["record"]["M"]["id"]["S"]),
            ("IDEMPOTENCY", operations[3]["Put"]["Item"]["pk"]["S"].split("#", 1)[1]),
        )
        for operation, (entity_type, identifier) in zip(operations, expected_records):
            item = operation["Put"]["Item"]
            self.assertEqual(item["pk"], {"S": f"{entity_type}#{identifier}"})
            self.assertEqual(item["sk"], {"S": "RECORD"})
            self.assertIsInstance(item["pk"]["S"], str)
            self.assertIsInstance(item["sk"]["S"], str)
            self.assertEqual(item["gsi1pk"], {"S": entity_type})
            self.assertIsInstance(item["gsi1sk"]["S"], str)

        incident_item = operations[0]["Put"]["Item"]
        self.assertEqual(incident_item["pk"], {"S": f"INCIDENT#{incident['id']}"})
        self.assertEqual(
            incident_item["record"]["M"]["id"],
            {"S": incident["id"]},
        )

    def test_lambda_incident_creation_has_string_keys_in_boto3_wire_request(
        self,
    ) -> None:
        try:
            import boto3
            from botocore.stub import Stubber
        except ImportError:
            self.skipTest(
                "boto3 is available in the Lambda/SAM runtime, not host Python"
            )

        client = boto3.client(
            "dynamodb",
            region_name="ap-south-1",
            aws_access_key_id="test",
            aws_secret_access_key="test",
        )
        captured_wire_bodies: list[bytes] = []

        def capture_serialized_request(model, params, **_event_arguments) -> None:
            if model.name == "TransactWriteItems":
                captured_wire_bodies.append(params["body"])

        client.meta.events.register_first(
            "before-call.*.*",
            capture_serialized_request,
        )

        class SdkDynamoTable:
            name = "opssentinel-staging-records"

            def __init__(self) -> None:
                self.meta = SimpleNamespace(client=client)

            def get_item(
                self,
                *,
                Key: dict[str, str],
                ConsistentRead: bool = False,
            ) -> dict[str, Any]:
                serialized_key = {
                    name: {"S": value}
                    for name, value in Key.items()
                }
                return client.get_item(
                    TableName=self.name,
                    Key=serialized_key,
                    ConsistentRead=ConsistentRead,
                )

        table = SdkDynamoTable()
        repository = DynamoRepository(table=table)
        request_context = {
            "http": {"method": "POST"},
            "authorizer": {
                "jwt": {
                    "claims": {
                        "sub": "sdk-test-admin",
                        "cognito:groups": ["OpsSentinel-Admin"],
                    },
                    "scopes": ["opssentinel-api/access"],
                }
            },
        }
        incident_request = {
            "title": "SDK transaction verification",
            "description": (
                "Verifying the actual boto3 request serialization for incident writes."
            ),
            "severity": "Warning",
            "category": "Application",
            "resourceId": "sdk-test-resource",
            "environment": "Staging",
        }

        with Stubber(client) as stubber:
            stubber.add_response("get_item", {}, expected_params=None)
            stubber.add_response(
                "transact_write_items",
                {},
                expected_params=None,
            )
            with self.assertLogs("repository", level="INFO") as captured_logs:
                with patch("app.get_repository", return_value=repository):
                    response = lambda_handler(
                        {
                            "version": "2.0",
                            "rawPath": "/incidents",
                            "headers": {
                                "Idempotency-Key": "sdk-transaction-test-001"
                            },
                            "body": json.dumps(incident_request),
                            "requestContext": request_context,
                        },
                        None,
                    )

        self.assertEqual(response["statusCode"], 201)
        self.assertEqual(len(captured_wire_bodies), 1)
        serialized_body = json.loads(captured_wire_bodies[0].decode("utf-8"))
        transaction_items = serialized_body["TransactItems"]
        incident = json.loads(response["body"])["data"]

        self.assertEqual(len(transaction_items), 4)
        for transaction_item in transaction_items:
            item = transaction_item["Put"]["Item"]
            self.assertEqual(set(item["pk"]), {"S"})
            self.assertEqual(set(item["sk"]), {"S"})
            self.assertIsInstance(item["pk"]["S"], str)
            self.assertIsInstance(item["sk"]["S"], str)

        incident_item = transaction_items[0]["Put"]["Item"]
        self.assertEqual(
            incident_item["pk"],
            {"S": f"INCIDENT#{incident['id']}"},
        )
        diagnostic = "\n".join(captured_logs.output)
        self.assertIn("dynamodb_transaction_key_types", diagnostic)
        self.assertEqual(diagnostic.count("pk=S:sk=S"), 4)
        self.assertNotIn(incident["id"], diagnostic)
        self.assertNotIn("SDK transaction verification", diagnostic)

    def test_transaction_boundary_rejects_map_key_and_logs_only_its_type(self) -> None:
        invalid_request = [
            {
                "Put": {
                    "Item": {
                        "pk": {"M": {"nested": {"S": "private-value"}}},
                        "sk": {"S": "RECORD"},
                    }
                }
            }
        ]

        with self.assertLogs("repository", level="ERROR") as captured_logs:
            with self.assertRaisesRegex(
                ValueError,
                "primary keys must be non-empty strings",
            ):
                self.repository._validate_transaction_key_types(invalid_request)

        diagnostic = "\n".join(captured_logs.output)
        self.assertIn("attribute=pk attribute_type=M", diagnostic)
        self.assertNotIn("private-value", diagnostic)

    def test_transaction_cancellation_logs_redacted_message_for_failed_operation(
        self,
    ) -> None:
        failure = RuntimeError("Transaction canceled.")
        failure.response = {
            "Error": {"Code": "TransactionCanceledException"},
            "CancellationReasons": [
                {
                    "Code": "ValidationError",
                    "Message": (
                        "Type mismatch for Index Key gsi1pk Expected: S Actual: N "
                        "IndexName: EntityTimeIndex\n"
                        "email=operator@example.com Authorization: Bearer abc.def.ghi"
                    ),
                },
                {"Code": "None"},
                {"Code": "None"},
                {"Code": "None"},
            ],
        }

        def cancel_transaction(operations, client_request_token) -> None:
            del operations, client_request_token
            raise failure

        repository = DynamoRepository(
            table=self.table,
            transaction_executor=cancel_transaction,
        )
        creates = (
            CreateRecord("INCIDENT", "private-incident-id", {"title": "private title"}),
            CreateRecord(
                "EVENT",
                "private-event-id",
                {"description": "private detail"},
            ),
            CreateRecord("AUDIT", "private-audit-id", {"actor": "private actor"}),
            CreateRecord("IDEMPOTENCY", "private-key", {"result": "private result"}),
        )

        with self.assertLogs("repository", level="ERROR") as captured_logs:
            with self.assertRaises(RuntimeError):
                repository.transact_write(creates=creates)

        diagnostic = "\n".join(captured_logs.output)
        self.assertIn(
            "INCIDENT:ValidationError:validation_error_unclassified",
            diagnostic,
        )
        self.assertIn("EVENT:None:none", diagnostic)
        self.assertIn(
            "operation_index=0 operation=INCIDENT code=ValidationError",
            diagnostic,
        )
        self.assertIn(
            "Type mismatch for Index Key gsi1pk Expected: S Actual: N",
            diagnostic,
        )
        self.assertIn("[REDACTED_EMAIL]", diagnostic)
        self.assertIn("Authorization: [REDACTED]", diagnostic)
        self.assertNotIn("operator@example.com", diagnostic)
        self.assertNotIn("abc.def.ghi", diagnostic)
        self.assertNotIn("private title", diagnostic)
        self.assertNotIn("private actor", diagnostic)

    def test_transaction_cancellation_message_falls_back_to_exception_attribute(
        self,
    ) -> None:
        failure = RuntimeError("Transaction canceled.")
        failure.response = {"Error": {"Code": "TransactionCanceledException"}}
        failure.cancellation_reasons = [
            {
                "Code": "ValidationError",
                "Message": "The provided key element does not match the schema.",
            }
        ]

        def cancel_transaction(operations, client_request_token) -> None:
            del operations, client_request_token
            raise failure

        repository = DynamoRepository(
            table=self.table,
            transaction_executor=cancel_transaction,
        )

        with self.assertLogs("repository", level="ERROR") as captured_logs:
            with self.assertRaises(RuntimeError):
                repository.transact_write(
                    creates=(
                        CreateRecord(
                            "INCIDENT",
                            "INC-1",
                            {"title": "Queue delay"},
                        ),
                    )
                )

        diagnostic = "\n".join(captured_logs.output)
        self.assertIn("operation_index=0 operation=INCIDENT", diagnostic)
        self.assertIn(
            "The provided key element does not match the schema.",
            diagnostic,
        )


if __name__ == "__main__":
    unittest.main()
