import copy
import unittest
from unittest.mock import patch

from core.security import require_admin_role, require_super_admin_role
from fastapi import FastAPI
from fastapi.testclient import TestClient
from routes.hospital import router
from services.hospital_service import create_hospital, update_hospital_customization
from services.onboarding_service import onboard


class TestTenantLLMCredentialBoundary(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(router)
        admin = {"role": "super_admin", "email": "synthetic@example.test"}
        app.dependency_overrides[require_admin_role] = lambda: admin
        app.dependency_overrides[require_super_admin_role] = lambda: admin
        self.client = TestClient(app)
        self.hospital = {"id": "clinic-a", "name": "Clinic A", "llmConfig": {"apiKey": "legacy-secret"}}

    def test_create_and_onboarding_reject_credentials_without_writing_or_echoing_them(self):
        base = {"id": "new-clinic", "name": "New Clinic"}
        requests = [
            ("/hospitals", {**base, "llm_config": {"api_key": "synthetic-secret"}}),
            ("/hospitals", {**base, "llm_config": {"apiKey": "synthetic-secret"}}),
            ("/hospitals", {**base, "llmConfig": {"apiKey": "synthetic-secret"}}),
            ("/hospitals", {**base, "llmConfig": {"apiKey": ""}}),
            ("/hospitals", {**base, "llmConfig": {"secretKey": "synthetic-secret"}}),
            ("/super-admin/onboard-hospital", {
                **base, "doctor_name": "Doctor", "doctor_email": "doctor@example.test",
                "llm_config": {"api_key": "synthetic-secret"},
            }),
            ("/onboard?target=hospital", {**base, "llm_api_key": "synthetic-secret"}),
            ("/onboard?target=hospital", {**base, "llmConfig": {"apiKey": "synthetic-secret"}}),
            ("/onboard?target=hospital", {**base, "llm_config": {"api_key": "synthetic-secret"}}),
        ]
        with patch("services.hospital_service.get_all_hospitals", return_value=[]), \
             patch("services.hospital_service.save_hospital", side_effect=lambda hospital: hospital) as save, \
             patch("services.onboarding_service.save_hospital"), \
             patch("services.onboarding_service._onboard_doctor", return_value={}), \
             patch("services.onboarding_service.record_audit_entry"), \
             patch("routes.hospital.list_doctors", return_value=[]):
            for path, body in requests:
                with self.subTest(path=path, body=body):
                    response = self.client.post(path, json=body)
                    self.assertEqual(response.status_code, 400, response.text)
                    self.assertNotIn("synthetic-secret", response.text)
            save.assert_not_called()

    def test_typed_routes_authenticate_and_reject_keys_before_body_validation(self):
        app = FastAPI()
        app.include_router(router)
        client = TestClient(app)
        for path in ("/hospitals", "/super-admin/onboard-hospital"):
            with self.subTest(path=path):
                body = {"llmConfig": {"apiKey": "synthetic-secret"}}
                self.assertIn(client.post(path, json=body).status_code, (401, 403))
                response = self.client.post(path, json=body)
                self.assertEqual(response.status_code, 400)
                self.assertNotIn("synthetic-secret", response.text)

    def test_super_admin_update_and_customization_reject_new_keys(self):
        with patch("routes.hospital.get_all_hospitals", return_value=[copy.deepcopy(self.hospital)]), \
             patch("services.hospital_service.get_hospital", side_effect=lambda _: copy.deepcopy(self.hospital)), \
             patch("routes.hospital.save_hospital") as route_save, \
             patch("services.hospital_service.save_hospital") as service_save:
            for path, payload in (
                ("/super-admin/hospitals/clinic-a", {"llmConfig": {"apiKey": "synthetic-secret"}}),
                ("/super-admin/hospitals/clinic-a", {"llmConfig": {"apiKey": ""}}),
                ("/super-admin/hospitals/clinic-a", {"llmConfig": {"api_key": None}}),
                ("/super-admin/hospitals/clinic-a", {"llm_api_key": "synthetic-secret"}),
                ("/hospitals/clinic-a/customization", {"llmConfig": {"apiKey": "synthetic-secret"}}),
            ):
                with self.subTest(path=path, payload=payload):
                    response = self.client.put(path, json=payload)
                    self.assertEqual(response.status_code, 400, response.text)
                    self.assertNotIn("synthetic-secret", response.text)
            route_save.assert_not_called()
            service_save.assert_not_called()

    def test_direct_service_writes_fail_before_saving(self):
        with patch("services.hospital_service.get_all_hospitals", return_value=[]), \
             patch("services.hospital_service.get_hospital", return_value=copy.deepcopy(self.hospital)), \
             patch("services.hospital_service.save_hospital") as save:
            with self.assertRaisesRegex(ValueError, "credentials"):
                create_hospital({"id": "new", "name": "New", "llmConfig": {"apiKey": "synthetic-secret"}})
            with self.assertRaisesRegex(ValueError, "credentials"):
                update_hospital_customization("clinic-a", {"llmConfig": {"apiKey": "synthetic-secret"}})
            save.assert_not_called()

    def test_non_secret_settings_can_be_created_and_legacy_keys_are_not_removed(self):
        with patch("services.hospital_service.get_all_hospitals", return_value=[]), \
             patch("services.hospital_service.save_hospital", side_effect=lambda hospital: hospital):
            created = create_hospital({
                "id": "new", "name": "New",
                "llmConfig": {"provider": "openai", "modelId": "example-model", "endpointUrl": "https://example.test"},
            })
        self.assertEqual(created["llmConfig"]["provider"], "openai")
        self.assertEqual(created["llmConfig"]["modelId"], "example-model")
        self.assertEqual(created["llmConfig"]["endpointUrl"], "https://example.test")
        self.assertNotIn("apiKey", created["llmConfig"])

        with patch("services.hospital_service.get_hospital", return_value=copy.deepcopy(self.hospital)), \
             patch("services.hospital_service.save_hospital", side_effect=lambda hospital: hospital):
            updated = update_hospital_customization("clinic-a", {"llmConfig": {"provider": "groq"}})
        self.assertEqual(updated["llmConfig"]["provider"], "groq")
        self.assertEqual(updated["llmConfig"]["apiKey"], "legacy-secret")

    def test_api_updates_non_secret_settings_without_returning_existing_keys(self):
        with patch("routes.hospital.get_all_hospitals", return_value=[copy.deepcopy(self.hospital)]), \
             patch("routes.hospital.save_hospital") as save, \
             patch("routes.hospital.list_doctors", return_value=[]):
            response = self.client.put(
                "/super-admin/hospitals/clinic-a",
                json={"llmConfig": {"provider": "ollama", "modelId": "synthetic-model"}},
            )
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("legacy-secret", response.text)
        saved = save.call_args.args[0]
        self.assertEqual(saved["llmConfig"]["provider"], "ollama")
        self.assertEqual(saved["llmConfig"]["modelId"], "synthetic-model")
        self.assertEqual(saved["llmConfig"]["apiKey"], "legacy-secret")

    def test_onboarding_preserves_non_secret_provider_and_model(self):
        with patch("services.hospital_service.get_all_hospitals", return_value=[]), \
             patch("services.hospital_service.save_hospital", side_effect=lambda hospital: hospital), \
             patch("services.onboarding_service._onboard_doctor", return_value={}), \
             patch("services.onboarding_service.record_audit_entry"):
            response = self.client.post("/super-admin/onboard-hospital", json={
                "id": "new-clinic",
                "name": "New Clinic",
                "doctor_name": "Doctor",
                "doctor_email": "doctor@example.test",
                "llmConfig": {"provider": "anthropic", "modelId": "synthetic-model", "endpointUrl": "https://example.test"},
            })
        self.assertEqual(response.status_code, 200)
        config = response.json()["hospital"]["llmConfig"]
        self.assertEqual(config["provider"], "anthropic")
        self.assertEqual(config["modelId"], "synthetic-model")
        self.assertEqual(config["endpointUrl"], "https://example.test")
        self.assertNotIn("apiKey", config)

    def test_create_and_untyped_onboarding_save_the_same_configuration(self):
        config = {"provider": "groq", "modelId": "synthetic-model", "endpointUrl": "https://example.test"}
        with patch("services.hospital_service.get_all_hospitals", return_value=[]), \
             patch("services.hospital_service.save_hospital", side_effect=lambda hospital: hospital) as save, \
             patch("services.onboarding_service._onboard_doctor", return_value={}), \
             patch("services.onboarding_service.record_audit_entry"), \
             patch("routes.hospital.list_doctors", return_value=[]):
            for path in ("/hospitals", "/onboard?target=hospital"):
                with self.subTest(path=path):
                    response = self.client.post(path, json={"id": "new-clinic", "name": "New", "llmConfig": config})
                    self.assertEqual(response.status_code, 200, response.text)
                    self.assertEqual(save.call_args.args[0]["llmConfig"], config)

    def test_default_and_partial_config_use_shared_defaults(self):
        with patch("services.hospital_service.get_all_hospitals", return_value=[]), \
             patch("services.hospital_service.save_hospital", side_effect=lambda hospital: hospital):
            default = create_hospital({"id": "new", "name": "New"})
            partial = create_hospital({"id": "new", "name": "New", "llmConfig": {"provider": "openai"}})
        self.assertEqual(default["llmConfig"], {
            "provider": "gemini", "modelId": "gemini-1.5-flash", "endpointUrl": "",
        })
        self.assertEqual(partial["llmConfig"], {
            "provider": "openai", "modelId": "gemini-1.5-flash", "endpointUrl": "",
        })

    def test_create_and_update_reject_legacy_names_and_invalid_config(self):
        create = {"id": "new-clinic", "name": "New Clinic"}
        invalid = (
            {"llm_config": {"provider": "openai"}},
            {"llm_provider": "openai"},
            {"llm_model_id": "example-model"},
            {"llm_endpoint_url": "https://example.test"},
            {"llmConfig": {"model_id": "example-model"}},
            {"llmConfig": {"endpoint_url": "https://example.test"}},
            {"llmConfig": {"provider": ""}},
            {"llmConfig": {"modelId": None}},
            {"llmConfig": {"endpointUrl": {"secret": "synthetic-secret"}}},
            {"llmConfig": None},
        )
        with patch("services.hospital_service.get_all_hospitals", return_value=[]), \
             patch("services.hospital_service.save_hospital") as create_save, \
             patch("routes.hospital.get_all_hospitals", return_value=[copy.deepcopy(self.hospital)]), \
             patch("routes.hospital.save_hospital") as update_save:
            for payload in invalid:
                for method, path, body in (
                    (self.client.post, "/hospitals", {**create, **payload}),
                    (self.client.post, "/super-admin/onboard-hospital", {
                        **create, "doctor_name": "Doctor", "doctor_email": "doctor@example.test", **payload,
                    }),
                    (self.client.post, "/onboard?target=hospital", {**create, **payload}),
                    (self.client.put, "/super-admin/hospitals/clinic-a", payload),
                    (self.client.put, "/hospitals/clinic-a/customization", payload),
                ):
                    with self.subTest(path=path, payload=payload):
                        response = method(path, json=body)
                        self.assertEqual(response.status_code, 400, response.text)
                        self.assertNotIn("synthetic-secret", response.text)
            create_save.assert_not_called()
            update_save.assert_not_called()

    def test_openapi_exposes_only_canonical_config_fields(self):
        schemas = self.client.get("/openapi.json").json()["components"]["schemas"]
        for name in ("HospitalCreateRequest", "HospitalOnboardRequest"):
            properties = schemas[name]["properties"]
            self.assertIn("llmConfig", properties)
            self.assertNotIn("llm_config", properties)
        self.assertEqual(set(schemas["HospitalLLMSchema"]["properties"]), {"provider", "modelId", "endpointUrl"})


class TestDirectOnboarding(unittest.IsolatedAsyncioTestCase):
    async def test_untyped_onboarding_rejects_credentials_before_provisioning(self):
        with patch("services.onboarding_service._onboard_hospital") as create:
            with self.assertRaisesRegex(ValueError, "credentials"):
                await onboard("hospital", {"llmConfig": {"api_key": "synthetic-secret"}})
            create.assert_not_called()


if __name__ == "__main__":
    unittest.main()
