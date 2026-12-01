"""Clinical scribe schemas and explicitly synthetic demo output."""

import re
from typing import Any

import httpx
from core.config import settings
from schemas.case_record import (
    ChiefComplaintItem,
    HomeopathicCaseRecord,
    Modalities,
    PrescribedRemedyItem,
)

# Universal Classical Homeopathy Scribe System Instruction
SYSTEM_PROMPT = """You are an expert AI medical scribe specializing in Classical Homeopathy.
Your task is to process a raw speech-to-text transcript of a doctor-patient interaction and structure it into a precise, valid JSON format.
Always output values in English.
Structure output strictly to the Classical Homeopathy schema:
- chief_complaints: location, sensation, modalities (aggravation, amelioration), concomitants
- generals_and_constitution: thermal_state (Chilly/Hot/Ambothermal), thirst, cravings_aversions, mental_emotional_state
- clinical_summary: conversation_summary, miasmatic_predominance (Psoric/Sycotic/Syphilitic/Tubercular/Acute)
- treatment_plan: medicines_suggested (remedy_name, potency, dosage_form, frequency, instructions), next_visit
Output ONLY a raw valid JSON object. No markdown backticks."""


def sanitize_patient_context(transcript: str, patient_name: str | None) -> str:
    """
    Redact some direct identifiers; this is not sufficient to authorize provider egress.
    """
    clean = transcript
    if patient_name and patient_name.strip():
        clean = re.sub(re.escape(patient_name.strip()), "[REDACTED_NAME]", clean, flags=re.IGNORECASE)
    # Redact phone numbers (with optional country codes, spaces, or hyphens)
    clean = re.sub(r"\+?\d{1,3}[-.\s]?\(?\d{2,5}\)?[-.\s]?\d{3,5}[-.\s]?\d{3,5}", "[REDACTED_PHONE]", clean)
    # Redact standard 10-digit phone numbers
    clean = re.sub(r"\b[6-9]\d{9}\b", "[REDACTED_PHONE]", clean)
    # Redact email addresses
    clean = re.sub(r"[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+", "[REDACTED_EMAIL]", clean)
    return clean


def _reject_legacy_provider_call() -> None:
    raise RuntimeError("Legacy clinical AI provider calls are disabled pending secure integration.")


async def structure_with_gemini(transcript: str, api_key: str, model: str = "gemini-2.5-flash") -> str:
    _reject_legacy_provider_call()
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    payload = {
        "contents": [{"role": "user", "parts": [{"text": f"Transcript:\n{transcript}"}]}],
        "systemInstruction": {"parts": [{"text": SYSTEM_PROMPT}]},
        "generationConfig": {"responseMimeType": "application/json", "temperature": 0.1},
    }
    async with httpx.AsyncClient(timeout=45.0) as client:
        res = await client.post(url, json=payload)
        res.raise_for_status()
        data = res.json()
        return data["candidates"][0]["content"]["parts"][0]["text"]


async def structure_with_groq(transcript: str, api_key: str, model: str = "llama-3.3-70b-versatile") -> str:
    _reject_legacy_provider_call()
    url = "https://api.groq.com/openai/v1/chat/completions"
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": f"Transcript:\n{transcript}"},
        ],
        "response_format": {"type": "json_object"},
        "temperature": 0.1,
    }
    headers = {"Authorization": f"Bearer {api_key}"}
    async with httpx.AsyncClient(timeout=45.0) as client:
        res = await client.post(url, json=payload, headers=headers)
        res.raise_for_status()
        data = res.json()
        return data["choices"][0]["message"]["content"]


async def structure_with_ollama(
    transcript: str, endpoint: str = "http://127.0.0.1:11434", model: str = "llama3.3"
) -> str:
    _reject_legacy_provider_call()
    url = f"{endpoint.rstrip('/')}/api/chat"
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": f"Transcript:\n{transcript}"},
        ],
        "format": "json",
        "stream": False,
    }
    async with httpx.AsyncClient(timeout=60.0) as client:
        res = await client.post(url, json=payload)
        res.raise_for_status()
        data = res.json()
        return data["message"]["content"]


