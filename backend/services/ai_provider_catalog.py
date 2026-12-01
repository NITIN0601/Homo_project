"""Server-owned inventory of providers planned for the clinical AI integration."""

from schemas.clinical import AIProviderCatalog, AIProviderMetadata


def get_ai_provider_catalog() -> AIProviderCatalog:
    return AIProviderCatalog(
        providers=[
            AIProviderMetadata(id="gemini", name="Google Gemini"),
            AIProviderMetadata(id="groq", name="Groq"),
            AIProviderMetadata(id="openai", name="OpenAI"),
            AIProviderMetadata(id="anthropic", name="Anthropic"),
            AIProviderMetadata(id="ollama", name="Ollama"),
        ]
    )
