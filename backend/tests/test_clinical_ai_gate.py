import unittest
from unittest.mock import AsyncMock, patch

from services.llm_scribe import execute_scribe_pipeline, parse_clinical_text_to_case_analysis


class TestClinicalAiGate(unittest.IsolatedAsyncioTestCase):
    async def test_demo_parser_never_sends_supplied_text_to_provider(self):
        private_text = "SYNTHETIC_PATIENT_742 has test symptoms"
        with patch("services.llm_scribe.settings.USE_MOCK_DATA", True), patch(
            "services.llm_scribe.structure_with_gemini", new_callable=AsyncMock
        ) as provider:
            result = await parse_clinical_text_to_case_analysis(
                private_text,
                provider="gemini",
                api_key="SYNTHETIC_API_KEY",
            )

        provider.assert_not_awaited()
        self.assertNotIn(private_text, repr(result))

    async def test_live_clinical_model_calls_fail_closed(self):
        with patch("services.llm_scribe.settings.USE_MOCK_DATA", False), patch(
            "services.llm_scribe.structure_with_gemini", new_callable=AsyncMock
        ) as provider:
            with self.assertRaisesRegex(RuntimeError, "disabled"):
                await parse_clinical_text_to_case_analysis("SYNTHETIC_CLINICAL_TEXT")
            with self.assertRaisesRegex(RuntimeError, "disabled"):
                await execute_scribe_pipeline("SYNTHETIC_CLINICAL_TEXT")

        provider.assert_not_awaited()


if __name__ == "__main__":
    unittest.main()
