import unittest

from services.social_media_service import public_social_config, social_integration_status


class TestSocialPublicConfig(unittest.TestCase):
    def test_public_config_excludes_tokens_and_private_ids(self):
        private_token = "SYNTHETIC_SENTINEL_TOKEN"
        social = {
            "whatsapp": {
                "enabled": True,
                "displayNumber": "+1 555-0100",
                "chatUrl": "https://wa.me/15550100",
                "apiToken": private_token,
                "phoneNumberId": "SYNTHETIC_PHONE_ID",
            },
            "instagram": {
                "handle": "clinic",
                "profileUrl": "https://example.test/clinic",
                "accessToken": private_token,
                "accountId": "SYNTHETIC_ACCOUNT_ID",
            },
        }

        public = public_social_config(social)

        self.assertEqual(public["whatsapp"]["displayNumber"], "+1 555-0100")
        self.assertEqual(public["instagram"]["handle"], "clinic")
        self.assertNotIn(private_token, repr(public))
        self.assertNotIn("apiToken", repr(public))
        self.assertNotIn("accessToken", repr(public))
        self.assertNotIn("phoneNumberId", repr(public))

    def test_admin_status_exposes_only_configured_booleans(self):
        social = {
            "whatsapp": {"apiToken": "SYNTHETIC_TOKEN", "phoneNumberId": "SYNTHETIC_ID"},
            "instagram": {"accessToken": "SYNTHETIC_TOKEN"},
        }

        status = social_integration_status(social)

        self.assertIs(status["whatsapp"], True)
        self.assertIs(status["instagram"], False)
        self.assertIs(status["facebook"], False)
        self.assertTrue(all(isinstance(value, bool) for value in status.values()))


if __name__ == "__main__":
    unittest.main()
