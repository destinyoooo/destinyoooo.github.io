import json
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

import radar


def feed(*titles):
    return {title: {"url": f"https://example.com/{title}"} for title in titles}


class RadarTest(unittest.TestCase):
    def test_count_distinct_platforms_then_best_rank(self):
        day = radar.snapshot({
            "weibo": feed("热搜", "Go 发布", "Go发布！", "C++"),
            "zhihu": feed("go发布？", "C#"),
        }, datetime(2026, 1, 1, 8), {})
        self.assertEqual([t["title"] for t in day["topics"]], ["Go 发布", "热搜", "C#", "C++"])
        sources = day["topics"][0]["sources"]
        self.assertEqual(list(sources), ["微博", "知乎"])
        self.assertEqual(sources["知乎"], "https://example.com/go发布？")

    def test_only_new_links_move_to_the_next_time_slot(self):
        morning = radar.snapshot({"juejin": feed("Redis")}, datetime(2026, 1, 1, 8, 43), {})
        noon = radar.snapshot({
            "juejin": feed("Redis", "Docker"),
            "weibo": feed("周末去哪玩"),
        }, datetime(2026, 1, 1, 12, 17), morning)
        timeline = [(item["time"], item["tag"]) for item in noon["tech"]]
        self.assertEqual(timeline, [("12:00", "云原生"), ("08:00", "数据库")])

    def test_partial_failure_preserves_previous_board_and_discards_invalid_urls(self):
        first = radar.snapshot({"weibo": feed("话题")}, datetime(2026, 1, 1, 8), {})
        second = radar.snapshot({
            "weibo": {"不可信": {"url": "javascript:void(0)"}},
            "baidu": feed("热点"),
        }, datetime(2026, 1, 1, 10), first)
        self.assertIn("微博", second["missing"])
        self.assertEqual(second["boards"][0], first["boards"][0])
        with self.assertRaises(RuntimeError):
            radar.snapshot({}, datetime(2026, 1, 1, 12), second)

    def test_day_rollover_keeps_the_last_snapshot_per_date(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(radar, "OUTPUT", Path(directory)):
            for hour in (20, 22):
                evening = radar.snapshot({"baidu": feed(str(hour))}, datetime(2026, 1, 1, hour), {})
                radar.publish(radar.history(False), evening)
            morning = radar.snapshot({"juejin": feed("GitHub")}, datetime(2026, 1, 2, 0, 17), {})
            radar.publish(radar.history(False), morning)
            latest = json.loads((radar.OUTPUT / "latest.json").read_bytes())
            yesterday = json.loads((radar.OUTPUT / "2026-01-01.json").read_bytes())
            self.assertEqual(latest["dates"], ["2026-01-02", "2026-01-01"])
            self.assertEqual(yesterday, evening)
            self.assertEqual(latest["topics"], [])
