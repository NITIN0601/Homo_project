"""Validation for non-secret tenant AI configuration."""

from collections.abc import Mapping
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, ValidationError


class HospitalLLMSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    provider: str = Field(default="gemini", min_length=1, example="gemini")
    modelId: str = Field(default="gemini-1.5-flash", min_length=1, example="gemini-1.5-flash")
    endpointUrl: str = Field(default="", example="")


def validate_llm_configuration(payload: Mapping[str, Any]) -> HospitalLLMSchema | None:
    if any(isinstance(key, str) and key.startswith("llm") and key != "llmConfig" for key in payload):
        raise ValueError("Unsupported AI provider configuration field.")
    if "llmConfig" not in payload:
        return None

    config = payload["llmConfig"]
    if not isinstance(config, Mapping):
        raise ValueError("Invalid AI provider configuration.")
    if "apiKey" in config or "api_key" in config:
        raise ValueError("AI provider credentials cannot be supplied in tenant configuration.")
    try:
        return HospitalLLMSchema.model_validate(config)
    except ValidationError as exc:
        raise ValueError("Invalid AI provider configuration.") from exc
