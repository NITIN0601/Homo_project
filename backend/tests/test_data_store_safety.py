import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from services import data_store


class TestDataStoreSafety(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.data_dir = Path(self.temp_dir.name)
        data_store._CACHE.clear()

    def tearDown(self):
        data_store._CACHE.clear()
        self.temp_dir.cleanup()

    def test_missing_file_preserves_none_default_without_creating_file(self):
        with patch.object(data_store, "BACKEND_DATA_DIR", self.data_dir):
            self.assertIsNone(data_store.load_json("accounts.json", default=None))
        self.assertFalse((self.data_dir / "accounts.json").exists())

    def test_corrupt_file_raises_without_replacing_existing_content(self):
        path = self.data_dir / "records.json"
        path.write_text("{corrupt", encoding="utf-8")
        with patch.object(data_store, "BACKEND_DATA_DIR", self.data_dir):
            with self.assertRaises(data_store.PersistenceError):
                data_store.load_json("records.json", default=[])
        self.assertEqual(path.read_text(encoding="utf-8"), "{corrupt")

    def test_write_failure_is_returned_to_caller(self):
        with patch.object(data_store, "BACKEND_DATA_DIR", self.data_dir), patch.object(
            data_store.os, "replace", side_effect=OSError("synthetic filesystem failure")
        ):
            with self.assertRaises(data_store.PersistenceError):
                data_store.save_json("records.json", [])
        self.assertFalse((self.data_dir / "records.json").exists())


if __name__ == "__main__":
    unittest.main()
