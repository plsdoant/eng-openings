"""What a posting's text says about who can apply. No network."""

import contextlib
import io
import sys
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import coawp  # noqa: E402
import ats  # noqa: E402
import details  # noqa: E402

FILLER = "You will work with a team of engineers on real parts. " * 6


def read(text):
    with mock.patch.object(details, "route", lambda url: lambda u, c: {"text": text + "\n" + FILLER, "via": "test"}):
        return details.read(details.fetch("https://example.test", None))


class Eligibility(unittest.TestCase):
    def check(self, want, *texts):
        for t in texts:
            with self.subTest(t):
                self.assertEqual(read(t).get("citizenship"), want)

    def test_citizens_only(self):
        self.check("citizen", "Must be a U.S. Citizen.", "U.S. citizenship is required.", "US Citizens only.",
                   "Applicants must be a United States citizen to obtain a clearance.")

    def test_us_persons(self):
        self.check("person",
                   "This role is subject to ITAR and candidates must be a U.S. Person, meaning a citizen or permanent resident.",
                   "Must be a US citizen or lawful permanent resident.",
                   "Must be a U.S. citizen;\nlawful permanent resident;\nrefugee or asylee.",
                   "To conform to U.S. Government export regulations, applicant must be a (i) U.S. citizen or national, "
                   "(ii) U.S. lawful, permanent resident (aka green card holder).",
                   "Applicants must be U.S. persons.")

    def test_neither(self):
        self.check(None, "We do not discriminate on citizenship status or national origin.",
                   "No citizenship required.", "Must be authorized to work in the U.S.")

    def test_sponsorship_and_pay(self):
        got = read("We are unable to sponsor visas for this role. The pay range is $24 - $31 per hour.")
        self.assertEqual(got["sponsorship"], "no")
        self.assertEqual(got["pay"], {"min": 24, "max": 31, "per": "hour"})

    def test_skills(self):
        self.assertEqual(read("Experience with SolidWorks, NX or Creo, and GD&T. Lean manufacturing.")["skills"],
                         ["SolidWorks", "NX", "Creo", "GD&T", "Lean"])
        self.assertNotIn("skills", read("A lean team where you can excel and be creative as an inventor."))


class Workday(unittest.TestCase):
    """What the board answers, and what we make of it."""

    def pull(self, answer):
        asked = []

        def request(url, ctx, body=None):
            asked.append(body)
            return answer(body)
        with mock.patch.object(ats, "request_json", request):
            return ats._workday("acme.wd1/Site", None), asked

    @staticmethod
    def post(n, title="Quality Intern", where="Boise, ID"):
        return {"title": title, "externalPath": f"/job/Boise/T_R{n:06}", "locationsText": where, "postedOn": "Posted Today"}

    def test_a_total_of_zero_after_the_first_page(self):
        def answer(body):
            start = body["offset"]
            rows = [self.post(i) for i in range(start, min(start + 20, 45))] if body["searchText"] == "intern" else []
            return {"total": 45 if start == 0 and rows else 0, "jobPostings": rows}
        self.assertEqual(len(self.pull(answer)[0]), 45)

    def test_the_coop_search_stops_at_a_page_without_coops(self):
        def answer(body):
            coop = body["searchText"] == "co-op" and body["offset"] < 20
            return {"total": 60, "jobPostings": [self.post(body["offset"], "Quality Co-op" if coop else "Quality Intern")]}
        self.assertEqual([(a["searchText"], a["offset"]) for a in self.pull(answer)[1]],
                         [("intern", 0), ("intern", 20), ("intern", 40), ("co-op", 0), ("co-op", 20)])

    def test_the_intern_job_type_is_asked_for(self):
        def answer(body):
            if body["appliedFacets"]:
                return {"total": 1, "jobPostings": [self.post(7, "Summer Engineering Program")]}
            return {"total": 1, "jobPostings": [self.post(1)], "facets": [
                {"facetParameter": "workerSubType", "values": [
                    {"id": "x", "descriptor": "Co-op/Intern (Fixed Term)"}, {"id": "y", "descriptor": "Regular"}]}]}
        jobs, asked = self.pull(answer)
        self.assertIn({"workerSubType": ["x"]}, [a["appliedFacets"] for a in asked])
        self.assertEqual({j["title"]: j["intern"] for j in jobs},
                         {"Quality Intern": False, "Summer Engineering Program": True})

    def test_places_of_a_posting(self):
        self.assertEqual(details._wd_places({
            "location": "Evendale", "country": {"descriptor": "United States of America"},
            "additionalLocations": ["Lynn, MA", "Evendale"]}),
            ["Evendale, United States of America", "Lynn, MA", "Evendale"])


