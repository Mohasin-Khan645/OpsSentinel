"""Environment-backed configuration for the Lambda application."""

from dataclasses import dataclass
import os


class ConfigurationError(RuntimeError):
    """Raised when a required runtime setting is missing."""


@dataclass(frozen=True)
class Settings:
    table_name: str
    region: str
    actor: str

    @classmethod
    def from_environment(cls) -> "Settings":
        table_name = os.environ.get("TABLE_NAME", "").strip()
        if not table_name:
            raise ConfigurationError("TABLE_NAME is required.")

        region = (
            os.environ.get("AWS_REGION")
            or os.environ.get("AWS_DEFAULT_REGION")
            or "ap-south-1"
        )
        actor = os.environ.get("SERVICE_ACTOR", "opssentinel-api").strip()

        return cls(
            table_name=table_name,
            region=region,
            actor=actor or "opssentinel-api",
        )
