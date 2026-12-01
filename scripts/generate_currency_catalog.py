"""Generate the standalone demo currency catalog from the backend's Babel data."""

import json
import sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(root / "backend"))

from core.currency_utils import currency_catalog  # noqa: E402

destination = root / "frontend" / "src" / "core" / "config" / "currencyCatalog.generated.json"
destination.write_text(json.dumps(currency_catalog(), ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
