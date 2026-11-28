import unittest

from services.supabase_service import format_supabase_inventory


class TestInventoryMapping(unittest.TestCase):
    def test_database_zero_values_are_preserved(self):
        inventory = format_supabase_inventory(
            {
                "id": "test-item",
                "name": "Synthetic item",
                "price_inr": 0,
                "stock_qty": 0,
                "reorder_qty": 0,
            }
        )

        self.assertEqual(inventory["priceINR"], 0)
        self.assertEqual(inventory["stockQty"], 0)
        self.assertEqual(inventory["reorderQty"], 0)


if __name__ == "__main__":
    unittest.main()
