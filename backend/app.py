"""AWS Lambda entry point."""

from collections.abc import Mapping
import logging
import os
from typing import Any

from authorization import Principal
from config import ConfigurationError, Settings
from errors import ApiError
from http_response import failure, response
from repository import DynamoRepository
from router import dispatch, parse_request

LOGGER = logging.getLogger(__name__)
LOGGER.setLevel(logging.INFO)

_repository: DynamoRepository | None = None

CORS_ALLOWED_METHODS = "GET,POST,PATCH,OPTIONS"
CORS_ALLOWED_HEADERS = "Authorization,Content-Type,Idempotency-Key"
CORS_MAX_AGE_SECONDS = "600"


def get_repository() -> DynamoRepository:
    global _repository
    if _repository is None:
        settings = Settings.from_environment()
        _repository = DynamoRepository(
            table_name=settings.table_name,
            region=settings.region,
        )
    return _repository


def lambda_handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    del context
    try:
        if _event_http_method(event) == "OPTIONS":
            return _preflight_response(event)

        request = parse_request(event)

        principal = Principal.from_event(event)
        result = dispatch(request, get_repository(), principal=principal)
        LOGGER.info(
            "request_completed method=%s path=%s status=%s",
            request.method,
            request.path,
            result["statusCode"],
        )
        return result
    except ApiError as error:
        return failure(error)
    except ConfigurationError:
        LOGGER.exception("Lambda configuration is incomplete.")
        return failure(
            ApiError(
                503,
                "SERVICE_NOT_CONFIGURED",
                "The application data store is not configured.",
            )
        )
    except Exception:
        LOGGER.exception("Unhandled request failure.")
        return response(
            500,
            {
                "error": {
                    "code": "INTERNAL_ERROR",
                    "message": "The request could not be completed.",
                }
            },
        )


def _event_http_method(event: Mapping[str, Any]) -> str:
    request_context = event.get("requestContext")
    method: Any = None

    if isinstance(request_context, Mapping):
        http_context = request_context.get("http")
        if isinstance(http_context, Mapping):
            method = http_context.get("method")

        if not method:
            method = request_context.get("httpMethod")

    if not method:
        route_key = event.get("routeKey")
        if not route_key and isinstance(request_context, Mapping):
            route_key = request_context.get("routeKey")
        if isinstance(route_key, str):
            method = route_key.partition(" ")[0]

    if not method:
        method = event.get("httpMethod")

    if not isinstance(method, str):
        return ""

    return method.strip().upper()


def _preflight_response(event: Mapping[str, Any]) -> dict[str, Any]:
    response_headers: dict[str, str] = {
        "access-control-allow-methods": CORS_ALLOWED_METHODS,
        "access-control-allow-headers": CORS_ALLOWED_HEADERS,
        "access-control-max-age": CORS_MAX_AGE_SECONDS,
        "vary": "Origin",
    }
    request_origin = _request_origin(event)
    configured_origins = {
        origin.strip()
        for origin in os.environ.get("CORS_ALLOWED_ORIGINS", "").split(",")
        if origin.strip()
    }

    if request_origin in configured_origins:
        response_headers["access-control-allow-origin"] = request_origin

    preflight = response(204, {})
    preflight["body"] = ""
    preflight["headers"].update(response_headers)
    return preflight


def _request_origin(event: Mapping[str, Any]) -> str:
    headers = event.get("headers")
    if not isinstance(headers, Mapping):
        return ""

    for name, value in headers.items():
        if isinstance(name, str) and name.lower() == "origin":
            return value.strip() if isinstance(value, str) else ""

    return ""
