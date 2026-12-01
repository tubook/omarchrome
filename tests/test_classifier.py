#!/usr/bin/env python3
"""Unit tests for Omarchrome smart bookmark/history tab group classifier."""

import importlib.util
import json
import os
import sqlite3
import tempfile
import time
import unittest
from unittest import mock

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
CLASSIFY_PY = os.path.join(REPO_ROOT, "cli", "omarchrome-classify.py")


def load_classifier_module():
    spec = importlib.util.spec_from_file_location("omarchrome_classify", CLASSIFY_PY)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def create_mock_profile(profile_dir: str) -> None:
    os.makedirs(profile_dir, exist_ok=True)
    bookmarks = {
        "roots": {
            "bookmark_bar": {
                "type": "folder",
                "name": "Bookmarks Bar",
                "children": [
                    {
                        "type": "folder",
                        "name": "Finance",
                        "children": [
                            {"type": "url", "name": "Stripe Dashboard", "url": "https://dashboard.stripe.com/"},
                            {"type": "url", "name": "Wise", "url": "https://wise.com/home"},
                        ],
                    },
                    {"type": "url", "name": "GitHub", "url": "https://github.com/tubook/omarchrome"},
                ],
            }
        }
    }
    with open(os.path.join(profile_dir, "Bookmarks"), "w", encoding="utf-8") as fh:
        json.dump(bookmarks, fh)

    now_chrome_us = int((time.time() + 11644473600) * 1_000_000)
    conn = sqlite3.connect(os.path.join(profile_dir, "History"))
    try:
        conn.execute(
            "CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT, visit_count INTEGER, last_visit_time INTEGER)"
        )
        rows = [
            ("https://github.com/org/repo/pull/1", "Fix bug Pull Request", 12, now_chrome_us),
            ("https://claude.ai/chat/1", "Claude", 20, now_chrome_us),
            ("https://app.acme.internal/home", "Acme App", 8, now_chrome_us),
            ("https://portal.acme.internal/console", "Acme Console", 6, now_chrome_us),
            ("https://random-unclassified.test/news", "Daily Brief", 5, now_chrome_us),
            ("https://rare-visit.test/once", "Once", 1, now_chrome_us),
        ]
        conn.executemany(
            "INSERT INTO urls (url, title, visit_count, last_visit_time) VALUES (?, ?, ?, ?)",
            rows,
        )
        conn.commit()
    finally:
        conn.close()


class ClassifierUnitTests(unittest.TestCase):
    def test_offline_classification_bookmarks_history_and_subdomain_aggregation(self):
        mod = load_classifier_module()
        with tempfile.TemporaryDirectory() as tmp:
            pdir = os.path.join(tmp, "Default")
            create_mock_profile(pdir)

            bm = mod.collect_bookmarks([pdir])
            hi = mod.collect_history([pdir], days_lookback=90)
            merged = mod.merge_domain_profiles(bm, hi, min_visits=3)

            # rare-visit.test (1 visit, 0 bookmarks) filtered out
            self.assertNotIn("rare-visit.test", merged)
            self.assertIn("dashboard.stripe.com", merged)
            self.assertEqual(merged["dashboard.stripe.com"]["top_folder"], "Finance")

            rules, unclassified = mod.build_offline_rules(merged, coarse=False)
            by_name = {r["name"]: r for r in rules}

            self.assertIn("Dev", by_name)
            self.assertIn("github.com", by_name["Dev"]["patterns"])
            self.assertIn("AI", by_name)
            self.assertIn("claude.ai", by_name["AI"]["patterns"])
            self.assertIn("Finance", by_name)
            self.assertIn("dashboard.stripe.com", by_name["Finance"]["patterns"])
            self.assertIn("wise.com", by_name["Finance"]["patterns"])

            # Multi-subdomain private site (*.acme.internal) aggregated automatically
            self.assertIn("Acme", by_name)
            self.assertIn("*.acme.internal", by_name["Acme"]["patterns"])

            unclassified_hosts = [u["host"] for u in unclassified]
            self.assertIn("random-unclassified.test", unclassified_hosts)

    def test_manual_and_locked_rules_preserved_on_merge_and_write(self):
        mod = load_classifier_module()
        with tempfile.TemporaryDirectory() as tmp:
            pdir = os.path.join(tmp, "Default")
            create_mock_profile(pdir)
            out_path = os.path.join(tmp, "tab-groups.json")

            with open(out_path, "w", encoding="utf-8") as fh:
                json.dump(
                    {
                        "rules": [
                            {
                                "name": "PinnedWork",
                                "color": "orange",
                                "patterns": ["github.com"],
                                "locked": True,
                            },
                            {
                                "name": "StaleAuto",
                                "color": "grey",
                                "patterns": ["stale.example"],
                                "source": "auto",
                            },
                        ]
                    },
                    fh,
                )

            rc = mod.main(["--profile-dir", pdir, "--output", out_path, "--json"])
            self.assertEqual(rc, 0)

            with open(out_path, "r", encoding="utf-8") as fh:
                saved = json.load(fh)
            names = [r["name"] for r in saved["rules"]]
            self.assertIn("PinnedWork", names)
            self.assertNotIn("StaleAuto", names)
            # github.com remains exclusively claimed by locked PinnedWork
            dev_rules = [r for r in saved["rules"] if r["name"] == "Dev"]
            for dr in dev_rules:
                self.assertNotIn("github.com", dr["patterns"])

    def test_optional_ai_response_parsing_and_fallback(self):
        mod = load_classifier_module()
        parsed = mod.parse_ai_rules_response(
            '```json\n{"rules":[{"name":"News","color":"yellow","patterns":["random-unclassified.test"]}]}\n```'
        )
        self.assertEqual(len(parsed), 1)
        self.assertEqual(parsed[0]["name"], "News")
        self.assertEqual(parsed[0]["color"], "yellow")
        self.assertEqual(parsed[0]["source"], "auto-ai")

        with tempfile.TemporaryDirectory() as tmp:
            pdir = os.path.join(tmp, "Default")
            create_mock_profile(pdir)
            out_path = os.path.join(tmp, "tab-groups.json")

            # Mocked AI failure falls back cleanly to offline rules without failing
            with mock.patch.object(mod, "classify_with_ai", side_effect=RuntimeError("offline")):
                rc = mod.main(["--profile-dir", pdir, "--output", out_path, "--ai", "ollama", "--dry-run"])
            self.assertEqual(rc, 0)
            self.assertFalse(os.path.exists(out_path))


if __name__ == "__main__":
    unittest.main()
