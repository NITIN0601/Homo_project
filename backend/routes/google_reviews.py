"""Public, tenant-specific Google Places reviews."""

from core.dependencies import limiter
from fastapi import APIRouter, HTTPException, Request, Response
from services.google_places_reviews import GooglePlaceReviews, GoogleReviewsUnavailable, fetch_google_places_reviews
from services.hospital_service import get_hospital

router = APIRouter(tags=["Google Reviews"])


@router.get("/hospitals/{hospital_id}/google-reviews", response_model=GooglePlaceReviews)
@limiter.limit("15/minute")
async def get_google_reviews(request: Request, response: Response, hospital_id: str) -> GooglePlaceReviews:
    response.headers["Cache-Control"] = "no-store"
    try:
        hospital = get_hospital(hospital_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Clinic not found.", headers={"Cache-Control": "no-store"}) from exc

    if not hospital.get("features", {}).get("enableGoogleReviews", False):
        raise HTTPException(status_code=404, detail="Google reviews are not enabled for this clinic.", headers={"Cache-Control": "no-store"})
    place_id = hospital.get("contact", {}).get("googlePlaceId")
    if not isinstance(place_id, str) or not place_id.strip():
        raise HTTPException(status_code=404, detail="This clinic has not configured a Google Place ID.", headers={"Cache-Control": "no-store"})
    try:
        return await fetch_google_places_reviews(place_id.strip())
    except GoogleReviewsUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc), headers={"Cache-Control": "no-store"}) from exc
