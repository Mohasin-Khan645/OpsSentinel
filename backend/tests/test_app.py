"""HTTP handler tests covering validation and operational workflows."""

import json
import os
from unittest import TestCase
from unittest.mock import patch

from app import lambda_handler
from audit import AuditLogger
from errors import ConflictError
from repository import CreateRecord, DynamoRepository, UpdateRecord
from router import parse_request
from tests.fake_dynamodb import FakeDynamoTable


class LambdaHandlerTests(TestCase):
    def setUp(self) -> None:
        self.table = FakeDynamoTable()
        self.repository = DynamoRepository(
            table=self.table,
            transaction_executor=self.table.transact_write,
        )
        self.repository_patch = patch(
            "app.get_repository",
            return_value=self.repository,
        )
        self.repository_patch.start()
        self.environment_patch = patch.dict(
            os.environ,
            {
                "TABLE_NAME": "unit-test-records",
                "CORS_ALLOWED_ORIGINS": (
                    "https://opssentinel.mohasinkhan9825.workers.dev,"
                    "http://localhost:5173"
                ),
            },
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
        groups: tuple[str, ...] = ("OpsSentinel-Admin",),
        groups_claim: object | None = None,
        subject: str | None = "admin-subject",
        include_authorizer: bool = True,
        scopes: tuple[str, ...] = ("opssentinel-api/access",),
        idempotency_key: str | None = None,
        origin: str | None = None,
    ) -> dict:
        request_context = {"http": {"method": method}}
        if stage is not None:
            request_context["stage"] = stage

        if include_authorizer:
            claims: dict[str, object] = {
                "cognito:groups": list(groups) if groups_claim is None else groups_claim
            }
            if subject is not None:
                claims["sub"] = subject
            request_context["authorizer"] = {
                "jwt": {
                    "claims": claims,
                    "scopes": list(scopes),
                }
            }

        event = {
            "version": "2.0",
            "rawPath": path,
            "requestContext": request_context,
        }
        headers: dict[str, str] = {}
        if idempotency_key is not None:
            headers["Idempotency-Key"] = idempotency_key
        if origin is not None:
            headers["Origin"] = origin
        if headers:
            event["headers"] = headers
        if body is not None:
            event["body"] = json.dumps(body)
        return lambda_handler(event, None)

    @staticmethod
    def payload(response: dict) -> dict:
        return json.loads(response["body"])

    def create_incident(
        self,
        *,
        groups: tuple[str, ...] = ("OpsSentinel-Admin",),
        subject: str = "admin-subject",
        idempotency_key: str | None = None,
    ) -> dict:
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
            groups=groups,
            subject=subject,
            idempotency_key=idempotency_key,
        )
        self.assertEqual(response["statusCode"], 201)
        return self.payload(response)["data"]

    def create_remediation(
        self,
        incident_id: str,
        *,
        groups: tuple[str, ...] = ("OpsSentinel-Admin",),
        subject: str = "admin-subject",
        idempotency_key: str | None = None,
    ) -> dict:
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
            groups=groups,
            subject=subject,
            idempotency_key=idempotency_key,
        )
        self.assertEqual(response["statusCode"], 201)
        return self.payload(response)["data"]

    def fail_next_transaction(self) -> None:
        self.table.next_transaction_error = RuntimeError(
            "simulated DynamoDB transaction failure"
        )

    def invoke_after_transaction_failure(
        self,
        method: str,
        path: str,
        body: object | None = None,
        *,
        groups: tuple[str, ...] = ("OpsSentinel-Admin",),
        subject: str = "admin-subject",
        idempotency_key: str | None = None,
    ) -> dict:
        self.fail_next_transaction()
        with self.assertLogs("app", level="ERROR"):
            return self.invoke(
                method,
                path,
                body,
                groups=groups,
                subject=subject,
                idempotency_key=idempotency_key,
            )

    def test_health_endpoint_checks_the_data_store(self) -> None:
        response = self.invoke("GET", "/health")

        self.assertEqual(response["statusCode"], 200)
        self.assertEqual(self.payload(response)["data"]["database"], "reachable")

    def test_options_preflight_does_not_require_authorizer_claims(self) -> None:
        origin = "https://opssentinel.mohasinkhan9825.workers.dev"
        response = self.invoke(
            "OPTIONS",
            "/incidents",
            include_authorizer=False,
            origin=origin,
        )

        self.assertEqual(response["statusCode"], 204)
        self.assertEqual(response["body"], "")
        self.assertEqual(
            response["headers"]["access-control-allow-origin"],
            origin,
        )
        self.assertEqual(
            response["headers"]["access-control-allow-methods"],
            "GET,POST,PATCH,OPTIONS",
        )
        self.assertEqual(
            response["headers"]["access-control-allow-headers"],
            "Authorization,Content-Type,Idempotency-Key",
        )
        self.assertEqual(response["headers"]["access-control-max-age"], "600")
        self.assertEqual(self.repository.list("INCIDENT"), [])

    def test_unauthenticated_get_incidents_remains_unauthorized(self) -> None:
        response = self.invoke(
            "GET",
            "/incidents",
            include_authorizer=False,
        )

        self.assertEqual(response["statusCode"], 401)
        self.assertEqual(self.payload(response)["error"]["code"], "UNAUTHENTICATED")

    def test_preflight_does_not_reflect_an_unconfigured_origin(self) -> None:
        response = self.invoke(
            "OPTIONS",
            "/incidents",
            include_authorizer=False,
            origin="https://unconfigured.example",
        )

        self.assertEqual(response["statusCode"], 204)
        self.assertNotIn("access-control-allow-origin", response["headers"])

    def test_authenticated_get_incidents_returns_records(self) -> None:
        response = self.invoke("GET", "/incidents")

        self.assertEqual(response["statusCode"], 200)
        self.assertEqual(self.payload(response)["data"], [])

    def test_get_health_still_requires_authorizer_claims(self) -> None:
        response = self.invoke(
            "GET",
            "/health",
            include_authorizer=False,
        )

        self.assertEqual(response["statusCode"], 401)
        self.assertEqual(self.payload(response)["error"]["code"], "UNAUTHENTICATED")

    def test_missing_authorizer_claims_are_rejected(self) -> None:
        response = self.invoke(
            "POST",
            "/incidents",
            {"title": "Unauthorized request"},
            include_authorizer=False,
        )

        self.assertEqual(response["statusCode"], 401)
        self.assertEqual(self.payload(response)["error"]["code"], "UNAUTHENTICATED")
        self.assertEqual(self.repository.list("INCIDENT"), [])

    def test_missing_subject_is_rejected(self) -> None:
        response = self.invoke("GET", "/health", subject=None)

        self.assertEqual(response["statusCode"], 401)
        self.assertEqual(self.payload(response)["error"]["code"], "UNAUTHENTICATED")

    def test_unknown_cognito_group_is_rejected(self) -> None:
        response = self.invoke(
            "GET",
            "/health",
            groups=("OpsSentinel-Observer",),
        )

        self.assertEqual(response["statusCode"], 403)
        self.assertEqual(self.payload(response)["error"]["code"], "FORBIDDEN")

    def test_api_gateway_string_encoded_admin_group_is_recognized(self) -> None:
        group_claims = (
            'OpsSentinel-Admin',
            '["OpsSentinel-Admin"]',
            "[OpsSentinel-Admin]",
        )
        for group_claim in group_claims:
            with self.subTest(group_claim=group_claim):
                response = self.invoke(
                    "GET",
                    "/health",
                    groups_claim=group_claim,
                )

                self.assertEqual(response["statusCode"], 200)

    def test_string_encoded_group_does_not_bypass_api_scope_requirement(self) -> None:
        response = self.invoke(
            "GET",
            "/health",
            groups_claim='["OpsSentinel-Admin"]',
            scopes=(),
        )

        self.assertEqual(response["statusCode"], 403)
        self.assertEqual(
            self.payload(response)["error"]["message"],
            "The request does not have the required API scope.",
        )

    def test_role_rejection_logs_only_safe_authorization_diagnostics(self) -> None:
        with self.assertLogs("authorization", level="WARNING") as captured_logs:
            response = self.invoke(
                "GET",
                "/health",
                groups=("OpsSentinel-Observer",),
            )

        self.assertEqual(response["statusCode"], 403)
        self.assertEqual(len(captured_logs.output), 1)
        diagnostic = captured_logs.output[0]
        self.assertIn("access_token_exists=True", diagnostic)
        self.assertIn("cognito_groups_claim_exists=True", diagnostic)
        self.assertIn("group_names=['OpsSentinel-Observer']", diagnostic)
        self.assertIn("required_api_scope_exists=True", diagnostic)
        self.assertIn("rejected_check=supported_cognito_group", diagnostic)
        self.assertNotIn("Authorization", diagnostic)
        self.assertNotIn("Bearer", diagnostic)

    def test_rejection_diagnostic_extracts_names_from_gateway_string_claims(self) -> None:
        with self.assertLogs("authorization", level="WARNING") as captured_logs:
            response = self.invoke(
                "GET",
                "/health",
                groups_claim='["OpsSentinel-Observer"]',
            )

        self.assertEqual(response["statusCode"], 403)
        diagnostic = captured_logs.output[0]
        self.assertIn("group_names=['OpsSentinel-Observer']", diagnostic)
        self.assertIn("rejected_check=supported_cognito_group", diagnostic)

    def test_missing_api_scope_is_rejected(self) -> None:
        response = self.invoke("GET", "/health", scopes=())

        self.assertEqual(response["statusCode"], 403)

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
        self.assertEqual(audit_entries[0]["actor"], "admin-subject")
        self.assertEqual(event_records[0]["incidentId"], incident["id"])

    def test_responder_can_create_and_update_incidents(self) -> None:
        incident = self.create_incident(
            groups=("OpsSentinel-Responder",),
            subject="responder-subject",
        )

        response = self.invoke(
            "PATCH",
            f"/incidents/{incident['id']}/status",
            {"status": "Investigating"},
            groups=("OpsSentinel-Responder",),
            subject="responder-subject",
        )

        self.assertEqual(response["statusCode"], 200)
        self.assertEqual(self.payload(response)["data"]["status"], "Investigating")
        self.assertEqual(
            self.repository.list("AUDIT")[0]["actor"],
            "responder-subject",
        )

    def test_approver_can_view_incidents_related_to_proposals(self) -> None:
        incident = self.create_incident(
            groups=("OpsSentinel-Responder",),
            subject="responder-subject",
        )
        remediation = self.create_remediation(
            incident["id"],
            groups=("OpsSentinel-Responder",),
            subject="responder-subject",
        )

        incident_list = self.invoke(
            "GET",
            "/incidents",
            groups=("OpsSentinel-Approver",),
            subject="approver-subject",
        )
        incident_detail = self.invoke(
            "GET",
            f"/incidents/{incident['id']}",
            groups=("OpsSentinel-Approver",),
            subject="approver-subject",
        )
        remediation_detail = self.invoke(
            "GET",
            f"/remediations/{remediation['id']}",
            groups=("OpsSentinel-Approver",),
            subject="approver-subject",
        )

        self.assertEqual(incident_list["statusCode"], 200)
        self.assertEqual(self.payload(incident_list)["data"][0]["id"], incident["id"])
        self.assertEqual(incident_detail["statusCode"], 200)
        self.assertEqual(remediation_detail["statusCode"], 200)

    def test_approver_cannot_view_unrelated_incident(self) -> None:
        incident = self.create_incident()

        listing = self.invoke(
            "GET",
            "/incidents",
            groups=("OpsSentinel-Approver",),
            subject="approver-subject",
        )
        response = self.invoke(
            "GET",
            f"/incidents/{incident['id']}",
            groups=("OpsSentinel-Approver",),
            subject="approver-subject",
        )

        self.assertEqual(self.payload(listing)["data"], [])
        self.assertEqual(response["statusCode"], 403)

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

    def test_approver_cannot_modify_incident_or_write_an_audit_entry(self) -> None:
        incident = self.create_incident()
        audit_count_before = len(self.repository.list("AUDIT"))

        response = self.invoke(
            "PATCH",
            f"/incidents/{incident['id']}/status",
            {"status": "Investigating"},
            groups=("OpsSentinel-Approver",),
            subject="approver-subject",
        )

        stored = self.repository.get("INCIDENT", incident["id"])
        self.assertEqual(response["statusCode"], 403)
        self.assertEqual(stored.record["status"], "Open")
        self.assertEqual(len(self.repository.list("AUDIT")), audit_count_before)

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
                "requestContext": {
                    "http": {"method": "POST"},
                    "authorizer": {
                        "jwt": {
                            "claims": {
                                "sub": "admin-subject",
                                "cognito:groups": ["OpsSentinel-Admin"],
                            },
                            "scopes": ["opssentinel-api/access"],
                        }
                    },
                },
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

    def test_responder_cannot_approve_or_change_remediation_state(self) -> None:
        incident = self.create_incident(
            groups=("OpsSentinel-Responder",),
            subject="responder-subject",
        )
        remediation = self.create_remediation(
            incident["id"],
            groups=("OpsSentinel-Responder",),
            subject="responder-subject",
        )
        audit_count_before = len(self.repository.list("AUDIT"))

        response = self.invoke(
            "POST",
            f"/remediations/{remediation['id']}/approve",
            groups=("OpsSentinel-Responder",),
            subject="responder-subject",
        )

        stored = self.repository.get("REMEDIATION", remediation["id"])
        self.assertEqual(response["statusCode"], 403)
        self.assertEqual(stored.record["status"], "Pending approval")
        self.assertEqual(len(self.repository.list("AUDIT")), audit_count_before)

    def test_responder_can_view_only_their_own_proposal_records(self) -> None:
        first_incident = self.create_incident(
            groups=("OpsSentinel-Responder",),
            subject="responder-subject",
        )
        own_proposal = self.create_remediation(
            first_incident["id"],
            groups=("OpsSentinel-Responder",),
            subject="responder-subject",
        )
        second_incident = self.create_incident(
            groups=("OpsSentinel-Responder",),
            subject="other-responder-subject",
        )
        other_proposal = self.create_remediation(
            second_incident["id"],
            groups=("OpsSentinel-Responder",),
            subject="other-responder-subject",
        )

        listing = self.invoke(
            "GET",
            "/remediations",
            groups=("OpsSentinel-Responder",),
            subject="responder-subject",
        )
        own_detail = self.invoke(
            "GET",
            f"/remediations/{own_proposal['id']}",
            groups=("OpsSentinel-Responder",),
            subject="responder-subject",
        )
        other_detail = self.invoke(
            "GET",
            f"/remediations/{other_proposal['id']}",
            groups=("OpsSentinel-Responder",),
            subject="responder-subject",
        )
        other_cancel = self.invoke(
            "POST",
            f"/remediations/{other_proposal['id']}/cancel",
            groups=("OpsSentinel-Responder",),
            subject="responder-subject",
        )

        self.assertEqual(listing["statusCode"], 200)
        self.assertEqual(
            [item["id"] for item in self.payload(listing)["data"]],
            [own_proposal["id"]],
        )
        self.assertEqual(own_detail["statusCode"], 200)
        self.assertEqual(other_detail["statusCode"], 403)
        self.assertEqual(other_cancel["statusCode"], 403)
        stored_other_proposal = self.repository.get("REMEDIATION", other_proposal["id"])
        self.assertEqual(stored_other_proposal.record["status"], "Pending approval")

    def test_approver_decision_and_audit_actor_use_verified_subject(self) -> None:
        incident = self.create_incident(
            groups=("OpsSentinel-Responder",),
            subject="responder-subject",
        )
        remediation = self.create_remediation(
            incident["id"],
            groups=("OpsSentinel-Responder",),
            subject="responder-subject",
        )

        response = self.invoke(
            "POST",
            f"/remediations/{remediation['id']}/approve",
            groups=("OpsSentinel-Approver",),
            subject="approver-subject",
        )

        stored = self.repository.get("REMEDIATION", remediation["id"])
        approval_audit = next(
            entry
            for entry in self.repository.list("AUDIT")
            if entry["action"] == "Remediation approved"
        )
        self.assertEqual(response["statusCode"], 200)
        self.assertEqual(stored.record["decisionBy"], "approver-subject")
        self.assertEqual(approval_audit["actor"], "approver-subject")

    def test_approver_can_reject_a_proposal(self) -> None:
        incident = self.create_incident(
            groups=("OpsSentinel-Responder",),
            subject="responder-subject",
        )
        remediation = self.create_remediation(
            incident["id"],
            groups=("OpsSentinel-Responder",),
            subject="responder-subject",
        )

        response = self.invoke(
            "POST",
            f"/remediations/{remediation['id']}/reject",
            {"reason": "The proposed action needs more evidence."},
            groups=("OpsSentinel-Approver",),
            subject="approver-subject",
        )

        self.assertEqual(response["statusCode"], 200)
        self.assertEqual(self.payload(response)["data"]["status"], "Rejected")
        self.assertEqual(
            self.payload(response)["data"]["decisionBy"],
            "approver-subject",
        )

    def test_responder_can_cancel_own_proposal(self) -> None:
        incident = self.create_incident(
            groups=("OpsSentinel-Responder",),
            subject="responder-subject",
        )
        remediation = self.create_remediation(
            incident["id"],
            groups=("OpsSentinel-Responder",),
            subject="responder-subject",
        )

        response = self.invoke(
            "POST",
            f"/remediations/{remediation['id']}/cancel",
            groups=("OpsSentinel-Responder",),
            subject="responder-subject",
        )

        self.assertEqual(response["statusCode"], 200)
        self.assertEqual(self.payload(response)["data"]["status"], "Cancelled")
        self.assertEqual(
            self.payload(response)["data"]["decisionBy"],
            "responder-subject",
        )

    def test_approver_cannot_read_audit_history(self) -> None:
        response = self.invoke(
            "GET",
            "/audit",
            groups=("OpsSentinel-Approver",),
            subject="approver-subject",
        )

        self.assertEqual(response["statusCode"], 403)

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

    def test_incident_creation_transaction_failure_writes_no_records(self) -> None:
        response = self.invoke_after_transaction_failure(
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

        self.assertEqual(response["statusCode"], 500)
        self.assertEqual(self.repository.list("INCIDENT"), [])
        self.assertEqual(self.repository.list("EVENT"), [])
        self.assertEqual(self.repository.list("AUDIT"), [])

    def test_incident_status_transaction_failure_preserves_records(self) -> None:
        incident = self.create_incident()
        original_incident = self.repository.get("INCIDENT", incident["id"])
        original_audit = self.repository.list("AUDIT")

        response = self.invoke_after_transaction_failure(
            "PATCH",
            f"/incidents/{incident['id']}/status",
            {"status": "Investigating"},
        )

        stored_incident = self.repository.get("INCIDENT", incident["id"])
        self.assertEqual(response["statusCode"], 500)
        self.assertEqual(stored_incident, original_incident)
        self.assertEqual(self.repository.list("AUDIT"), original_audit)

    def test_remediation_creation_transaction_failure_writes_no_proposal(self) -> None:
        incident = self.create_incident()
        original_audit = self.repository.list("AUDIT")

        response = self.invoke_after_transaction_failure(
            "POST",
            "/remediations",
            {
                "incidentId": incident["id"],
                "resourceId": "worker-01",
                "action": "Scale application worker",
                "risk": "Medium",
                "reason": "Increase capacity while the service is investigated.",
                "expected": "Reduce queue wait time.",
                "prerequisites": ["Confirm the capacity limit."],
                "rollback": "Return capacity to its prior value.",
            },
        )

        self.assertEqual(response["statusCode"], 500)
        self.assertEqual(self.repository.list("REMEDIATION"), [])
        self.assertEqual(self.repository.list("AUDIT"), original_audit)

    def test_approval_transaction_failure_preserves_records(self) -> None:
        incident = self.create_incident()
        remediation = self.create_remediation(incident["id"])
        original_incident = self.repository.get("INCIDENT", incident["id"])
        original_remediation = self.repository.get("REMEDIATION", remediation["id"])
        original_audit = self.repository.list("AUDIT")

        response = self.invoke_after_transaction_failure(
            "POST",
            f"/remediations/{remediation['id']}/approve",
            groups=("OpsSentinel-Approver",),
            subject="approver-subject",
        )

        self.assertEqual(response["statusCode"], 500)
        self.assertEqual(
            self.repository.get("REMEDIATION", remediation["id"]),
            original_remediation,
        )
        self.assertEqual(
            self.repository.get("INCIDENT", incident["id"]),
            original_incident,
        )
        self.assertEqual(self.repository.list("AUDIT"), original_audit)

    def test_rejection_transaction_failure_preserves_records(self) -> None:
        incident = self.create_incident()
        remediation = self.create_remediation(incident["id"])
        original_incident = self.repository.get("INCIDENT", incident["id"])
        original_remediation = self.repository.get("REMEDIATION", remediation["id"])
        original_audit = self.repository.list("AUDIT")

        response = self.invoke_after_transaction_failure(
            "POST",
            f"/remediations/{remediation['id']}/reject",
            {"reason": "The proposed action needs more evidence."},
            groups=("OpsSentinel-Approver",),
            subject="approver-subject",
        )

        self.assertEqual(response["statusCode"], 500)
        self.assertEqual(
            self.repository.get("REMEDIATION", remediation["id"]),
            original_remediation,
        )
        self.assertEqual(
            self.repository.get("INCIDENT", incident["id"]),
            original_incident,
        )
        self.assertEqual(self.repository.list("AUDIT"), original_audit)

    def test_cancellation_transaction_failure_preserves_records(self) -> None:
        incident = self.create_incident()
        remediation = self.create_remediation(incident["id"])
        original_incident = self.repository.get("INCIDENT", incident["id"])
        original_remediation = self.repository.get("REMEDIATION", remediation["id"])
        original_audit = self.repository.list("AUDIT")

        response = self.invoke_after_transaction_failure(
            "POST",
            f"/remediations/{remediation['id']}/cancel",
        )

        self.assertEqual(response["statusCode"], 500)
        self.assertEqual(
            self.repository.get("REMEDIATION", remediation["id"]),
            original_remediation,
        )
        self.assertEqual(
            self.repository.get("INCIDENT", incident["id"]),
            original_incident,
        )
        self.assertEqual(self.repository.list("AUDIT"), original_audit)

    def test_incident_idempotency_key_replays_original_result_without_duplicates(
        self,
    ) -> None:
        incident_input = {
            "title": "Queue processing delay",
            "description": (
                "The worker queue is processing messages more slowly than expected."
            ),
            "severity": "Warning",
            "category": "Processing",
            "resourceId": "worker-01",
            "environment": "Production",
        }
        first = self.invoke(
            "POST",
            "/incidents",
            incident_input,
            subject="responder-subject",
            groups=("OpsSentinel-Responder",),
            idempotency_key="incident-submit-001",
        )
        second = self.invoke(
            "POST",
            "/incidents",
            incident_input,
            subject="responder-subject",
            groups=("OpsSentinel-Responder",),
            idempotency_key="incident-submit-001",
        )

        self.assertEqual(first["statusCode"], 201)
        self.assertEqual(second["statusCode"], 201)
        self.assertEqual(self.payload(first)["data"], self.payload(second)["data"])
        self.assertEqual(len(self.repository.list("INCIDENT")), 1)
        self.assertEqual(len(self.repository.list("EVENT")), 1)
        self.assertEqual(len(self.repository.list("AUDIT")), 1)
        self.assertEqual(self.repository.list("AUDIT")[0]["actor"], "responder-subject")

    def test_idempotency_key_cannot_be_reused_for_different_incident_input(self) -> None:
        self.create_incident(
            groups=("OpsSentinel-Responder",),
            subject="responder-subject",
            idempotency_key="incident-submit-002",
        )
        response = self.invoke(
            "POST",
            "/incidents",
            {
                "title": "Different queue alert",
                "description": (
                    "The worker queue is processing messages more slowly than expected."
                ),
                "severity": "Warning",
                "category": "Processing",
                "resourceId": "worker-01",
                "environment": "Production",
            },
            subject="responder-subject",
            groups=("OpsSentinel-Responder",),
            idempotency_key="incident-submit-002",
        )

        self.assertEqual(response["statusCode"], 409)
        self.assertEqual(len(self.repository.list("INCIDENT")), 1)
        self.assertEqual(len(self.repository.list("EVENT")), 1)
        self.assertEqual(len(self.repository.list("AUDIT")), 1)

    def test_idempotency_keys_are_scoped_to_the_authenticated_actor(self) -> None:
        first = self.create_incident(
            groups=("OpsSentinel-Responder",),
            subject="responder-one",
            idempotency_key="incident-submit-shared",
        )
        second = self.create_incident(
            groups=("OpsSentinel-Responder",),
            subject="responder-two",
            idempotency_key="incident-submit-shared",
        )

        self.assertNotEqual(first["id"], second["id"])
        self.assertEqual(len(self.repository.list("INCIDENT")), 2)

    def test_remediation_idempotency_key_replays_original_proposal(self) -> None:
        incident = self.create_incident()
        first = self.create_remediation(
            incident["id"],
            subject="responder-subject",
            groups=("OpsSentinel-Responder",),
            idempotency_key="remediation-submit-001",
        )
        second = self.create_remediation(
            incident["id"],
            subject="responder-subject",
            groups=("OpsSentinel-Responder",),
            idempotency_key="remediation-submit-001",
        )

        self.assertEqual(first, second)
        self.assertEqual(len(self.repository.list("REMEDIATION")), 1)
        self.assertEqual(len(self.repository.list("AUDIT")), 2)

    def test_invalid_idempotency_key_is_rejected_before_writing(self) -> None:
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
            idempotency_key="invalid key with spaces",
        )

        self.assertEqual(response["statusCode"], 400)
        self.assertEqual(self.repository.list("INCIDENT"), [])
        self.assertEqual(self.repository.list("AUDIT"), [])

    def test_expired_idempotency_key_can_be_reused_atomically(self) -> None:
        first = self.create_incident(idempotency_key="incident-submit-expiring")
        idempotency_item_key = next(
            item_key
            for item_key in self.table.items
            if item_key[0].startswith("IDEMPOTENCY#")
        )
        idempotency_item = self.table.items[idempotency_item_key]
        idempotency_item["record"]["expiresAt"] = 1
        idempotency_item["expiresAt"] = 1

        second = self.create_incident(idempotency_key="incident-submit-expiring")

        self.assertNotEqual(first["id"], second["id"])
        self.assertEqual(len(self.repository.list("INCIDENT")), 2)
        self.assertEqual(len(self.repository.list("EVENT")), 2)
        self.assertEqual(len(self.repository.list("AUDIT")), 2)
        refreshed_idempotency_item = self.table.items[idempotency_item_key]
        self.assertEqual(refreshed_idempotency_item["version"], 2)
        self.assertGreater(refreshed_idempotency_item["expiresAt"], 1)

    def test_failed_idempotent_create_can_be_retried_without_partial_records(self) -> None:
        first_response = self.invoke_after_transaction_failure(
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
            idempotency_key="incident-submit-retry",
        )
        retry_response = self.invoke(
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
            idempotency_key="incident-submit-retry",
        )

        self.assertEqual(first_response["statusCode"], 500)
        self.assertEqual(retry_response["statusCode"], 201)
        self.assertEqual(len(self.repository.list("INCIDENT")), 1)
        self.assertEqual(len(self.repository.list("EVENT")), 1)
        self.assertEqual(len(self.repository.list("AUDIT")), 1)
        self.assertEqual(len(self.repository.list("IDEMPOTENCY")), 1)

    def test_requests_without_idempotency_key_keep_existing_create_behavior(self) -> None:
        first = self.create_incident()
        second = self.create_incident()

        self.assertNotEqual(first["id"], second["id"])
        self.assertEqual(len(self.repository.list("INCIDENT")), 2)

    def test_transaction_version_conflict_preserves_records_and_audit(self) -> None:
        incident = self.create_incident()
        stored_incident = self.repository.get("INCIDENT", incident["id"])
        self.assertIsNotNone(stored_incident)
        original_audit = self.repository.list("AUDIT")
        updated_incident = {
            **stored_incident.record,
            "status": "Investigating",
        }
        audit = AuditLogger(self.repository, "admin-subject")
        audit_entry = audit.build_entry(
            "Incident status changed",
            incident["resourceId"],
            incident["id"],
            "Open -> Investigating",
        )

        with self.assertRaises(ConflictError):
            self.repository.transact_write(
                creates=(audit.as_create_record(audit_entry),),
                updates=(
                    UpdateRecord(
                        "INCIDENT",
                        incident["id"],
                        updated_incident,
                        stored_incident.version + 1,
                    ),
                ),
                client_request_token=audit_entry["id"],
            )

        self.assertEqual(
            self.repository.get("INCIDENT", incident["id"]),
            stored_incident,
        )
        self.assertEqual(self.repository.list("AUDIT"), original_audit)

    def test_approval_retry_writes_one_audit_entry_with_verified_actor(self) -> None:
        incident = self.create_incident()
        remediation = self.create_remediation(incident["id"])

        failed = self.invoke_after_transaction_failure(
            "POST",
            f"/remediations/{remediation['id']}/approve",
            groups=("OpsSentinel-Approver",),
            subject="approver-subject",
        )
        approved = self.invoke(
            "POST",
            f"/remediations/{remediation['id']}/approve",
            groups=("OpsSentinel-Approver",),
            subject="approver-subject",
        )
        repeated = self.invoke(
            "POST",
            f"/remediations/{remediation['id']}/approve",
            groups=("OpsSentinel-Approver",),
            subject="approver-subject",
        )
        decision_audits = [
            entry
            for entry in self.repository.list("AUDIT")
            if entry["action"] == "Remediation approved"
        ]

        self.assertEqual(failed["statusCode"], 500)
        self.assertEqual(approved["statusCode"], 200)
        self.assertEqual(repeated["statusCode"], 409)
        self.assertEqual(len(decision_audits), 1)
        self.assertEqual(decision_audits[0]["actor"], "approver-subject")

    def test_replaying_same_transaction_token_does_not_duplicate_audit(self) -> None:
        audit = AuditLogger(self.repository, "responder-subject")
        audit_entry = audit.build_entry(
            "Remediation requested",
            "worker-01",
            "INC-1",
            "Pending approval",
        )
        event = {
            "id": "EVT-TRANSACTION-RETRY",
            "at": "2026-12-22T12:00:00Z",
            "source": "OpsSentinel API",
            "type": "Remediation requested",
            "severity": "Warning",
            "description": "Scale application worker",
            "incidentId": "INC-1",
        }
        creates = (
            CreateRecord("EVENT", event["id"], event),
            audit.as_create_record(audit_entry),
        )

        self.repository.transact_write(
            creates=creates,
            client_request_token=audit_entry["id"],
        )
        self.repository.transact_write(
            creates=creates,
            client_request_token=audit_entry["id"],
        )

        self.assertEqual(len(self.repository.list("EVENT")), 1)
        self.assertEqual(len(self.repository.list("AUDIT")), 1)
        self.assertEqual(self.repository.list("AUDIT")[0]["actor"], "responder-subject")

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
