import hashlib
import hmac
import json
import unittest

from core.config import settings
from core.security import b64url_encode, create_access_token, verify_access_token


def signed_token(payload):
    header = {"alg": "HS256", "typ": "JWT"}
    header_part = b64url_encode(json.dumps(header).encode())
    payload_part = b64url_encode(json.dumps(payload).encode())
    signing_input = f"{header_part}.{payload_part}".encode()
    signature = hmac.new(settings.JWT_SECRET.encode(), signing_input, hashlib.sha256).digest()
    return f"{header_part}.{payload_part}.{b64url_encode(signature)}"


class TestJwtClaimValidation(unittest.TestCase):
    def test_issued_token_is_accepted(self):
        token = create_access_token({"sub": "synthetic-user", "role": "patient"})
        self.assertIsNotNone(verify_access_token(token))

    def test_missing_expiration_is_rejected(self):
        token = signed_token({"sub": "synthetic-user", "iss": "ehr-platform", "aud": "ehr-client", "jti": "test"})
        self.assertIsNone(verify_access_token(token))

    def test_wrong_issuer_or_audience_is_rejected(self):
        for claim, value in (("iss", "untrusted-issuer"), ("aud", "untrusted-client")):
            token = signed_token(
                {
                    "sub": "synthetic-user",
                    "iss": "ehr-platform" if claim != "iss" else value,
                    "aud": "ehr-client" if claim != "aud" else value,
                    "jti": "test",
                    "exp": 4_102_444_800,
                }
            )
            self.assertIsNone(verify_access_token(token))


if __name__ == "__main__":
    unittest.main()
