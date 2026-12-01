"""
Tests for Multi-Tenant Social Media & 3rd-Party Messaging Service.
Verifies per-hospital WhatsApp, Instagram, and social integration capabilities.
"""

import copy
import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from core.security import create_access_token  # noqa: E402
from fastapi import FastAPI, HTTPException  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from main import app  # noqa: E402
from routes.communications import router  # noqa: E402
from services.hospital_service import get_hospital, save_hospital  # noqa: E402
from services.social_media_service import (  # noqa: E402
    get_hospital_social_config,
    send_hospital_instagram_dm,
    send_hospital_whatsapp_message,
    update_hospital_social_config,
)


class TestSocialMediaService(unittest.IsolatedAsyncioTestCase):

    def setUp(self):
        self.client = TestClient(app)
        raw_agastya = get_hospital("agastya")
        self.orig_agastya = copy.deepcopy(raw_agastya) if raw_agastya else None

    def tearDown(self):
        if self.orig_agastya:
            save_hospital(self.orig_agastya)

    async def test_get_hospital_social_config(self):
        """Verifies that hospital social config loads correctly from tenant registry."""
        config = get_hospital_social_config("agastya")
        self.assertIn("whatsapp", config)
        self.assertIn("instagram", config)
        self.assertEqual(config["instagram"]["handle"], "@agastyahomoeo")
        self.assertTrue(config["whatsapp"]["enabled"])
        self.assertIn("919845012345", config["whatsapp"]["chatUrl"])

    async def test_hospital_whatsapp_dispatch_simulation(self):
        """Verifies that WhatsApp dispatch utilizes tenant-specific identity and custom greetings."""
        res = await send_hospital_whatsapp_message(
            hospital_id="agastya",
            to_phone="+91 98450 99999",
            message_text="Test appointment reminder",
            template_name="test_template",
        )
        self.assertTrue(res["success"])
        self.assertEqual(res["channel"], "whatsapp")
        self.assertEqual(res["status"], "mock_delivered")
        self.assertEqual(res["hospital_id"], "agastya")
        self.assertIn("Agastya", res["hospital_name"])

    async def test_hospital_instagram_dm_simulation(self):
        """Verifies that Instagram DM dispatch simulates successfully for the hospital."""
        res = await send_hospital_instagram_dm(
            hospital_id="agastya",
            recipient_id="ig_patient_001",
            message_text="Hello from Agastya Homeopathy Instagram!",
            user={"role": "admin", "hospital_id": "agastya"},
        )
        self.assertTrue(res["success"])
        self.assertEqual(res["channel"], "instagram")
        self.assertEqual(res["hospital_id"], "agastya")

    def test_update_hospital_social_config(self):
        """Verifies that hospital social media settings can be updated atomically."""
        updated = update_hospital_social_config(
            "agastya",
            {
                "instagram": {"handle": "@agastyahomoeo_official"},
                "youtube": {"enabled": True, "channelUrl": "https://youtube.com/@AgastyaHomeo"},
            },
        )
        self.assertEqual(updated["socialMedia"]["instagram"]["handle"], "@agastyahomoeo_official")
        self.assertTrue(updated["socialMedia"]["youtube"]["enabled"])

        # Restore original handle
        update_hospital_social_config("agastya", {"instagram": {"handle": "@agastyahomoeo"}})

    def test_social_profiles_api_endpoint(self):
        """Verifies the public social profiles API endpoint for patient UI."""
        resp = self.client.get("/api/v1/social/agastya/profiles")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["status"], "success")
        self.assertIn("socialMedia", data)
        self.assertIn("whatsapp", data["socialMedia"])


class TestInstagramTenantAuthorization(unittest.IsolatedAsyncioTestCase):
    async def test_service_rejects_unauthorized_tenants_before_loading_credentials(self):
        users = [
            {"role": "admin", "hospital_id": "other"},
            {"role": "admin", "hospital_id": ""},
            {"role": "patient", "hospital_id": "clinic"},
        ]
        with patch("services.social_media_service.get_hospital") as lookup:
            for user in users:
                with self.subTest(user=user):
                    with self.assertRaises(HTTPException) as error:
                        await send_hospital_instagram_dm("clinic", "recipient", "hello", user=user)
                    self.assertEqual(error.exception.status_code, 403)
            lookup.assert_not_called()

    async def test_service_rejects_tenant_alias_resolving_to_another_hospital(self):
        with patch("services.social_media_service.get_hospital", return_value={"id": "other"}), \
             patch("httpx.AsyncClient") as http:
            with self.assertRaises(HTTPException) as error:
                await send_hospital_instagram_dm(
                    "clinic", "recipient", "hello", user={"role": "admin", "hospital_id": "clinic"},
                )
            self.assertEqual(error.exception.status_code, 403)
            http.assert_not_called()

    async def test_service_preserves_simulated_delivery_for_assigned_admin(self):
        hospital = {"id": "clinic", "name": "Clinic", "socialMedia": {"instagram": {}}}
        with patch("services.social_media_service.get_hospital", return_value=hospital):
            result = await send_hospital_instagram_dm(
                "clinic", "recipient", "hello", user={"role": "admin", "hospital_id": "clinic"},
            )
        self.assertEqual(result["status"], "mock_delivered")
        self.assertEqual(result["hospital_id"], "clinic")

    def test_api_authorizes_tenant_before_dispatch(self):
        api = FastAPI()
        api.include_router(router, prefix="/api/v1")
        hospital = {
            "id": "clinic", "name": "Clinic",
            "socialMedia": {"instagram": {"accountId": "account", "accessToken": "token"}},
        }
        response = MagicMock(status_code=200)
        http = AsyncMock()
        http.post.return_value = response
        client_context = MagicMock()
        client_context.__aenter__ = AsyncMock(return_value=http)
        client_context.__aexit__ = AsyncMock(return_value=False)
        payload = {"recipient_id": "recipient", "message": "hello"}
        cases = [
            (None, 401),
            ({"role": "patient", "hospital_id": "clinic"}, 403),
            ({"role": "admin", "hospital_id": "other"}, 403),
            ({"role": "admin"}, 403),
            ({"role": "admin", "hospital_id": ""}, 403),
            ({"role": "admin", "hospital_id": "CLINIC"}, 200),
            ({"role": "super_admin"}, 200),
        ]
        with TestClient(api) as client, \
             patch("services.social_media_service.get_hospital", return_value=hospital) as lookup, \
             patch("httpx.AsyncClient", return_value=client_context):
            for user, status in cases:
                with self.subTest(user=user):
                    headers = {"Authorization": f"Bearer {create_access_token(user)}"} if user else {}
                    before_lookup, before_dispatch = lookup.call_count, http.post.call_count
                    result = client.post("/api/v1/social/clinic/instagram/send", json=payload, headers=headers)
                    self.assertEqual(result.status_code, status, result.text)
                    if status == 403:
                        self.assertEqual(lookup.call_count, before_lookup)
                    self.assertEqual(http.post.call_count - before_dispatch, int(status == 200))
                    if status == 200:
                        self.assertEqual(result.json()["delivery"]["hospital_id"], "clinic")
                        http.post.assert_awaited_with(
                            "https://graph.facebook.com/v18.0/account/messages",
                            json={"recipient": {"id": "recipient"}, "message": {"text": "hello"}},
                            headers={"Authorization": "Bearer token", "Content-Type": "application/json"},
                        )


if __name__ == "__main__":
    unittest.main()
