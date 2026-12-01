import unittest
from unittest.mock import AsyncMock, patch

import httpx
from core.config import settings
from core.security import create_access_token
from fastapi import FastAPI
from fastapi.testclient import TestClient
from routes import dispensary


class TestPartnerInventory(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(dispensary.router)
        self.client = TestClient(app)
        self.mode = patch.object(settings, "USE_MOCK_DATA", False)
        self.mode.start()
        self.addCleanup(self.mode.stop)

    def headers(self, hospital_id="clinic-a", permissions=None):
        token = create_access_token({
            "id": "staff-a", "role": "admin", "hospital_id": hospital_id,
            "permissions": permissions if permissions is not None else ["inventory.read"],
        })
        return {"Authorization": f"Bearer {token}"}

    def test_scoped_read_queries_only_the_assigned_partner(self):
        client = AsyncMock()
        client.get.return_value = httpx.Response(200, request=httpx.Request("GET", "http://test/partner_inventory"), json=[{
            "hospital_id": "clinic-a", "id": "item-a", "name": "Synthetic item",
            "potency": "30C", "formulation": "Globules", "price_inr": 0,
            "category": "acute", "stock_qty": 0, "reorder_qty": 0,
            "supplier": "Synthetic supplier", "batch_number": "batch-a",
            "is_active": True,
        }])
        with patch("services.supabase_service.get_client", new=AsyncMock(return_value=client)):
            response = self.client.get("/hospitals/clinic-a/inventory", headers=self.headers())
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()[0]["id"], "item-a")
        self.assertEqual(response.json()[0]["stockQty"], 0)
        self.assertEqual(client.get.await_args.kwargs["params"]["hospital_id"], "eq.clinic-a")

    def test_denies_unauthenticated_unassigned_and_wrong_partner(self):
        with patch("services.supabase_service.get_client", new=AsyncMock()) as client:
            path = "/hospitals/clinic-b/inventory"
            self.assertEqual(self.client.get(path).status_code, 401)
            self.assertEqual(self.client.get(path, headers=self.headers()).status_code, 403)
            self.assertEqual(self.client.get(
                "/hospitals/clinic-a/inventory", headers=self.headers(permissions=[]),
            ).status_code, 403)
            client.assert_not_awaited()

    def test_staff_inventory_permission_and_partner_scope(self):
        user = {
            "id": "staff-a", "role": "staff", "hospital_id": "clinic-a",
            "permissions": ["inventory.read"],
        }
        token = create_access_token(user)
        headers = {"Authorization": f"Bearer {token}"}
        with patch("services.team_service.is_session_token_revoked", new=AsyncMock(return_value=False)), \
             patch("services.team_service.resolve_session_identity", new=AsyncMock(return_value=user)), \
             patch.object(dispensary, "fetch_partner_inventory", new=AsyncMock(return_value=[])) as fetch:
            self.assertEqual(self.client.get("/hospitals/clinic-a/inventory", headers=headers).status_code, 200)
            self.assertEqual(self.client.get("/hospitals/clinic-b/inventory", headers=headers).status_code, 403)
            user["permissions"] = []
            self.assertEqual(self.client.get("/hospitals/clinic-a/inventory", headers=headers).status_code, 403)
            self.assertEqual(fetch.await_count, 1)

    def test_database_failure_is_not_an_empty_inventory(self):
        client = AsyncMock()
        client.get.return_value = httpx.Response(503, request=httpx.Request("GET", "http://test/partner_inventory"))
        with patch("services.supabase_service.get_client", new=AsyncMock(return_value=client)):
            response = self.client.get("/hospitals/clinic-a/inventory", headers=self.headers())
        self.assertEqual(response.status_code, 503)

    def test_database_rows_from_a_different_partner_are_rejected(self):
        client = AsyncMock()
        client.get.return_value = httpx.Response(
            200, request=httpx.Request("GET", "http://test/partner_inventory"),
            json=[{"hospital_id": "clinic-b", "id": "item-b"}],
        )
        with patch("services.supabase_service.get_client", new=AsyncMock(return_value=client)):
            response = self.client.get("/hospitals/clinic-a/inventory", headers=self.headers())
        self.assertEqual(response.status_code, 503)
        self.assertNotIn("item-b", response.text)

    def test_malformed_partner_row_does_not_receive_demo_defaults(self):
        client = AsyncMock()
        client.get.return_value = httpx.Response(
            200, request=httpx.Request("GET", "http://test/partner_inventory"),
            json=[{"hospital_id": "clinic-a", "id": "item-a", "name": "Incomplete"}],
        )
        with patch("services.supabase_service.get_client", new=AsyncMock(return_value=client)):
            response = self.client.get("/hospitals/clinic-a/inventory", headers=self.headers())
        self.assertEqual(response.status_code, 503)

    def test_empty_partner_inventory_is_a_successful_empty_list(self):
        client = AsyncMock()
        client.get.side_effect = [
            httpx.Response(200, request=httpx.Request("GET", "http://test/partner_inventory"), json=[]),
            httpx.Response(200, request=httpx.Request("GET", "http://test/hospitals"), json=[{"id": "clinic-a"}]),
        ]
        with patch("services.supabase_service.get_client", new=AsyncMock(return_value=client)):
            response = self.client.get("/hospitals/clinic-a/inventory", headers=self.headers())
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), [])
        self.assertEqual(client.get.await_args.kwargs["params"]["id"], "eq.clinic-a")

    def test_partner_missing_from_database_is_not_reported_as_empty_inventory(self):
        client = AsyncMock()
        client.get.return_value = httpx.Response(
            200, request=httpx.Request("GET", "http://test/hospitals"), json=[],
        )
        with patch("services.supabase_service.get_client", new=AsyncMock(return_value=client)):
            response = self.client.get("/hospitals/clinic-a/inventory", headers=self.headers())
        self.assertEqual(response.status_code, 503)
        self.assertIn("not provisioned or accessible", response.json()["detail"])
        self.assertEqual(client.get.await_count, 2)

    def test_partner_lookup_fails_closed_for_invalid_or_unavailable_database(self):
        for partner_response in (
            httpx.Response(200, request=httpx.Request("GET", "http://test/hospitals"), json=[{"id": "clinic-b"}]),
            httpx.Response(503, request=httpx.Request("GET", "http://test/hospitals")),
        ):
            with self.subTest(status=partner_response.status_code):
                client = AsyncMock()
                client.get.side_effect = [
                    httpx.Response(200, request=httpx.Request("GET", "http://test/partner_inventory"), json=[]),
                    partner_response,
                ]
                with patch("services.supabase_service.get_client", new=AsyncMock(return_value=client)):
                    response = self.client.get("/hospitals/clinic-a/inventory", headers=self.headers())
                self.assertEqual(response.status_code, 503)
                self.assertEqual(response.json()["detail"], "Partner inventory is unavailable.")

    def test_connection_failure_is_unavailable(self):
        client = AsyncMock()
        client.get.side_effect = httpx.ConnectError("unavailable")
        with patch("services.supabase_service.get_client", new=AsyncMock(return_value=client)):
            response = self.client.get("/hospitals/clinic-a/inventory", headers=self.headers())
        self.assertEqual(response.status_code, 503)

    def test_legacy_inventory_does_not_expose_unscoped_real_records(self):
        with patch.object(dispensary, "fetch_inventory_from_supabase", new=AsyncMock(return_value=[])) as fetch, \
             patch.object(dispensary, "get_all_inventory", return_value=[]):
            response = self.client.get("/inventory")
        self.assertEqual(response.status_code, 503)
        fetch.assert_not_awaited()

    def test_legacy_writes_are_disabled_in_real_mode(self):
        with patch.object(dispensary, "fetch_inventory_from_supabase", new=AsyncMock()) as fetch:
            headers = self.headers(permissions=["inventory.manage"])
            update = self.client.put("/inventory/item-a", headers=headers, json={"name": "new"})
            restock = self.client.post("/inventory/item-a/restock", headers=headers, json={"qty": 1})
        self.assertEqual(update.status_code, 503)
        self.assertEqual(restock.status_code, 503)
        fetch.assert_not_awaited()


if __name__ == "__main__":
    unittest.main()
