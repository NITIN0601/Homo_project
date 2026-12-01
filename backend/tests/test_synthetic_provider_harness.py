import unittest
from dataclasses import dataclass, field

from pydantic import SecretStr
from services.synthetic_provider_harness import (
    ProviderCredentialUnavailable,
    ProviderRegistry,
    SyntheticProviderHarness,
)


@dataclass
class FakeProvider:
    provider_id: str
    requires_secret: bool = True
    models: frozenset[str] = frozenset({"synthetic-model"})
    calls: list[tuple[str, str, SecretStr | None]] = field(default_factory=list)

    async def generate(self, *, model: str, prompt: str, secret: SecretStr | None) -> str:
        self.calls.append((model, prompt, secret))
        return "synthetic result"


class FakeSecretStore:
    def __init__(self, secrets):
        self.secrets = secrets
        self.requests = []

    async def get_provider_secret(self, tenant_id, provider_id):
        self.requests.append((tenant_id, provider_id))
        return self.secrets.get((tenant_id, provider_id))


class FailingSecretStore:
    async def get_provider_secret(self, tenant_id, provider_id):
        raise RuntimeError("secret store unavailable")


class TestSyntheticProviderHarness(unittest.IsolatedAsyncioTestCase):
    async def test_each_provider_uses_only_the_fixed_probe_and_tenant_secret(self):
        ids = ("gemini", "groq", "openai", "anthropic", "ollama")
        providers = [FakeProvider(provider_id, requires_secret=provider_id != "ollama") for provider_id in ids]
        secrets = FakeSecretStore({("clinic-a", provider_id): SecretStr("synthetic-key") for provider_id in ids})
        harness = SyntheticProviderHarness(ProviderRegistry(providers), secrets)

        for provider in providers:
            result = await harness.run("clinic-a", provider.provider_id, "synthetic-model")
            self.assertEqual(result, "synthetic result")
            model, prompt, secret = provider.calls[0]
            self.assertEqual(model, "synthetic-model")
            self.assertEqual(prompt, "Synthetic connectivity test. Reply with READY.")
            if provider.requires_secret:
                self.assertEqual(secret.get_secret_value(), "synthetic-key")
            else:
                self.assertIsNone(secret)
        self.assertEqual(secrets.requests, [("clinic-a", provider_id) for provider_id in ids[:-1]])

    async def test_missing_other_tenant_secret_and_unapproved_model_do_not_call_provider(self):
        provider = FakeProvider("gemini")
        secrets = FakeSecretStore({("clinic-a", "gemini"): SecretStr("synthetic-key")})
        harness = SyntheticProviderHarness(ProviderRegistry([provider]), secrets)
        with self.assertRaises(ProviderCredentialUnavailable):
            await harness.run("clinic-b", "gemini", "synthetic-model")
        with self.assertRaisesRegex(ValueError, "(?i)model"):
            await harness.run("clinic-a", "gemini", "unapproved-model")
        with self.assertRaisesRegex(ValueError, "(?i)provider"):
            await harness.run("clinic-a", "unknown", "synthetic-model")
        self.assertEqual(provider.calls, [])
        self.assertEqual(secrets.requests, [("clinic-b", "gemini")])

    async def test_rejects_empty_tenant_and_empty_secret_without_invocation(self):
        provider = FakeProvider("openai")
        harness = SyntheticProviderHarness(
            ProviderRegistry([provider]), FakeSecretStore({("clinic-a", "openai"): SecretStr("")})
        )
        with self.assertRaisesRegex(ValueError, "(?i)tenant"):
            await harness.run(" ", "openai", "synthetic-model")
        with self.assertRaises(ProviderCredentialUnavailable):
            await harness.run("clinic-a", "openai", "synthetic-model")
        self.assertEqual(provider.calls, [])

    async def test_secret_store_failure_is_not_reported_as_success(self):
        provider = FakeProvider("groq")
        harness = SyntheticProviderHarness(ProviderRegistry([provider]), FailingSecretStore())
        with self.assertRaisesRegex(RuntimeError, "secret store unavailable"):
            await harness.run("clinic-a", "groq", "synthetic-model")
        self.assertEqual(provider.calls, [])

    def test_registry_rejects_duplicate_and_unknown_providers(self):
        with self.assertRaisesRegex(ValueError, "(?i)duplicate"):
            ProviderRegistry([FakeProvider("gemini"), FakeProvider("gemini")])
        with self.assertRaisesRegex(ValueError, "(?i)provider"):
            ProviderRegistry([FakeProvider("unknown")])


if __name__ == "__main__":
    unittest.main()
