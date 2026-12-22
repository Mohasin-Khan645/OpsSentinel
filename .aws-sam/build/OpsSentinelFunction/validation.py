"""Small, explicit request validators for the HTTP API."""

from typing import Any

from errors import ValidationError

SEVERITIES = {"Critical", "Warning", "Info"}
INCIDENT_STATUSES = {"Open", "Investigating", "Mitigated", "Resolved", "False Positive"}
REMEDIATION_RISKS = {"Low", "Medium", "High"}


def require_object(value: Any, label: str = "Request body") -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ValidationError(f"{label} must be a JSON object.")
    return value


def reject_unknown_fields(body: dict[str, Any], allowed: set[str]) -> None:
    unknown = sorted(set(body) - allowed)
    if unknown:
        names = ", ".join(unknown)
        raise ValidationError(f"Unsupported request field(s): {names}.")


def require_text(
    body: dict[str, Any],
    field: str,
    *,
    minimum: int = 1,
    maximum: int = 500,
) -> str:
    value = body.get(field)
    if not isinstance(value, str):
        raise ValidationError(f"'{field}' must be a string.")

    normalized = value.strip()
    if not minimum <= len(normalized) <= maximum:
        raise ValidationError(
            f"'{field}' must contain between {minimum} and {maximum} characters."
        )
    return normalized


def require_choice(body: dict[str, Any], field: str, choices: set[str]) -> str:
    value = body.get(field)
    if not isinstance(value, str) or value not in choices:
        options = ", ".join(sorted(choices))
        raise ValidationError(f"'{field}' must be one of: {options}.")
    return value


def require_text_list(
    body: dict[str, Any],
    field: str,
    *,
    maximum_items: int = 12,
) -> list[str]:
    value = body.get(field)
    if not isinstance(value, list) or len(value) > maximum_items:
        raise ValidationError(
            f"'{field}' must be a list with at most {maximum_items} items."
        )

    result: list[str] = []
    for index, item in enumerate(value):
        if not isinstance(item, str) or not item.strip() or len(item.strip()) > 300:
            raise ValidationError(
                f"'{field}[{index}]' must be a non-empty string under 300 characters."
            )
        result.append(item.strip())
    return result


def validate_incident_input(value: Any) -> dict[str, str]:
    body = require_object(value)
    reject_unknown_fields(
        body,
        {"title", "description", "severity", "category", "resourceId", "environment"},
    )
    return {
        "title": require_text(body, "title", minimum=5, maximum=120),
        "description": require_text(body, "description", minimum=12, maximum=2000),
        "severity": require_choice(body, "severity", SEVERITIES),
        "category": require_text(body, "category", maximum=60),
        "resourceId": require_text(body, "resourceId", maximum=160),
        "environment": require_text(body, "environment", maximum=60),
    }


def validate_status_input(value: Any) -> str:
    body = require_object(value)
    reject_unknown_fields(body, {"status"})
    return require_choice(body, "status", INCIDENT_STATUSES)


def validate_remediation_input(value: Any) -> dict[str, Any]:
    body = require_object(value)
    reject_unknown_fields(
        body,
        {
            "incidentId",
            "resourceId",
            "action",
            "risk",
            "reason",
            "expected",
            "prerequisites",
            "rollback",
        },
    )
    return {
        "incidentId": require_text(body, "incidentId", maximum=100),
        "resourceId": require_text(body, "resourceId", maximum=160),
        "action": require_text(body, "action", maximum=120),
        "risk": require_choice(body, "risk", REMEDIATION_RISKS),
        "reason": require_text(body, "reason", minimum=8, maximum=1000),
        "expected": require_text(body, "expected", maximum=1000),
        "prerequisites": require_text_list(body, "prerequisites"),
        "rollback": require_text(body, "rollback", maximum=1000),
    }


def validate_rejection_input(value: Any) -> str:
    body = require_object(value)
    reject_unknown_fields(body, {"reason"})
    return require_text(body, "reason", minimum=8, maximum=1000)
