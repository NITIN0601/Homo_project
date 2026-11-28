"""Fetch public Google Maps reviews without retaining Places content."""

import logging
from urllib.parse import quote, urlsplit

import httpx
from core.config import settings
from pydantic import BaseModel, Field, ValidationError, field_validator
from shared.http_pool import get_client

logger = logging.getLogger(__name__)


def _https_url(value: str | None) -> str | None:
    if value is not None:
        parsed = urlsplit(value)
        if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
            raise ValueError("Expected an HTTPS URL.")
    return value


class LocalizedText(BaseModel):
    text: str
    languageCode: str | None = None


class AuthorAttribution(BaseModel):
    displayName: str
    uri: str | None = None
    photoUri: str | None = None

    _validate_urls = field_validator("uri", "photoUri")(_https_url)


class VisitDate(BaseModel):
    year: int = Field(ge=1, le=9999)
    month: int = Field(ge=1, le=12)


class GoogleReview(BaseModel):
    name: str
    rating: float = Field(ge=1, le=5)
    text: LocalizedText | None = None
    originalText: LocalizedText | None = None
    authorAttribution: AuthorAttribution
    relativePublishTimeDescription: str | None = None
    publishTime: str | None = None
    googleMapsUri: str
    visitDate: VisitDate | None = None

    _validate_url = field_validator("googleMapsUri")(_https_url)


class PlaceAttribution(BaseModel):
    provider: str
    providerUri: str | None = None

    _validate_url = field_validator("providerUri")(_https_url)


class GooglePlaceReviews(BaseModel):
    rating: float | None = Field(default=None, ge=1, le=5)
    userRatingCount: int | None = Field(default=None, ge=0)
    googleMapsUri: str | None = None
    reviews: list[GoogleReview] = Field(default_factory=list, max_length=5)
    attributions: list[PlaceAttribution] = Field(default_factory=list)

    _validate_url = field_validator("googleMapsUri")(_https_url)


class GoogleReviewsUnavailable(RuntimeError):
    """The Places service could not provide review data."""


async def fetch_google_places_reviews(place_id: str) -> GooglePlaceReviews:
    if not settings.GOOGLE_PLACES_API_KEY:
        raise GoogleReviewsUnavailable("Google reviews are not configured on this server.")

    client = await get_client()
    try:
        response = await client.get(
            f"https://places.googleapis.com/v1/places/{quote(place_id, safe='')}",
            headers={
                "X-Goog-Api-Key": settings.GOOGLE_PLACES_API_KEY,
                "X-Goog-FieldMask": "rating,userRatingCount,googleMapsUri,reviews,attributions",
            },
            timeout=8.0,
            follow_redirects=False,
        )
    except httpx.RequestError as exc:
        logger.warning("Google Places request failed: %s", type(exc).__name__)
        raise GoogleReviewsUnavailable("Google reviews are temporarily unavailable.") from exc

    if response.status_code != 200:
        logger.warning("Google Places returned HTTP %s.", response.status_code)
        raise GoogleReviewsUnavailable("Google reviews are temporarily unavailable.")
    try:
        return GooglePlaceReviews.model_validate(response.json())
    except (ValueError, ValidationError) as exc:
        logger.warning("Google Places returned an invalid reviews response.")
        raise GoogleReviewsUnavailable("Google reviews are temporarily unavailable.") from exc
