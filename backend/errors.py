"""Public API errors that can safely be returned to clients."""


class ApiError(Exception):
    """An expected request or application error with an HTTP status."""

    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


class ValidationError(ApiError):
    def __init__(self, message: str) -> None:
        super().__init__(400, "VALIDATION_ERROR", message)


class AuthenticationError(ApiError):
    def __init__(self) -> None:
        super().__init__(
            401,
            "UNAUTHENTICATED",
            "A valid authenticated request is required.",
        )


class AuthorizationError(ApiError):
    def __init__(
        self,
        message: str = "You are not authorized to perform this operation.",
    ) -> None:
        super().__init__(403, "FORBIDDEN", message)


class NotFoundError(ApiError):
    def __init__(self, entity: str, identifier: str) -> None:
        super().__init__(404, "NOT_FOUND", f"{entity} '{identifier}' was not found.")


class ConflictError(ApiError):
    def __init__(self, message: str) -> None:
        super().__init__(409, "INVALID_TRANSITION", message)
