"""
Unit tests for production configuration validation and weak JWT rejection.
"""
import sys
import unittest
from pathlib import Path

from cryptography.fernet import Fernet

BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from core.config import Settings


class TestConfigValidation(unittest.TestCase):
    def test_production_weak_jwt_raises(self):
        s = Settings()
        s.APP_ENV = "production"
        s.IS_PRODUCTION = True
        s.JWT_SECRET = "agastya-local-dummy"
        with self.assertRaises(RuntimeError):
            s.validate_production()

    def valid_production_settings(self):
        s = Settings()
        s.APP_ENV = "production"
        s.IS_PRODUCTION = True
        s.JWT_SECRET = "synthetic-production-secret-" + "x" * 40
        s.SUPABASE_ANON_KEY = "synthetic-anon-key"
        s.SUPABASE_SERVICE_KEY = "synthetic-service-key"
        s.POSTGRES_PASSWORD = "synthetic-production-password-" + "x" * 24
        s.CLINICAL_WATERMARK_SECRET = "synthetic-watermark-secret"
        s.MFA_ENCRYPTION_KEY = Fernet.generate_key().decode("ascii")
        s.AUTHORIZED_ADMIN_EMAILS = ["admin@clinic.test"]
        s.CORS_ORIGINS = ["https://ehr.example.test"]
        s.USE_MOCK_DATA = False
        s.RATE_LIMIT_STORAGE_URI = "redis://redis.example.test:6379/0"

        return s

    def test_production_valid_configuration_is_accepted(self):
        self.valid_production_settings().validate_production()

    def test_production_invalid_mfa_key_is_rejected(self):
        s = self.valid_production_settings()
        s.MFA_ENCRYPTION_KEY = "invalid"
        with self.assertRaisesRegex(RuntimeError, "MFA_ENCRYPTION_KEY"):
            s.validate_production()

    def test_production_weak_database_password_is_rejected(self):
        s = Settings()
        s.IS_PRODUCTION = True
        s.JWT_SECRET = "synthetic-production-secret-" + "x" * 40
        s.SUPABASE_ANON_KEY = "synthetic-anon-key"
        s.SUPABASE_SERVICE_KEY = "synthetic-service-key"
        s.POSTGRES_PASSWORD = "weak"
        s.CLINICAL_WATERMARK_SECRET = "synthetic-watermark-secret"
        s.AUTHORIZED_ADMIN_EMAILS = ["admin@clinic.test"]
        s.CORS_ORIGINS = ["https://ehr.example.test"]
        s.USE_MOCK_DATA = False

        with self.assertRaisesRegex(RuntimeError, "POSTGRES_PASSWORD"):
            s.validate_production()

    def test_production_requires_shared_redis_rate_limit_storage(self):
        s = Settings()
        s.IS_PRODUCTION = True
        s.JWT_SECRET = "synthetic-production-secret-" + "x" * 40
        s.SUPABASE_ANON_KEY = "synthetic-anon-key"
        s.SUPABASE_SERVICE_KEY = "synthetic-service-key"
        s.POSTGRES_PASSWORD = "synthetic-production-password-" + "x" * 24
        s.CLINICAL_WATERMARK_SECRET = "synthetic-watermark-secret"
        s.AUTHORIZED_ADMIN_EMAILS = ["admin@clinic.test"]
        s.CORS_ORIGINS = ["https://ehr.example.test"]
        s.USE_MOCK_DATA = False
        s.RATE_LIMIT_STORAGE_URI = "memory://"

        with self.assertRaisesRegex(RuntimeError, "shared Redis"):
            s.validate_production()

    def test_production_requires_explicit_admin_allowlist(self):
        s = Settings()
        s.IS_PRODUCTION = True
        s.AUTHORIZED_ADMIN_EMAILS = []
        with self.assertRaisesRegex(RuntimeError, "AUTHORIZED_ADMIN_EMAILS"):
            s.validate_production()

    def test_production_empty_jwt_is_rejected(self):
        s = Settings()
        s.APP_ENV = "production"
        s.IS_PRODUCTION = True
        s.JWT_SECRET = ""

        with self.assertRaisesRegex(RuntimeError, "JWT_SECRET"):
            s.validate_production()

    def test_development_mode_bypasses_strict_validation(self):
        s = Settings()
        s.APP_ENV = "development"
        s.IS_PRODUCTION = False
        # In dev mode, validate_production returns cleanly without raising
        s.validate_production()


if __name__ == "__main__":
    unittest.main()

