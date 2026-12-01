import unittest
from unittest.mock import AsyncMock, patch

from core.security import create_access_token
from fastapi import FastAPI
from fastapi.testclient import TestClient
from routes.clinical_records import router
from services.llm_scribe import (
    execute_scribe_pipeline,
    parse_clinical_text_to_case_analysis,
    structure_with_anthropic,
    structure_with_gemini,
    structure_with_groq,
    structure_with_ollama,
    structure_with_openai,
)


class TestProviderCatalog(unittest.TestCase):
    def setUp(self):
        self.app = FastAPI()
        self.app.include_router(router)
        self.client = TestClient(self.app)

    def test_catalog_is_authorized_and_cannot_expose_provider_secrets(self):
        with patch("core.security.settings.USE_MOCK_DATA", False), patch(
            "core.config.settings.GEMINI_API_KEY", "synthetic-secret"
        ):
            user = {"role": "admin", "hospital_id": "clinic-a", "permissions": ["clinical.records.manage"]}
            token = create_access_token(user)
            response = self.client.get(
                "/ai/providers",
                headers={"Authorization": f"Bearer {token}", "X-Hospital-ID": "clinic-b"},
            )
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.headers["cache-control"], "no-store")
            providers = response.json()["providers"]
            self.assertEqual(
                {provider["id"] for provider in providers},
                {"gemini", "groq", "openai", "anthropic", "ollama"},
            )
            self.assertTrue(all(provider["available"] is False for provider in providers))
            self.assertTrue(all(set(provider) == {"id", "name", "available"} for provider in providers))
            self.assertNotIn("synthetic-secret", response.text)

            without_permission = create_access_token({**user, "permissions": []})
            self.assertEqual(self.client.get(
                "/ai/providers", headers={"Authorization": f"Bearer {without_permission}"}
            ).status_code, 403)
            without_hospital = create_access_token({"role": "admin", "permissions": ["clinical.records.manage"]})
            self.assertEqual(self.client.get(
                "/ai/providers", headers={"Authorization": f"Bearer {without_hospital}"}
            ).status_code, 403)
            self.assertEqual(self.client.get("/ai/providers").status_code, 401)


class TestClinicalAiApiCredentials(unittest.TestCase):
    def setUp(self):
        hospitals = [{
            "id": "clinic-a",
            "features": {"enableAIGovernance": True},
            "featureLimits": {"enableAIGovernance": True},
        }]
        patcher = patch("services.ai_governance.get_all_hospitals", return_value=hospitals)
        patcher.start()
        self.addCleanup(patcher.stop)
        app = FastAPI()
        app.include_router(router)
        self.client = TestClient(app)
        token = create_access_token({
            "role": "admin", "hospital_id": "clinic-a", "permissions": ["clinical.records.manage"]
        })
        self.headers = {"Authorization": f"Bearer {token}"}

    def test_request_credentials_are_rejected_without_echo_or_provider_execution(self):
        with patch(
            "routes.clinical_records.parse_clinical_text_to_case_analysis",
            new_callable=AsyncMock, return_value={},
        ) as parse:
            for mode in (False, True):
                with patch("core.config.settings.USE_MOCK_DATA", mode):
                    for field in ("api_key", "apiKey", "llm_api_key", "llmApiKey", "provider_api_key", "providerApiKey"):
                        for body in (
                            {"text": "synthetic text", field: "synthetic-secret"},
                            {field: "synthetic-secret"},
                            {"text": "synthetic text", field: ""},
                            {"text": "synthetic text", field: None},
                        ):
                            with self.subTest(mock_mode=mode, field=field, body=body):
                                response = self.client.post("/ai/parse-homeopathy", json=body, headers=self.headers)
                                self.assertEqual(response.status_code, 400)
                                self.assertNotIn("synthetic-secret", response.text)
            parse.assert_not_awaited()

    def test_authorization_and_existing_mode_gates_are_preserved(self):
        payload = {"text": "synthetic text"}
        self.assertEqual(self.client.post("/ai/parse-homeopathy", json=payload).status_code, 401)
        self.assertEqual(self.client.post(
            "/ai/parse-homeopathy", json={**payload, "api_key": "synthetic-secret"}
        ).status_code, 401)
        with patch("core.config.settings.USE_MOCK_DATA", False):
            unauthorized = create_access_token({"role": "admin", "hospital_id": "clinic-a", "permissions": []})
            self.assertEqual(self.client.post(
                "/ai/parse-homeopathy",
                json={**payload, "api_key": "synthetic-secret"},
                headers={"Authorization": f"Bearer {unauthorized}"},
            ).status_code, 403)
            self.assertEqual(self.client.post("/ai/parse-homeopathy", json=payload, headers=self.headers).status_code, 503)
            self.assertEqual(self.client.post(
                "/ai/parse-homeopathy",
                content='{"text":"synthetic text"}',
                headers={**self.headers, "Content-Type": "application/vnd.example+json; charset=utf-8"},
            ).status_code, 503)
        with patch("core.config.settings.USE_MOCK_DATA", True):
            response = self.client.post("/ai/parse-homeopathy", json=payload, headers=self.headers)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["provenance"], "synthetic_demo")
            self.assertNotIn("synthetic text", response.text)

    def test_invalid_request_bodies_do_not_echo_credentials(self):
        for body in (
            {"text": "synthetic text", "config": {"api_key": "synthetic-secret"}},
            [{"api_key": "synthetic-secret"}],
        ):
            response = self.client.post("/ai/parse-homeopathy", json=body, headers=self.headers)
            self.assertEqual(response.status_code, 400)
            self.assertNotIn("synthetic-secret", response.text)
        response = self.client.post(
            "/ai/parse-homeopathy", data={"text": "synthetic text", "api_key": "synthetic-secret"}, headers=self.headers
        )
        self.assertEqual(response.status_code, 415)
        self.assertNotIn("synthetic-secret", response.text)
        response = self.client.post(
            "/ai/parse-homeopathy",
            content='{"api_key":"synthetic-secret",',
            headers={**self.headers, "Content-Type": "application/json"},
        )
        self.assertEqual(response.status_code, 422)
        self.assertNotIn("synthetic-secret", response.text)

    def test_openapi_does_not_advertise_browser_ai_credentials(self):
        schema = self.client.get("/openapi.json").json()["components"]["schemas"]
        self.assertNotIn("api_key", schema["TextParseRequest"]["properties"])
        upload = next(value for name, value in schema.items() if name.startswith("Body_process_consultation"))
        self.assertNotIn("api_key", upload["properties"])


