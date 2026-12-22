"""HTTP handler tests covering validation and operational workflows."""

import json
import os
from unittest import TestCase
from unittest.mock import patch

from app import lambda_handler
from repository import DynamoRepository
from router import parse_request
from tests.fake_dynamodb import FakeDynamoTable


class LambdaHandlerTests(TestCase):
    def setUp(self) -> None:
        self.repository = DynamoRepository(table=FakeDynamoTable())
        self.repository_patch = patch(
            "app.get_repository",
            return_value=self.repository,
        )
        self.repository_patch.start()
        self.environment_patch = patch.dict(
            os.environ,
            {"TABLE_NAME": "unit-test-records", "SERVICE_ACTOR": "test-service-actor"},
        )
        self.environment_patch.start()

    def tearDown(self) -> None:
        self.environment_patch.stop()
        self.repository_patch.stop()

    def invoke(
        self,
        method: str,
        path: str,
        body: object | None = None,
        *,
        stage: str | None = None,
    ) -> dict:
        request_context = {"http": {"method": method}}
        if stage is not None:
            request_context["stage"] = stage

        event = {
            "version": "2.0",
            "rawPath": path,
            "requestContext": request_context,
        }
        if body is not None:
            event["body"] = json.dumps(body)
        return lambda_handler(event, None)

    @staticmethod
    def payload(response: dict) -> dict:
        return json.loads(response["body"])

    def create_incident(self) -> dict:
        response = self.invoke(
            "POST",
            "/incidents",
            {
                "title": "Queue processing delay",
                "description": (
                    "The worker queue is processing messages more slowly than expected."
                ),
                "severity": "Warning",
                "category": "Processing",
                "resourceId": "worker-01",
                "environment": "Production",
            },
        )
        self.assertEqual(response["statusCode"], 201)
        return self.payload(response)["data"]

    def create_remediation(self, incident_id: str) -> dict:
        response = self.invoke(
            "POST",
            "/remediations",
            {
                "incidentId": incident_id,
                "resourceId": "worker-01",
                "action": "Scale application worker",
                "risk": "Medium",
                "reason": "Increase capacity while the service is investigated.",
                "expected": "Reduce queue wait time.",
                "prerequisites": ["Confirm the capacity limit."],
                "rollback": "Return capacity to its prior value.",
            },
        )
        self.assertEqual(response["statusCode"], 201)
        return self.payload(response)["data"]

    def test_health_endpoint_checks_the_data_store(self) -> None:
        response = self.invoke("GET", "/health")

        self.assertEqual(response["statusCode"], 200)
        self.assertEqual(self.payload(response)["data"]["database"], "reachable")

    def test_health_endpoint_removes_exact_api_gateway_stage_prefix(self) -> None:
        response = self.invoke("GET", "/prod/health", stage="prod")

        self.assertEqual(response["statusCode"], 200)
        self.assertEqual(self.payload(response)["data"]["status"], "ok")

    def test_path_without_stage_prefix_remains_unchanged(self) -> None:
        request = parse_request(
            {
                "rawPath": "/health",
                "requestContext": {
                    "stage": "prod",
                    "http": {"method": "GET"},
                },
            }
        )

        self.assertEqual(request.path, "/health")

    def test_default_stage_prefix_is_not_removed(self) -> None:
        request = parse_request(
            {
                "rawPath": "/$default/health",
                "requestContext": {
                    "stage": "$default",
                    "http": {"method": "GET"},
                },
            }
        )

        self.assertEqual(request.path, "/$default/health")

    def test_similarly_named_path_is_not_treated_as_stage_prefix(self) -> None:
        request = parse_request(
            {
                "rawPath": "/production/health",
                "requestContext": {
                    "stage": "prod",
                    "http": {"method": "GET"},
                },
            }
        )

        self.assertEqual(request.path, "/production/health")

    def test_incident_creation_listing_and_audit(self) -> None:
        incident = self.create_incident()

        listing = self.invoke("GET", "/incidents")
        detail = self.invoke("GET", f"/incidents/{incident['id']}")
        audit_entries = self.repository.list("AUDIT")
        event_records = self.repository.list("EVENT")

        self.assertEqual(listing["statusCode"], 200)
        self.assertEqual(self.payload(listing)["data"][0]["id"], incident["id"])
        self.assertEqual(self.payload(detail)["data"]["status"], "Open")
        self.assertEqual(audit_entries[0]["action"], "Incident created")
        self.assertEqual(audit_entries[0]["actor"], "test-service-actor")
        self.assertEqual(event_records[0]["incidentId"], incident["id"])

    def test_incident_status_update_changes_timeline_and_audit(self) -> None:
        incident = self.create_incident()

        response = self.invoke(
            "PATCH",
            f"/incidents/{incident['id']}/status",
            {"status": "Investigating"},
        )

        updated = self.payload(response)["data"]
        self.assertEqual(response["statusCode"], 200)
        self.assertEqual(updated["status"], "Investigating")
        self.assertEqual(
            updated["timeline"][-1]["title"],
            "Status changed to Investigating",
        )
        self.assertEqual(
            self.repository.list("AUDIT")[0]["action"],
            "Incident status changed",
        )

    def test_invalid_incident_input_and_client_actor_are_rejected(self) -> None:
        response = self.invoke(
            "POST",
            "/incidents",
            {
                "title": "Short",
                "description": "Too short",
                "severity": "Urgent",
                "category": "Performance",
                "resourceId": "worker-01",
                "environment": "Production",
                "actor": "administrator",
            },
        )

        self.assertEqual(response["statusCode"], 400)
        self.assertEqual(self.payload(response)["error"]["code"], "VALIDATION_ERROR")
        self.assertEqual(self.repository.list("INCIDENT"), [])

    def test_invalid_json_returns_validation_error(self) -> None:
        response = lambda_handler(
            {
                "version": "2.0",
                "rawPath": "/incidents",
                "requestContext": {"http": {"method": "POST"}},
                "body": "{invalid-json",
            },
            None,
        )

        self.assertEqual(response["statusCode"], 400)
        self.assertNotIn("Traceback", response["body"])

    def test_remediation_approval_is_a_decision_not_execution(self) -> None:
        incident = self.create_incident()
        remediation = self.create_remediation(incident["id"])

        response = self.invoke("POST", f"/remediations/{remediation['id']}/approve")
        repeated = self.invoke("POST", f"/remediations/{remediation['id']}/approve")
        recovery_records = self.repository.list("RECOVERY")

        self.assertEqual(response["statusCode"], 200)
        self.assertEqual(self.payload(response)["data"]["status"], "Approved")
        self.assertEqual(repeated["statusCode"], 409)
        self.assertEqual(recovery_records, [])
        actions = [row["action"] for row in self.repository.list("AUDIT")]
        self.assertIn("Remediation approved", actions)

    def test_remediation_rejection_requires_a_reason_and_is_audited(self) -> None:
        incident = self.create_incident()
        remediation = self.create_remediation(incident["id"])

        invalid = self.invoke(
            "POST",
            f"/remediations/{remediation['id']}/reject",
            {"reason": "no"},
        )
        rejected = self.invoke(
            "POST",
            f"/remediations/{remediation['id']}/reject",
            {"reason": "The proposed capacity change is not required."},
        )

        self.assertEqual(invalid["statusCode"], 400)
        self.assertEqual(self.payload(rejected)["data"]["status"], "Rejected")
        self.assertEqual(
            self.payload(rejected)["data"]["rejectionReason"],
            "The proposed capacity change is not required.",
        )
        actions = [row["action"] for row in self.repository.list("AUDIT")]
        self.assertIn("Remediation rejected", actions)

    def test_resource_and_event_endpoints_return_empty_records(
        self,
    ) -> None:
        self.assertEqual(self.payload(self.invoke("GET", "/resources"))["data"], [])
        self.assertEqual(self.payload(self.invoke("GET", "/events"))["data"], [])

    def test_internal_error_message_does_not_expose_exception_details(self) -> None:
        with self.assertLogs("app", level="ERROR"):
            with patch(
                "app.get_repository",
                side_effect=RuntimeError("private database detail"),
            ):
                response = self.invoke("GET", "/incidents")

        self.assertEqual(response["statusCode"], 500)
        self.assertNotIn("private database detail", response["body"])


if __name__ == "__main__":
    unittest.main()
