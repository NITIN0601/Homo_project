"""Synthetic-only adapter contracts; this harness is not a clinical authorization boundary."""

from collections.abc import Iterable
from typing import Protocol

from pydantic import SecretStr
from services.ai_provider_catalog import get_ai_provider_catalog

_SYNTHETIC_PROBE = "Synthetic connectivity test. Reply with READY."


class ProviderAdapter(Protocol):
    provider_id: str
    requires_secret: bool
    models: frozenset[str]

    async def generate(self, *, model: str, prompt: str, secret: SecretStr | None) -> str: ...


class TenantProviderSecretStore(Protocol):
    async def get_provider_secret(self, tenant_id: str, provider_id: str) -> SecretStr | None: ...


class ProviderCredentialUnavailable(Exception):
    pass


class ProviderRegistry:
    def __init__(self, providers: Iterable[ProviderAdapter]) -> None:
        known_ids = {provider.id for provider in get_ai_provider_catalog().providers}
        self._providers: dict[str, ProviderAdapter] = {}
        for provider in providers:
            if provider.provider_id not in known_ids:
                raise ValueError("Unknown provider.")
            if provider.provider_id in self._providers:
                raise ValueError("Duplicate provider registration.")
            self._providers[provider.provider_id] = provider

    def get(self, provider_id: str) -> ProviderAdapter:
        provider = self._providers.get(provider_id)
        if provider is None:
            raise ValueError("Provider is not registered.")
        return provider


class SyntheticProviderHarness:
    def __init__(self, providers: ProviderRegistry, secrets: TenantProviderSecretStore) -> None:
        self._providers = providers
        self._secrets = secrets

    async def run(self, tenant_id: str, provider_id: str, model: str) -> str:
        if not tenant_id or tenant_id != tenant_id.strip():
            raise ValueError("A valid tenant is required.")
        provider = self._providers.get(provider_id)
        if model not in provider.models:
            raise ValueError("Model is not approved for this provider.")

        secret = None
        if provider.requires_secret:
            secret = await self._secrets.get_provider_secret(tenant_id, provider_id)
            if secret is None or not secret.get_secret_value().strip():
                raise ProviderCredentialUnavailable("Tenant provider credential is unavailable.")

        return await provider.generate(model=model, prompt=_SYNTHETIC_PROBE, secret=secret)
