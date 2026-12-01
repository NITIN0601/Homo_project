"""Offline country and currency metadata, sourced from Babel's CLDR data."""

from datetime import date
from functools import lru_cache
from typing import TypedDict

from babel import Locale
from babel.core import get_global
from babel.numbers import get_currency_name, get_currency_precision, get_currency_symbol, get_territory_currencies

_ENGLISH = Locale.parse("en_US")
_COUNTRY_ALIASES = {
    "bharat": "IN",
    "usa": "US",
    "u.s.": "US",
    "u.s.a.": "US",
    "united states of america": "US",
    "uk": "GB",
    "great britain": "GB",
    "england": "GB",
    "scotland": "GB",
    "wales": "GB",
    "uae": "AE",
}

class CurrencyInfo(TypedDict):
    code: str
    symbol: str
    name: str
    locale: str
    fractionDigits: int


@lru_cache(maxsize=1)
def country_codes() -> dict[str, str]:
    return {
        **{
            alias.casefold(): targets[0]
            for alias, targets in get_global("territory_aliases").items()
            if len(targets) == 1 and len(targets[0]) == 2 and targets[0] in _ENGLISH.territories
        },
        **{name.casefold(): code for code, name in _ENGLISH.territories.items() if len(code) == 2 and code.isalpha()},
        **_COUNTRY_ALIASES,
    }


def resolve_country_code(country: str | None) -> str | None:
    value = (country or "").strip()
    if not value:
        return None
    code = value.upper()
    if len(code) == 2 and code in _ENGLISH.territories:
        return code
    return country_codes().get(value.casefold())


def active_currencies() -> frozenset[str]:
    return _active_currencies_on(date.today())


@lru_cache(maxsize=2)
def _active_currencies_on(day: date) -> frozenset[str]:
    return frozenset(
        currency
        for code in _ENGLISH.territories
        if len(code) == 2 and code.isalpha()
        for currency in get_territory_currencies(code, start_date=day, end_date=day)
    )


def get_currency_info(code: str) -> CurrencyInfo:
    return _currency_info_on(code, date.today())


def _currency_info_on(code: str, day: date) -> CurrencyInfo:
    currency = code.strip().upper()
    if currency not in _active_currencies_on(day):
        raise ValueError("Select a supported current currency.")
    return {
        "code": currency,
        "symbol": get_currency_symbol(currency, locale="en_US"),
        "name": get_currency_name(currency, locale="en_US"),
        "locale": "en-US",
        "fractionDigits": get_currency_precision(currency),
    }


def infer_currency_from_country(country: str | None = None) -> CurrencyInfo | None:
    code = resolve_country_code(country)
    day = date.today()
    currencies = get_territory_currencies(code, start_date=day, end_date=day) if code else []
    return _currency_info_on(currencies[0], day) if len(currencies) == 1 else None


def resolve_facility_currency(country: str | None, override: str | None) -> CurrencyInfo:
    if override:
        return get_currency_info(override)
    currency = infer_currency_from_country(country)
    if currency is None:
        raise ValueError("Select a currency override for an unknown country or a country with multiple currencies.")
    return currency


def currency_catalog() -> dict:
    return _currency_catalog_on(date.today())


@lru_cache(maxsize=2)
def _currency_catalog_on(day: date) -> dict:
    countries = [
        {"code": code, "name": name, "currencies": get_territory_currencies(code, start_date=day, end_date=day)}
        for code, name in _ENGLISH.territories.items()
        if len(code) == 2 and code.isalpha()
    ]
    return {
        "countries": sorted(countries, key=lambda country: country["name"]),
        "currencies": [_currency_info_on(code, day) for code in sorted(_active_currencies_on(day))],
        "aliases": country_codes(),
    }


def format_currency(amount: float, currency_code: str = "INR", currency_symbol: str = "₹") -> str:
    """Formats an amount with the currency symbol."""
    sep = " " if len(currency_symbol) > 1 and currency_symbol.isalpha() else ""
    val = f"{amount:,.2f}" if amount % 1 != 0 else f"{int(amount):,}"
    return f"{currency_symbol}{sep}{val}"
