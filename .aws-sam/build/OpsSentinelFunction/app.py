"""AWS Lambda entry point."""

import logging
from typing import Any

from config import ConfigurationError, Settings
from errors import ApiError
from http_response import failure, response
from repository import DynamoRepository
from router import dispatch, parse_request

LOGGER = logging.getLogger(__name__)
LOGGER.setLevel(logging.INFO)

_repository: DynamoRepository | None = None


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
        request = parse_request(event)
        settings = Settings.from_environment()
        result = dispatch(request, get_repository(), actor=settings.actor)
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
