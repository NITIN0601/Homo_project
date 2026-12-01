"""
Unit tests for production configuration validation and weak JWT rejection.
"""
import os
import secrets
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

from cryptography.fernet import Fernet
from fastapi import FastAPI
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from core.config import Settings, settings
from core.security import require_super_admin_role


class TestConfigValidation(unittest.TestCase):
    def test_mode_reporting_uses_the_same_startup_setting_as_routes(self):
        from main import system_router

        app = FastAPI()
        app.include_router(system_router)
        app.dependency_overrides[require_super_admin_role] = lambda: {"role": "super_admin"}
        client = TestClient(app)
        for configured in (False, True):
            with self.subTest(configured=configured), \
                 patch.object(settings, "USE_MOCK_DATA", configured), \
                 patch.dict(os.environ, {"USE_MOCK_DATA": str(not configured)}), \
                 patch("main._startup_complete", True), \
                 patch("main.check_supabase_health", new_callable=AsyncMock, return_value={"online": False}) as health, \
                 patch("main.reconcile_offline_data", new_callable=AsyncMock, return_value={"status": "ok"}) as reconcile:
                status = client.get("/config/status")
                self.assertEqual(status.status_code, 200)
                self.assertEqual(status.json()["use_mock_data"], configured)
                readiness = client.get("/health/ready")
                self.assertEqual(readiness.status_code, 200 if configured else 503)
                self.assertEqual(health.await_count, 0 if configured else 1)
                response = client.post("/sync/reconcile")
                self.assertEqual(response.status_code, 200 if configured else 503)
                self.assertEqual(reconcile.await_count, 1 if configured else 0)

    def test_jwt_secret_is_required_at_startup_in_every_environment(self):
        code = (
            "import dotenv; dotenv.load_dotenv = lambda *args, **kwargs: None; "
            "import main"
        )
        for app_env in ("development", "production"):
            for secret in (None, "", "   ", "short", "ehr-platform-jwt-secret-key-2026-secure-auth"):
                with self.subTest(app_env=app_env, secret=secret):
                    env = os.environ.copy()
                    env["APP_ENV"] = app_env
                    env["PYTHONPATH"] = str(BACKEND_DIR)
                    if secret is None:
                        env.pop("JWT_SECRET", None)
                    else:
                        env["JWT_SECRET"] = secret
                    result = subprocess.run(
                        [sys.executable, "-c", code], env=env, capture_output=True, text=True, check=False,
                    )
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn("JWT_SECRET", result.stderr)

            env["JWT_SECRET"] = secrets.token_hex(32)
            result = subprocess.run(
                [sys.executable, "-c", code], env=env, capture_output=True, text=True, check=False,
            )
            self.assertEqual(result.returncode, 0, result.stderr)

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

    def test_production_rejects_mock_data(self):
        s = self.valid_production_settings()
        s.USE_MOCK_DATA = True
        with self.assertRaisesRegex(RuntimeError, "USE_MOCK_DATA"):
            s.validate_production()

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