async def structure_with_openai(transcript: str, api_key: str, model: str = "gpt-4o") -> str:
    _reject_legacy_provider_call()
    url = "https://api.openai.com/v1/chat/completions"
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": f"Transcript:\n{transcript}"},
        ],
        "response_format": {"type": "json_object"},
        "temperature": 0.1,
    }
    headers = {"Authorization": f"Bearer {api_key}"}
    async with httpx.AsyncClient(timeout=45.0) as client:
        res = await client.post(url, json=payload, headers=headers)
        res.raise_for_status()
        data = res.json()
        return data["choices"][0]["message"]["content"]


async def structure_with_anthropic(transcript: str, api_key: str, model: str = "claude-3-5-sonnet-20241022") -> str:
    _reject_legacy_provider_call()
    url = "https://api.anthropic.com/v1/messages"
    payload = {
        "model": model,
        "max_tokens": 4096,
        "system": SYSTEM_PROMPT,
        "messages": [{"role": "user", "content": f"Transcript:\n{transcript}"}],
        "temperature": 0.1,
    }
    headers = {"x-api-key": api_key, "anthropic-version": "2023-06-01", "Content-Type": "application/json"}
    async with httpx.AsyncClient(timeout=45.0) as client:
        res = await client.post(url, json=payload, headers=headers)
        res.raise_for_status()
        data = res.json()
        # Anthropic message content
        return data["content"][0]["text"]


def clean_markdown_json(raw_text: str) -> str:
    """Strip markdown json code fences if present."""
    return re.sub(r"```(json)?", "", raw_text, flags=re.IGNORECASE).strip()


def get_heuristic_case_record(transcript: str, language: str) -> HomeopathicCaseRecord:
    """Deterministic fallback record when LLM is unavailable."""
    return HomeopathicCaseRecord(
        homeopathic_case_analysis={
            "chief_complaints": [
                ChiefComplaintItem(
                    location="Epigastrium and frontal head",
                    sensation="Burning heaviness and acid reflux",
                    modalities=Modalities(
                        aggravation="Mental exertion, post-meal heaviness, morning",
                        amelioration="Warm drinks, quiet rest",
                    ),
                )
            ],
            "generals_and_constitution": {
                "thermal_state": "Chilly",
                "thirst": "Thirstless",
                "cravings_aversions": {"cravings": ["Spicy food"], "aversions": []},
                "mental_emotional_state": "Fastidious, irritable, overworked",
            },
        },
        treatment_plan={
            "medicines_suggested": [
                PrescribedRemedyItem(
                    remedy_name="Nux Vomica",
                    potency="200C",
                    dosage_form="Globules (Size 30 cane sugar pills)",
                    frequency="Twice daily",
                    instructions="Take 4 globules on clean tongue at bedtime. Avoid coffee 30 mins before.",
                )
            ]
        },
    )


async def execute_scribe_pipeline(
    transcript: str,
    provider: str = "gemini",
    model: str | None = None,
    patient_name: str | None = None,
    language: str = "Telugu",
) -> tuple[HomeopathicCaseRecord, str, int]:
    """Return synthetic demo output; live provider orchestration is disabled."""
    if not settings.USE_MOCK_DATA:
        raise RuntimeError("Clinical AI is disabled until tenant consent and provider approval are configured.")
    return get_heuristic_case_record("", language), "synthetic-demo", 0


async def parse_clinical_text_to_case_analysis(
    text: str, provider: str = "gemini", model: str | None = None
) -> dict[str, Any]:
    """Return synthetic demo output without sending the supplied text to a model."""
    if not settings.USE_MOCK_DATA:
        raise RuntimeError("Clinical AI is disabled until tenant consent and provider approval are configured.")
    return get_heuristic_case_record("", "en").model_dump()