class Manners(unittest.TestCase):
    """Being told to stop."""

    def setUp(self):
        self.clock = 0.0
        self.host = "https://x.wd1.myworkdayjobs.com/a"
        ats._paces.clear()
        for name, fn in (("monotonic", lambda: self.clock), ("sleep", self.sleep)):
            p = mock.patch.object(ats.time, name, fn)
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(ats._paces.clear)

    def sleep(self, s):
        self.clock += s

    def ask(self, *codes):
        codes = list(codes)

        def urlopen(req, timeout=None, context=None):
            code = codes.pop(0)
            if code == 200:
                r = mock.MagicMock()
                r.__enter__.return_value = r
                r.read.return_value = b"{}"
                return r
            raise urllib.error.HTTPError(req.full_url, code, "", {}, None)
        with mock.patch.object(ats.urllib.request, "urlopen", urlopen):
            out = ats.request_json(self.host, None)
        self.assertEqual(codes, [])
        return out

    def test_waits_then_goes_on(self):
        self.host = "https://api.lever.co/a"
        self.assertEqual(self.ask(429, 429, 200), {})
        self.assertGreaterEqual(self.clock, 25)

    def test_workday_waits_then_goes_on(self):
        self.assertEqual(self.ask(429, 200), {})
        self.assertGreaterEqual(self.clock, ats._WD_HOLDS[0])

    def test_a_workday_server_that_keeps_refusing_is_left_alone(self):
        with self.assertRaises(urllib.error.HTTPError):
            self.ask(429, 429, 429, 429)
        with self.assertRaises(ats.Refused):
            self.ask()          # not even one more request
        self.host = "https://wd5.myworkdaysite.com/a"
        self.assertEqual(self.ask(200), {})         # another server isn't affected

    def drive(self, pace, n, refuse=()):
        """Send n requests one after another, the numbered ones refused."""
        for i in range(n):
            sent = pace.wait()
            pace.refused(sent) if i in refuse else pace.answered(sent)

    def test_requests_to_a_server_are_spaced(self):
        pace = ats._Pace("wd1")
        times = [pace.wait() for _ in range(4)]
        self.assertTrue(all(b - a >= 1 - 1e-6 for a, b in zip(times, times[1:])))

    def test_a_burst_counts_as_one_refusal(self):
        pace = ats._Pace("wd1")
        for sent in [pace.wait() for _ in range(4)]:
            pace.refused(sent)
        self.assertEqual((pace.refusals, pace.refused_count, pace.closed), (1, 4, False))

    def test_full_pace_returns_after_enough_answers(self):
        pace = ats._Pace("wd1")
        self.drive(pace, ats._WD_RECOVER, refuse={0})
        self.assertGreater(pace.gap, pace.full_gap)
        self.drive(pace, 1)
        self.assertEqual((pace.gap, pace.refusals), (pace.full_gap, 0))

    def test_a_refusal_restarts_the_count_and_early_answers_dont_count(self):
        pace = ats._Pace("wd1")
        early = pace.wait()
        self.drive(pace, ats._WD_RECOVER + 5, refuse={0, 30})
        self.assertEqual((pace.refusals, pace.answers), (2, ats._WD_RECOVER + 5 - 31))
        pace.answered(early)
        self.assertEqual(pace.answers, ats._WD_RECOVER + 5 - 31)

    def test_total_wait_is_capped_however_often_it_recovers(self):
        pace = ats._Pace("wd1")
        with self.assertRaises(ats.Refused):
            self.drive(pace, 5000, refuse=set(range(0, 5000, ats._WD_RECOVER + 1)))
        self.assertLessEqual(pace.held, ats._WD_MAX_HELD)


