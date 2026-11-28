import unittest
from unittest.mock import AsyncMock, patch

import httpx
from fastapi.testclient import TestClient
from main import app
from services.google_places_reviews import GoogleReviewsUnavailable, fetch_google_places_reviews

PLACE_RESPONSE = {
    "rating": 4.5,
    "userRatingCount": 12,
    "googleMapsUri": "https://maps.google.com/place",
    "reviews": [
        {
            "name": "places/clinic-a/reviews/one",
            "rating": 5,
            "text": {"text": "Good care", "languageCode": "en"},
            "authorAttribution": {
                "displayName": "Reviewer",
                "uri": "https://maps.google.com/profile",
                "photoUri": "https://example.com/avatar.png",
            },
            "googleMapsUri": "https://maps.google.com/review",
            "visitDate": {"year": 2026, "month": 11},
        }
    ],
}


class TestGoogleReviewsService(unittest.IsolatedAsyncioTestCase):
    async def test_missing_key_fails_before_contacting_google(self):
        with patch("services.google_places_reviews.settings.GOOGLE_PLACES_API_KEY", ""), patch(
            "services.google_places_reviews.get_client", new_callable=AsyncMock
        ) as get_client:
            with self.assertRaises(GoogleReviewsUnavailable):
                await fetch_google_places_reviews("clinic-a")
        get_client.assert_not_awaited()

    async def test_fetches_only_selected_fields_with_server_key_and_encodes_place_id(self):
        response = httpx.Response(200, json=PLACE_RESPONSE)
        client = AsyncMock()
        client.get.return_value = response
        with patch("services.google_places_reviews.settings.GOOGLE_PLACES_API_KEY", "server-key"), patch(
            "services.google_places_reviews.get_client", new_callable=AsyncMock, return_value=client
        ):
            result = await fetch_google_places_reviews("clinic/a")

        self.assertEqual(result.userRatingCount, 12)
        self.assertEqual(result.reviews[0].visitDate.month, 11)
        self.assertEqual(client.get.await_args.args[0], "https://places.googleapis.com/v1/places/clinic%2Fa")
        self.assertEqual(client.get.await_args.kwargs["headers"]["X-Goog-Api-Key"], "server-key")
        self.assertFalse(client.get.await_args.kwargs["follow_redirects"])

    async def test_unavailable_or_invalid_upstream_data_is_not_treated_as_empty_reviews(self):
        client = AsyncMock()
        client.get.return_value = httpx.Response(200, json={"reviews": [{"rating": 5}]})
        with patch("services.google_places_reviews.settings.GOOGLE_PLACES_API_KEY", "server-key"), patch(
            "services.google_places_reviews.get_client", new_callable=AsyncMock, return_value=client
        ):
            with self.assertRaises(GoogleReviewsUnavailable):
                await fetch_google_places_reviews("clinic-a")
            client.get.return_value = httpx.Response(403)
            with self.assertRaises(GoogleReviewsUnavailable):
                await fetch_google_places_reviews("clinic-a")
            invalid_review = {**PLACE_RESPONSE["reviews"][0], "googleMapsUri": "javascript:alert(1)"}
            client.get.return_value = httpx.Response(200, json={**PLACE_RESPONSE, "reviews": [invalid_review]})
            with self.assertRaises(GoogleReviewsUnavailable):
                await fetch_google_places_reviews("clinic-a")


class TestGoogleReviewsRoute(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_guest_request_uses_only_the_requested_tenants_configured_place(self):
        from services.google_places_reviews import GooglePlaceReviews

        hospitals = {
            "clinic-a": {"features": {"enableGoogleReviews": True}, "contact": {"googlePlaceId": "place-a"}},
            "clinic-b": {"features": {"enableGoogleReviews": True}, "contact": {"googlePlaceId": "place-b"}},
        }
        with patch("routes.google_reviews.get_hospital", side_effect=hospitals.get), patch(
            "routes.google_reviews.fetch_google_places_reviews",
            new_callable=AsyncMock,
            return_value=GooglePlaceReviews.model_validate(PLACE_RESPONSE),
        ) as fetch:
            response = self.client.get("/api/v1/hospitals/clinic-b/google-reviews?place_id=place-a")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertEqual(response.json()["reviews"][0]["googleMapsUri"], "https://maps.google.com/review")
        fetch.assert_awaited_once_with("place-b")

    def test_unconfigured_and_disabled_tenants_do_not_call_google(self):
        with patch(
            "routes.google_reviews.get_hospital",
            side_effect=[
                {"features": {"enableGoogleReviews": True}, "contact": {}},
                {"features": {"enableGoogleReviews": False}, "contact": {"googlePlaceId": "place-a"}},
            ],
        ), patch("routes.google_reviews.fetch_google_places_reviews", new_callable=AsyncMock) as fetch:
            missing = self.client.get("/api/v1/hospitals/clinic-a/google-reviews")
            disabled = self.client.get("/api/v1/hospitals/clinic-b/google-reviews")
        self.assertEqual(missing.status_code, 404)
        self.assertEqual(disabled.status_code, 404)
        fetch.assert_not_awaited()

    def test_provider_errors_are_visible_and_not_cached(self):
        with patch(
            "routes.google_reviews.get_hospital",
            return_value={"features": {"enableGoogleReviews": True}, "contact": {"googlePlaceId": "place-a"}},
        ), patch(
            "routes.google_reviews.fetch_google_places_reviews",
            new_callable=AsyncMock,
            side_effect=GoogleReviewsUnavailable("Google reviews are temporarily unavailable."),
        ):
            response = self.client.get("/api/v1/hospitals/clinic-a/google-reviews")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertIn("unavailable", response.json()["detail"])
