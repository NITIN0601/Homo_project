import copy
import unittest
from unittest.mock import patch

from core.security import create_access_token, require_admin_role, require_super_admin_role
from fastapi import FastAPI
from fastapi.testclient import TestClient
from routes.clinical_records import router as clinical_router
from routes.hospital import router as hospital_router


class TestAIGovernance(unittest.TestCase):
    def setUp(self):
        self.hospitals = [{
            "id": "clinic-a",
            "name": "Clinic A",
            "isActive": True,
            "features": {},
            "featureLimits": {},
            "adminCustomization": {"enabled": True, "sections": [], "features": ["enableAIGovernance"]},
            "llmConfig": {
                "provider": "gemini", "modelId": "synthetic-model",
                "apiKey": "legacy-secret", "endpointUrl": "https://example.test/?key=legacy-secret",
            },
        }, {
            "id": "clinic-b", "name": "Clinic B",
            "features": {"enableAIGovernance": True},
            "featureLimits": {"enableAIGovernance": True},
        }]
        self.user = {"role": "admin", "hospital_id": "clinic-a", "sub": "admin-a"}
        app = FastAPI()
        app.include_router(hospital_router)
        app.include_router(clinical_router)
        app.dependency_overrides[require_admin_role] = lambda: self.user
        app.dependency_overrides[require_super_admin_role] = lambda: {"role": "super_admin"}
        self.client = TestClient(app)
        self.patches = [
            patch("routes.hospital.get_all_hospitals", side_effect=lambda: copy.deepcopy(self.hospitals)),
            patch("services.ai_governance.get_all_hospitals", side_effect=lambda: copy.deepcopy(self.hospitals)),
            patch("routes.hospital.save_hospital", side_effect=self.save_hospital),
        ]
        for item in self.patches:
            item.start()
            self.addCleanup(item.stop)

    def save_hospital(self, hospital):
        index = next(i for i, current in enumerate(self.hospitals) if current["id"] == hospital["id"])
        self.hospitals[index] = {**self.hospitals[index], **copy.deepcopy(hospital)}
        return hospital

    def enable(self):
        response = self.client.put(
            "/super-admin/hospitals/clinic-a/features",
            json={"features": {"enableAIGovernance": True}},
        )
        self.assertEqual(response.status_code, 200, response.text)

    def test_only_super_admin_can_enable_and_revoke_for_partner(self):
        path = "/hospitals/clinic-a/ai-governance"
        self.assertFalse(self.client.get(path).json()["enabled"])
        self.assertEqual(self.client.put(path, json={"llmConfig": {"provider": "groq"}}).status_code, 403)
        self.assertEqual(self.client.patch(
            "/hospitals/clinic-a/features", json={"enableAIGovernance": True},
        ).status_code, 403)
        self.enable()
        response = self.client.get(path)
        self.assertTrue(response.json()["enabled"])
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertNotIn("legacy-secret", response.text)
        with patch("routes.hospital.settings.USE_MOCK_DATA", False):
            self.assertFalse(self.client.get(path).json()["configurationEditable"])
            self.assertEqual(self.client.put(path, json={"llmConfig": {"provider": "groq"}}).status_code, 503)
        self.assertFalse(response.json()["usageAvailable"])
        self.assertFalse(response.json()["liveProvidersAvailable"])
        self.assertEqual(self.client.put(
            "/super-admin/hospitals/clinic-a/features",
            json={"features": {"enableAIGovernance": False}},
        ).status_code, 200)
        self.assertFalse(self.client.get(path).json()["enabled"])

    def test_dashboard_requires_authenticated_admin(self):
        app = FastAPI()
        app.include_router(hospital_router)
        client = TestClient(app)
        path = "/hospitals/clinic-a/ai-governance"
        self.assertEqual(client.get(path).status_code, 401)
        patient = create_access_token({"role": "patient", "hospital_id": "clinic-a"})
        self.assertEqual(client.get(path, headers={"Authorization": f"Bearer {patient}"}).status_code, 403)

    def test_partner_scope_and_safe_metadata_updates(self):
        self.enable()
        path = "/hospitals/clinic-a/ai-governance"
        self.assertEqual(self.client.get(
            "/hospitals/clinic-b/ai-governance", headers={"X-Hospital-ID": "clinic-b"},
        ).status_code, 403)
        self.assertEqual(self.client.put(
            "/hospitals/clinic-b/ai-governance", json={"llmConfig": {"provider": "openai"}},
        ).status_code, 403)
        for body in (
            {"llmConfig": {"apiKey": "synthetic-secret"}},
            {"llmConfig": {"endpointUrl": "https://example.test/?key=synthetic-secret"}},
            {"llmConfig": {"modelId": {"secret": "synthetic-secret"}}},
            [{"apiKey": "synthetic-secret"}],
        ):
            response = self.client.put(path, json=body)
            self.assertEqual(response.status_code, 400, response.text)
            self.assertNotIn("synthetic-secret", response.text)
        response = self.client.put(path, json={"llmConfig": {"provider": "groq", "modelId": "example-model"}})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["llmConfig"], {"provider": "groq", "modelId": "example-model"})
        self.assertEqual(self.hospitals[0]["llmConfig"]["apiKey"], "legacy-secret")
        self.assertNotIn("legacy-secret", response.text)

    def test_clinical_ai_checks_live_partner_entitlement(self):
        token = create_access_token({
            "role": "admin", "hospital_id": "clinic-a", "permissions": ["clinical.records.manage"],
        })
        headers = {"Authorization": f"Bearer {token}"}
        cases = (
            ("/ai/parse-homeopathy", {"text": "synthetic"}),
            ("/ai/jev-classify", {"state": "synthetic"}),
            ("/ai/jev-repertorize", {"state": "synthetic"}),
        )
        with patch("core.config.settings.USE_MOCK_DATA", True):
            for path, body in cases:
                self.assertEqual(self.client.post(path, json=body, headers=headers).status_code, 403)
            self.enable()
            for path, body in cases:
                self.assertEqual(self.client.post(path, json=body, headers=headers).status_code, 200)
            self.hospitals[0]["featureLimits"]["enableAIGovernance"] = False
            for path, body in cases:
                self.assertEqual(self.client.post(path, json=body, headers=headers).status_code, 403)
            self.hospitals[0]["featureLimits"]["enableAIGovernance"] = True
            self.hospitals[0]["features"]["enableAIGovernance"] = False
            self.assertEqual(self.client.post(cases[0][0], json=cases[0][1], headers=headers).status_code, 403)
            self.hospitals[0]["features"]["enableAIGovernance"] = True
            self.hospitals[0]["isActive"] = False
            self.assertFalse(self.client.get("/hospitals/clinic-a/ai-governance").json()["enabled"])
            self.assertEqual(self.client.post(cases[0][0], json=cases[0][1], headers=headers).status_code, 403)


if __name__ == "__main__":
    unittest.main()
