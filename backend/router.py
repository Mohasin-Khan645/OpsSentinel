"""HTTP API routing for API Gateway HTTP API payload format 2.0."""

import base64
from dataclasses import dataclass
import json
import re
from typing import Any
from urllib.parse import unquote

from authorization import ADMIN, RESPONDER, Principal
from audit import AuditLogger, utc_now
from errors import ApiError, NotFoundError, ValidationError
from http_response import response, success
from repository import DynamoRepository
from services.incidents import IncidentService
from services.remediations import RemediationService

MAX_BODY_BYTES = 64 * 1024


@dataclass(frozen=True)
class HttpRequest:
    method: str
    path: str
    body: Any
    idempotency_key: str | None = None


def parse_request(event: dict[str, Any]) -> HttpRequest:
    request_context = event.get("requestContext") or {}
    http_context = request_context.get("http") or {}
    method = str(http_context.get("method") or event.get("httpMethod") or "GET").upper()
    raw_path = event.get("rawPath") or event.get("path") or "/"
    path = "/" + str(raw_path).strip("/")
    stage = str(request_context.get("stage") or "")

    if stage and stage != "$default":
        stage_prefix = f"/{stage}"
        if path == stage_prefix:
            path = "/"
        elif path.startswith(f"{stage_prefix}/"):
            path = path[len(stage_prefix) :]

    body = _parse_body(event)
    idempotency_key = None
    if method == "POST" and path in {"/incidents", "/remediations"}:
        idempotency_key = _parse_idempotency_key(event)

    return HttpRequest(
        method=method,
        path=path,
        body=body,
        idempotency_key=idempotency_key,
    )


def _parse_idempotency_key(event: dict[str, Any]) -> str | None:
    headers = event.get("headers") or {}
    if not isinstance(headers, dict):
        raise ValidationError("Request headers are invalid.")

    header_value = next(
        (
            value
            for name, value in headers.items()
            if isinstance(name, str) and name.lower() == "idempotency-key"
        ),
        None,
    )
    if header_value is None:
        return None
    if not isinstance(header_value, str):
        raise ValidationError("Idempotency-Key must be a string.")

    key = header_value.strip()
    if not re.fullmatch(r"[A-Za-z0-9._~-]{1,128}", key):
        raise ValidationError(
            "Idempotency-Key must contain 1 to 128 letters, numbers, dots, "
            "underscores, hyphens, or tildes."
        )

    return key


def _parse_body(event: dict[str, Any]) -> Any:
    raw_body = event.get("body")
    if raw_body is None or raw_body == "":
        return None

    if event.get("isBase64Encoded"):
        try:
            raw_body = base64.b64decode(raw_body, validate=True)
        except (ValueError, TypeError) as error:
            raise ValidationError("Request body is not valid base64.") from error
    elif isinstance(raw_body, str):
        raw_body = raw_body.encode("utf-8")

    if not isinstance(raw_body, bytes) or len(raw_body) > MAX_BODY_BYTES:
        raise ValidationError("Request body exceeds the 64 KiB limit.")

    try:
        return json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise ValidationError("Request body must be valid JSON.") from error


def dispatch(
    request: HttpRequest,
    repository: DynamoRepository,
    *,
    principal: Principal,
) -> dict[str, Any]:
    if request.method == "OPTIONS":
        return response(204, {})

    if request.method == "GET" and request.path == "/health":
        return _health(repository)

    audit = AuditLogger(repository, principal.subject)
    incidents = IncidentService(repository, audit, principal)
    remediations = RemediationService(repository, audit, principal)

    if request.path == "/incidents":
        if request.method == "GET":
            return success(incidents.list())
        if request.method == "POST":
            return success(
                incidents.create(
                    request.body,
                    idempotency_key=request.idempotency_key,
                ),
                status_code=201,
            )

    incident_match = re.fullmatch(r"/incidents/([^/]+)(?:/status)?", request.path)
    if incident_match:
        identifier = unquote(incident_match.group(1))
        if request.method == "GET" and not request.path.endswith("/status"):
            return success(incidents.get(identifier))
        if request.method == "PATCH" and request.path.endswith("/status"):
            return success(incidents.update_status(identifier, request.body))

    if request.method == "GET" and request.path == "/resources":
        principal.require_any_role(ADMIN, RESPONDER)
        return success(repository.list("RESOURCE"))
    if request.method == "GET" and request.path == "/events":
        principal.require_any_role(ADMIN, RESPONDER)
        return success(repository.list("EVENT"))
    if request.method == "GET" and request.path == "/recovery":
        principal.require_any_role(ADMIN, RESPONDER)
        return success(repository.list("RECOVERY"))
    if request.method == "GET" and request.path == "/remediations":
        return success(remediations.list())
    remediation_detail_match = re.fullmatch(r"/remediations/([^/]+)", request.path)
    if request.method == "GET" and remediation_detail_match:
        identifier = unquote(remediation_detail_match.group(1))
        return success(remediations.get(identifier))
    if request.method == "POST" and request.path == "/remediations":
        return success(
            remediations.create(
                request.body,
                idempotency_key=request.idempotency_key,
            ),
            status_code=201,
        )
    if request.method == "GET" and request.path == "/audit":
        principal.require_any_role(ADMIN)
        return success(repository.list("AUDIT", limit=200))

    remediation_match = re.fullmatch(
        r"/remediations/([^/]+)/(approve|reject|cancel)",
        request.path,
    )
    if request.method == "POST" and remediation_match:
        identifier = unquote(remediation_match.group(1))
        operation = remediation_match.group(2)
        if operation == "approve":
            return success(remediations.approve(identifier))
        if operation == "reject":
            return success(remediations.reject(identifier, request.body))
        return success(remediations.cancel(identifier))

    if request.path.startswith("/incidents/") or request.path.startswith(
        "/remediations/"
    ):
        raise NotFoundError("Route", request.path)
    raise NotFoundError("Route", request.path)


def _health(repository: DynamoRepository) -> dict[str, Any]:
    try:
        repository.health_check()
    except Exception as error:
        raise ApiError(
            503,
            "DEPENDENCY_UNAVAILABLE",
            "The application data store is unavailable.",
        ) from error

    return success(
        {
            "status": "ok",
            "service": "opssentinel-api",
            "database": "reachable",
            "timestamp": utc_now(),
        }
    )
