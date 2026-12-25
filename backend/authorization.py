"""Authenticated principals and role checks for API Gateway requests."""

import json
import logging
from dataclasses import dataclass
from typing import Any, Mapping

from errors import AuthenticationError, AuthorizationError

ADMIN = "ADMIN"
RESPONDER = "RESPONDER"
APPROVER = "APPROVER"

API_ACCESS_SCOPE = "opssentinel-api/access"

LOGGER = logging.getLogger(__name__)


def _normalize_cognito_groups(value: Any) -> tuple[list[str], bool]:
    if isinstance(value, (list, tuple)):
        if not all(isinstance(group, str) for group in value):
            return [], False
        return list(value), True

    if not isinstance(value, str):
        return [], False

    claim_text = value.strip()
    if not claim_text:
        return [], True

    try:
        decoded_claim = json.loads(claim_text)
    except json.JSONDecodeError:
        decoded_claim = None
    else:
        if isinstance(decoded_claim, str):
            return [decoded_claim], True

        if isinstance(decoded_claim, list):
            if not all(isinstance(group, str) for group in decoded_claim):
                return [], False
            return decoded_claim, True

        return [], False

    if claim_text.startswith("[") and claim_text.endswith("]"):
        claim_text = claim_text[1:-1].strip()

    if not claim_text:
        return [], True

    separator = "," if "," in claim_text else None
    raw_group_names = claim_text.split(separator) if separator else claim_text.split()
    group_names = [
        group_name.strip().strip("\"'").strip()
        for group_name in raw_group_names
        if group_name.strip().strip("\"'").strip()
    ]

    return group_names, True

GROUP_ROLES = {
    "OpsSentinel-Admin": ADMIN,
    "OpsSentinel-Responder": RESPONDER,
    "OpsSentinel-Approver": APPROVER,
}


def _log_authorization_diagnostic(event: Mapping[str, Any], rejected_check: str) -> None:
    request_context = event.get("requestContext")
    authorizer = request_context.get("authorizer") if isinstance(request_context, Mapping) else None
    jwt_context = authorizer.get("jwt") if isinstance(authorizer, Mapping) else None
    claims = jwt_context.get("claims") if isinstance(jwt_context, Mapping) else None

    groups_claim_exists = isinstance(claims, Mapping) and "cognito:groups" in claims
    group_claim = claims.get("cognito:groups") if isinstance(claims, Mapping) else None
    group_names, _ = _normalize_cognito_groups(group_claim)
    scopes = jwt_context.get("scopes", []) if isinstance(jwt_context, Mapping) else []
    required_api_scope_exists = (
        isinstance(scopes, (list, tuple)) and API_ACCESS_SCOPE in scopes
    )

    LOGGER.warning(
        "authorization_diagnostic access_token_exists=%s "
        "cognito_groups_claim_exists=%s group_names=%s "
        "required_api_scope_exists=%s rejected_check=%s",
        isinstance(jwt_context, Mapping),
        groups_claim_exists,
        group_names,
        required_api_scope_exists,
        rejected_check,
    )


def _reject_authorization(
    event: Mapping[str, Any], rejected_check: str, error: Exception
) -> None:
    _log_authorization_diagnostic(event, rejected_check)
    raise error


@dataclass(frozen=True)
class Principal:
    """Identity and application permissions from API Gateway's verified JWT."""

    subject: str
    roles: frozenset[str]
    scopes: frozenset[str]

    @classmethod
    def from_event(cls, event: Mapping[str, Any]) -> "Principal":
        request_context = event.get("requestContext")
        if not isinstance(request_context, Mapping):
            _reject_authorization(event, "request_context", AuthenticationError())

        authorizer = request_context.get("authorizer")
        if not isinstance(authorizer, Mapping):
            _reject_authorization(event, "authorizer_context", AuthenticationError())

        jwt_context = authorizer.get("jwt")
        if not isinstance(jwt_context, Mapping):
            _reject_authorization(event, "jwt_context", AuthenticationError())

        claims = jwt_context.get("claims")
        if not isinstance(claims, Mapping):
            _reject_authorization(event, "verified_claims", AuthenticationError())

        subject = claims.get("sub")
        if not isinstance(subject, str) or not subject.strip():
            _reject_authorization(event, "subject", AuthenticationError())

        groups, groups_format_valid = _normalize_cognito_groups(
            claims.get("cognito:groups", [])
        )
        if not groups_format_valid:
            _reject_authorization(
                event,
                "cognito_groups_format",
                AuthorizationError("The account has no supported OpsSentinel role."),
            )

        roles = frozenset(
            GROUP_ROLES[group]
            for group in groups
            if group in GROUP_ROLES
        )
        if not roles:
            _reject_authorization(
                event,
                "supported_cognito_group",
                AuthorizationError("The account has no supported OpsSentinel role."),
            )

        scopes = jwt_context.get("scopes", [])
        if not isinstance(scopes, (list, tuple)):
            _reject_authorization(
                event,
                "api_scope_format",
                AuthorizationError("The request does not have the required API scope."),
            )

        verified_scopes = frozenset(
            scope for scope in scopes if isinstance(scope, str) and scope
        )
        if API_ACCESS_SCOPE not in verified_scopes:
            _reject_authorization(
                event,
                "required_api_scope",
                AuthorizationError("The request does not have the required API scope."),
            )

        return cls(
            subject=subject.strip(),
            roles=roles,
            scopes=verified_scopes,
        )

    def has_any_role(self, *roles: str) -> bool:
        return bool(self.roles.intersection(roles))

    def require_any_role(self, *roles: str) -> None:
        if not self.has_any_role(*roles):
            raise AuthorizationError("You are not authorized to perform this operation.")
