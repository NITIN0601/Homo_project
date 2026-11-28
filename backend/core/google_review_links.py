from urllib.parse import urlsplit


_GOOGLE_REVIEW_HOSTS = {
    "business.google.com",
    "g.page",
    "google.com",
    "maps.app.goo.gl",
    "maps.google.com",
    "search.google.com",
    "www.google.com",
}


def validate_google_review_url(value: str | None) -> str:
    url = (value or "").strip()
    if not url:
        return ""

    parsed = urlsplit(url)
    if parsed.scheme != "https" or parsed.hostname not in _GOOGLE_REVIEW_HOSTS:
        raise ValueError("Google review links must use HTTPS and a supported Google host.")
    return url
