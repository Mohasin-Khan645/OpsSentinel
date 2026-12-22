"""DynamoDB repository behavior tests using an in-memory table double."""

import sys
from pathlib import Path
import unittest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from errors import ConflictError
from repository import DynamoRepository
from tests.fake_dynamodb import FakeDynamoTable


class DynamoRepositoryTests(unittest.TestCase):
    def setUp(self) -> None:
        self.table = FakeDynamoTable()
        self.repository = DynamoRepository(table=self.table)

    def test_create_and_get_record(self) -> None:
        record = {
            "id": "INC-1",
            "title": "Queue delay",
            "detectedAt": "2026-01-01T00:00:00Z",
        }
        self.repository.create("INCIDENT", "INC-1", record)

        stored = self.repository.get("INCIDENT", "INC-1")

        self.assertIsNotNone(stored)
        self.assertEqual(stored.record, record)
        self.assertEqual(stored.version, 1)

    def test_duplicate_create_is_rejected(self) -> None:
        self.repository.create("INCIDENT", "INC-1", {"id": "INC-1"})

        with self.assertRaises(ConflictError):
            self.repository.create("INCIDENT", "INC-1", {"id": "INC-1"})

    def test_list_paginates_and_orders_newest_first(self) -> None:
        for day in range(1, 4):
            identifier = f"INC-{day}"
            self.repository.create(
                "INCIDENT",
                identifier,
                {"id": identifier, "detectedAt": f"2026-01-0{day}T00:00:00Z"},
            )

        records = self.repository.list("INCIDENT", limit=3)

        self.assertEqual(
            [record["id"] for record in records],
            ["INC-3", "INC-2", "INC-1"],
        )

    def test_update_requires_current_version(self) -> None:
        self.repository.create("INCIDENT", "INC-1", {"id": "INC-1", "status": "Open"})
        self.repository.update(
            "INCIDENT",
            "INC-1",
            {"id": "INC-1", "status": "Investigating"},
            expected_version=1,
        )

        with self.assertRaises(ConflictError):
            self.repository.update(
                "INCIDENT",
                "INC-1",
                {"id": "INC-1", "status": "Resolved"},
                expected_version=1,
            )

    def test_health_check_reads_the_table(self) -> None:
        self.repository.health_check()


if __name__ == "__main__":
    unittest.main()