class TestClinicalAiGate(unittest.IsolatedAsyncioTestCase):
    async def test_legacy_provider_functions_fail_closed_before_network_in_all_modes(self):
        providers = (
            ("gemini", lambda: structure_with_gemini("synthetic transcript", "synthetic-secret")),
            ("groq", lambda: structure_with_groq("synthetic transcript", "synthetic-secret")),
            ("openai", lambda: structure_with_openai("synthetic transcript", "synthetic-secret")),
            ("anthropic", lambda: structure_with_anthropic("synthetic transcript", "synthetic-secret")),
            ("ollama", lambda: structure_with_ollama("synthetic transcript", "https://example.test")),
        )
        with patch("services.llm_scribe.httpx.AsyncClient", side_effect=AssertionError("Network client constructed")) as client:
            for mode in (False, True):
                with patch("services.llm_scribe.settings.USE_MOCK_DATA", mode):
                    for name, invoke in providers:
                        with self.subTest(mode=mode, provider=name):
                            with self.assertRaisesRegex(RuntimeError, "disabled") as error:
                                await invoke()
                            self.assertNotIn("synthetic-secret", str(error.exception))
            client.assert_not_called()

    async def test_demo_parser_never_sends_supplied_text_to_provider(self):
        private_text = "SYNTHETIC_PATIENT_742 has test symptoms"
        with patch("services.llm_scribe.settings.USE_MOCK_DATA", True), patch(
            "services.llm_scribe.structure_with_gemini", new_callable=AsyncMock
        ) as provider:
            result = await parse_clinical_text_to_case_analysis(
                private_text,
                provider="gemini",
            )

        provider.assert_not_awaited()
        self.assertNotIn(private_text, repr(result))

    async def test_live_clinical_model_calls_fail_closed(self):
        with patch("services.llm_scribe.settings.USE_MOCK_DATA", False), patch(
            "services.llm_scribe.structure_with_gemini", new_callable=AsyncMock
        ) as provider:
            with self.assertRaisesRegex(RuntimeError, "disabled"):
                await parse_clinical_text_to_case_analysis("SYNTHETIC_CLINICAL_TEXT")
            with self.assertRaisesRegex(RuntimeError, "disabled"):
                await execute_scribe_pipeline("SYNTHETIC_CLINICAL_TEXT")

        provider.assert_not_awaited()


if __name__ == "__main__":
    unittest.main()