class Turns(unittest.TestCase):
    def test_every_workday_board_gets_its_turn(self):
        boards = [("workday", f"t{i}.wd1/S") for i in range(7)] + [("lever", "x"), ("oracle", "h/CX")]
        polled, seen = {}, []
        for run in range(3):
            now = 10 ** 9 + run * 1800
            todo, waiting = ats.pick(boards, polled, 3, now)
            self.assertIn(("lever", "x"), todo)
            self.assertEqual(("oracle", "h/CX") in todo, run != 1)      # hourly at most
            self.assertEqual(len(todo) + len(waiting), len(boards))
            seen += [c for c in todo if c[0] == "workday"]
            polled.update({ats.tag(*c): now for c in todo})
        self.assertEqual(len(set(seen)), 7)

    def test_skipped_and_failed_boards_are_not_closed(self):
        failed, polled, read = set(), {}, set()
        def fetch(slug, ctx):
            if slug == "bad.wd1/S":
                raise ats.Refused("no")
            return [{"id": "1"}]
        boards = [("workday", "ok.wd1/S"), ("workday", "bad.wd1/S"), ("workday", "later.wd1/S")]
        with mock.patch.dict(ats._FETCHERS, workday=fetch), contextlib.redirect_stdout(io.StringIO()), \
                contextlib.redirect_stderr(io.StringIO()):
            jobs = ats.fetch_ats(None, boards, failed, polled, read, workday=2)
        self.assertEqual(failed, {"wd-bad-", "wd-later-", "no answer workday/bad.wd1/S"})
        self.assertEqual((set(polled), read), ({"workday/ok.wd1/S", "refused/wd1"}, {"workday/ok.wd1/S"}))
        self.assertEqual([j["_board"] for j in jobs], ["workday/ok.wd1/S"])


    def test_a_provider_that_said_stop_is_left_alone_for_an_hour(self):
        boards, polled = [("workday", "a.wd1/S"), ("lever", "x")], {"refused/wd1": 10 ** 9}
        for minutes, todo in ((15, boards[1:]), (45, boards[1:]), (61, boards)):
            self.assertEqual(ats.pick(boards, polled, 9, 10 ** 9 + minutes * 60)[0], todo)

    def test_a_resting_server_gives_its_turns_to_the_others(self):
        boards = [("workday", "a.wd1/S"), ("workday", "b.wd5/S"), ("workday", "c.wd5/S")]
        polled = {"refused/wd1": 10 ** 9, "workday/b.wd5/S": 5, "workday/c.wd5/S": 6}
        self.assertEqual(ats.pick(boards, polled, 1, 10 ** 9 + 900)[0], [boards[1]])


class OtherSources(unittest.TestCase):
    def test_oracle(self):
        page = {"items": [{"TotalJobsCount": 1, "requisitionList": [{
            "Id": "77", "Title": "Quality Engineer Intern", "PostedDate": "2026-12-01",
            "PrimaryLocation": "Boise, ID, United States", "secondaryLocations": [{"Name": "Lynn, MA, United States"}]}]}]}
        with mock.patch.object(ats, "_get", lambda url, ctx: page):
            [j] = ats._oracle("x.fa.us2.oraclecloud.com/CX_1", None)
        self.assertEqual((j["id"], j["locations"]), ("or-x.fa.us2-77", ["Boise, ID, United States", "Lynn, MA, United States"]))
        self.assertEqual(ats.board_for_link(j["url"]), ("oracle", "x.fa.us2.oraclecloud.com/CX_1"))

    def test_coawp(self):
        [j] = coawp.parse([{"id": "a", "company": "Acme", "title": "Mechanical Engineering, Intern", "terms": ["Summer 2027"],
                            "locations": ["Boise, ID"], "posted": "2026-12-01", "apply_url": "https://x.test"}, {"id": "b"}])
        self.assertEqual((j["id"], j["title"], j["date_posted"]), ("cw-a", "Mechanical Engineering Intern", 1796083200))
        with self.assertRaises(ValueError):
            coawp.parse([])


if __name__ == "__main__":
    unittest.main()
