import asyncio
import unittest
from unittest.mock import AsyncMock, patch

import main
from fastapi import HTTPException


class TestReadinessProbe(unittest.TestCase):
    def test_returns_unavailable_when_database_is_offline(self):
        with patch.object(main, "_startup_complete", True), patch.object(
            main, "is_mock_enabled", return_value=False
        ), patch.object(
            main, "check_supabase_health", new_callable=AsyncMock, return_value={"online": False}
        ):
            with self.assertRaises(HTTPException) as raised:
                asyncio.run(main.readiness_probe())
        self.assertEqual(raised.exception.status_code, 503)

    def test_returns_ready_when_database_is_online(self):
        with patch.object(main, "_startup_complete", True), patch.object(
            main, "is_mock_enabled", return_value=False
        ), patch.object(
            main, "check_supabase_health", new_callable=AsyncMock, return_value={"online": True}
        ):
            self.assertEqual(asyncio.run(main.readiness_probe()), {"status": "ready"})


if __name__ == "__main__":
    unittest.main()
