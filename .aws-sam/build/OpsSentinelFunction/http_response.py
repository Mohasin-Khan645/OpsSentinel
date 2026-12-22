"""HTTP API response helpers."""

import json
from decimal import Decimal
from typing import Any

from errors import ApiError


def _json_default(value: Any) -> int | float:
    if isinstance(value, Decimal):
        if value == value.to_integral_value():
            return int(value)
        return float(value)
    raise TypeError(f"Unsupported JSON value: {type(value).__name__}")


def success(data: Any, status_code: int = 200) -> dict[str, Any]:
    return response(status_code, {"data": data})


def failure(error: ApiError) -> dict[str, Any]:
    return response(
        error.status_code,
        {"error": {"code": error.code, "message": error.message}},
    )


def response(status_code: int, payload: dict[str, Any]) -> dict[str, Any]:
    return {
        "statusCode": status_code,
        "headers": {"content-type": "application/json; charset=utf-8"},
        "body": json.dumps(payload, ensure_ascii=False, default=_json_default),
    }
