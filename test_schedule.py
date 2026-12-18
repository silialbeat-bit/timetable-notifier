import os
import unittest
from datetime import date

os.environ.setdefault("SCHEDULE_GROUP", "test")
from schedule import parse_rows


class ScheduleTests(unittest.TestCase):
    def test_partial_week(self):
        rows = [
            ["Понедельник 21 ДЕКАБРЯ", "0", "Классный час", "", ""],
            [None, "1", "Экономика", "", ""],
            ["Вторник", "1", "", "", ""],
            [None, "2", "", "", ""],
            ["Среда", "1", "", "", ""],
        ]
        result = parse_rows(rows, 2, "21.12.2026")
        self.assertEqual(list(result), [date(2026, 12, 21)])
        self.assertEqual([x[0] for x in next(iter(result.values()))], [0, 1])

    def test_undated_lesson_does_not_move_to_monday(self):
        rows = [
            ["Понедельник 21 декабря", "1", "Экономика", "", ""],
            ["Вторник", "1", "", "", ""],
            ["", "2", "Математика", "", ""],
        ]
        with self.assertRaisesRegex(ValueError, "without a dated weekday"):
            parse_rows(rows, 2, "21.12.2026")

    def test_dated_empty_day_is_preserved(self):
        rows = [["Вторник 22 декабря", "1", "", "", ""]]
        self.assertEqual(parse_rows(rows, 2, "21.12.2026 – 25.12.2026"),
                         {date(2026, 12, 22): []})
