"""Titles and places. No network."""

import json
import sys
import unittest
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import filters  # noqa: E402


class Titles(unittest.TestCase):
    def check(self, cases):
        for title, want in cases.items():
            with self.subTest(title):
                self.assertEqual(filters.family_of(title), want)

    def test_kept(self):
        self.check({
            "Mechanical Engineering Intern": "mechanical",
            "Design Engineer Intern": "design",
            "Manufacturing Engineer Co-Op, Fall 2027": "manufacturing",
            "Quality Engineering Intern III (Summer 2027)": "quality_test",
            "Hardware Engineering Intern": "hardware_robotics",
            "Propulsion Intern": "aerospace_vehicle",
            "Metallurgical Intern": "materials",
            "Mechanical/Electrical Engineering Intern": "mechanical",
            "Rising Senior Mechanical Engineering Intern": "mechanical",
        })

    def test_words_match_from_their_start(self):
        for title in ("Academy Intern", "Cadence Program Intern", "Featured Artist Intern"):
            with self.subTest(title):
                self.assertIsNone(filters.family_of(title))
        self.assertEqual(filters.family_of("Manufacturing Intern - Bridgeport, CT"), "manufacturing")

    def test_other_disciplines(self):
        for title in ("Software Engineering Intern", "Electrical Engineering Intern", "Civil Engineering Intern",
                      "Firmware Engineering Intern", "Systems Engineering Intern", "Graphic Design Intern",
                      "UX Design Intern", "ASIC Design Engineer Intern", "Mechanical Engineering Ph.D. Intern"):
            with self.subTest(title):
                self.assertIsNone(filters.family_of(title))

    def test_plain_engineering_only_on_listed_boards(self):
        title = "Summer 2027 Engineering Internship/Co-op"
        self.assertIsNone(filters.family_of(title))
        self.assertIsNone(filters.family_of(title, "greenhouse/figma"))
        self.assertEqual(filters.family_of(title, "greenhouse/spacex"), "general")

    def test_product_development_needs_a_sign_of_hardware(self):
        for title, company in (("Product Development Intern", "tarte cosmetics"),
                               ("Commercial Product Development Intern", "Elevance Health"),
                               ("New Product Development Intern", "Some Bank"),
                               ("Product Development Intern", "")):
            with self.subTest(company):
                self.assertIsNone(filters.family_of(title, company=company))
        for title, company in (("Co-Op, New Product Development Engineer", "Hologic"),
                               ("Engineering \u2013 New Product Development Intern", "Dover"),
                               ("Product Development Engineering Intern", "Baxter"),
                               ("Summer 2027: Product Development Intern, Ninja (May to August)", "SharkNinja"),
                               ("Advanced Product Development Intern", "Cooper Standard"),
                               ("Product Development Co-op", "Watlow")):
            with self.subTest(company):
                self.assertEqual(filters.family_of(title, company=company), "design")

    def test_labelled_titles(self):
        """540 real titles labelled by hand. A threshold, since a few clear
        ones will always be on the wrong side."""
        rows = [r for r in json.loads((ROOT / "tests/titles.json").read_text()) if not r["ambiguous"]]
        kept = [r for r in rows if filters.family_of(r["title"], company=r["company"])]
        right = sum(r["label"] == "keep" for r in kept)
        self.assertGreaterEqual(right / len(kept), 0.94)
        self.assertGreaterEqual(right / sum(r["label"] == "keep" for r in rows), 0.95)

    def test_past_seasons(self):
        day = date(2026, 12, 29)
        for title, past in {"ME Co-op Fall 2026": True, "2026 Summer ME Intern": True, "ME Intern": False,
                            "ME Co-op Fall 2026/Spring 2027": False, "Spring/Summer 2027 ME Intern": False}.items():
            with self.subTest(title):
                self.assertEqual(filters.is_past({"title": title}, day), past)
        self.assertTrue(filters.is_past({"title": "ME Intern", "terms": ["Summer 2026"]}, day))
        self.assertFalse(filters.is_past({"title": "ME Intern", "terms": ["Fall 2026", "Summer 2027"]}, day))

    def test_intern_word(self):
        for title in ("ME Intern", "Internship, Quality", "Co-op", "Coop Engineer", "Summer Interns"):
            self.assertTrue(filters.INTERN_RE.search(title), title)
        for title in ("International Buyer", "Internal Auditor", "Cooperative Manager"):
            self.assertFalse(filters.INTERN_RE.search(title), title)


class Places(unittest.TestCase):
    def check(self, want, places):
        for p in places:
            with self.subTest(p):
                self.assertEqual(filters.judge_place(p), want)

    def test_us_towns_with_foreign_names(self):
        self.check("us", [
            "Albuquerque, New Mexico", "Warsaw, IN", "Dublin, OH", "Lima, OH", "Peru, IN",
            "Berlin, CT", "Melbourne, FL", "Vancouver, WA", "Paris, TX", "London, KY",
            "Milan, MI", "Mexico, MO", "Dublin, CA", "Lebanon, NH", "Melbourne, Florida",
            "Wilmington, DE", "Ontario, CA", "USA - OH - Dublin", "Grand Rapids",
        ])

    def test_foreign(self):
        self.check("foreign", [
            "Toronto, ON", "Toronto, ON, CA", "Hamburg, DE", "Bengaluru, IN", "Paris", "Dublin",
            "IN-Karnataka-Bangalore", "MX-NLE-Monterrey", "Cork, IE", "Joinville, SC, Brazil",
            "Perth, WA, Australia", "Mexico City", "Remote - Canada", "Bristol, UK",
        ])

    def test_unknown(self):
        self.check(None, ["2 Locations", "Building 7"])
        self.assertTrue(filters.is_vague({"locations": ["4 Locations"]}))
        self.assertFalse(filters.is_vague({"locations": ["Boise, ID"]}))

    def test_one_us_place_is_enough(self):
        self.assertTrue(filters.is_us({"locations": ["Austin, TX", "Toronto, ON"]}))
        self.assertTrue(filters.is_us({"locations": ["Toronto, ON; Austin, TX"]}))
        self.assertFalse(filters.is_us({"locations": ["Toronto, ON", "Munich, Germany"]}))
        self.assertIsNone(filters.judge({"locations": ["Toronto, ON", "3 Locations"]}))
        self.assertFalse(filters.is_us({"locations": []}))

    def test_place_key(self):
        same = ["Boise, ID, United States", "US-ID-Boise", "Boise, Idaho", "Boise, ID 83702"]
        self.assertEqual({filters.place_key(p) for p in same}, {"boise|ID"})
        self.assertEqual(filters.place_key("New York, New York"), filters.place_key("New York, NY"))
        self.assertNotEqual(filters.place_key("Decatur, IL"), filters.place_key("Decatur, AL"))
        self.assertEqual(filters.place_keys({"locations": ["Remote", "2 Locations"]}), set())


if __name__ == "__main__":
    unittest.main()
