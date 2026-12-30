"""Duplicates, seasons, what's remembered, Discord, and the export. No network."""

import contextlib
import io
import json
import sys
import tempfile
import time
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import job_bot  # noqa: E402

DEC_2026, DEC_2027 = 1796083200, 1827619200      # 1 December, both years


def job(title="Manufacturing Engineering Intern", place="Moline, IL", n=None, source="ats:deere",
        company="John Deere", posted=DEC_2026, **more):
    url = f"https://job-boards.greenhouse.io/deere/jobs/{n}" if n else f"https://example.test/{title}/{place}"
    return {"id": more.pop("id", f"{source}-{n or place}"), "company_name": company, "title": title,
            "locations": [place] if isinstance(place, str) else place, "url": url,
            "date_posted": posted, "terms": more.pop("terms", []), "active": True,
            "is_visible": True, "source": source, **more}


def feed(**kw):
    return job(source="jobright", **kw)


def remembered(jobs):
    return set().union(*map(job_bot.seen_keys, jobs))


def is_new(j, keys):
    return not job_bot.lookup_keys(j) & keys


class Duplicates(unittest.TestCase):
    def kept(self, *jobs):
        return len(job_bot.drop_cross_source_dupes(list(jobs)))

    def test_same_title_at_different_plants(self):
        self.assertEqual(self.kept(job(n=1), job(n=2, place="Waterloo, IA"), job(n=3, place="Decatur, IL")), 3)
        self.assertEqual(self.kept(feed(place="Moline, IL"), feed(place="Decatur, IL")), 2)
        self.assertEqual(self.kept(job(n=1, place="Moline, IL"), feed(place="Decatur, IL")), 2)

    def test_two_numbers_are_two_jobs_even_at_one_plant(self):
        self.assertEqual(self.kept(job(n=1), job(n=2)), 2)
        self.assertEqual(self.kept(job(n=1), job(n=2), feed()), 2)

    def test_a_feed_copy_merges_and_the_board_wins(self):
        out = job_bot.drop_cross_source_dupes([
            feed(company="John Deere Inc.", title="Manufacturing Engineering Internship - Summer 2027"), job(n=1)])
        self.assertEqual([j["source"] for j in out], ["ats:deere"])

    def test_same_number_from_two_sources(self):
        a = job(n=1, title="Mfg Eng Intern - Moline", source="Simplify", terms=["Summer 2027"])
        out = job_bot.drop_cross_source_dupes([a, job(n=1)])
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["terms"], ["Summer 2027"])

    def test_posting_numbers(self):
        wd = "https://ge.wd5.myworkdayjobs.com/en-US/Site/job/Evendale/Quality-Intern_R5045059"
        self.assertEqual(job_bot.posting_id(wd), "wd:ge:r5045059")
        self.assertEqual(job_bot.posting_id(wd + "-2"), "wd:ge:r5045059")
        self.assertNotEqual(job_bot.posting_id(wd.replace("R5045059", "REQ-26-45")),
                            job_bot.posting_id(wd.replace("R5045059", "REQ-26-46")))
        self.assertEqual(job_bot.posting_id("https://careers-x.icims.com/jobs/123/a/job"), "ic:careers-x:123")
        self.assertIsNone(job_bot.posting_id("https://example.test/jobs"))


class Remembering(unittest.TestCase):
    def test_a_second_plant_later_still_alerts(self):
        keys = remembered([job(n=1)])
        self.assertFalse(is_new(job(n=1), keys))
        self.assertTrue(is_new(job(n=2, place="Waterloo, IA"), keys))
        self.assertTrue(is_new(job(n=2), keys))
        self.assertTrue(is_new(feed(place="Waterloo, IA"), keys))

    def test_the_same_job_from_another_source_does_not(self):
        self.assertFalse(is_new(feed(), remembered([job(n=1)])))
        self.assertFalse(is_new(job(n=1), remembered([feed()])))

    def test_a_merged_copy_does_not_silence_the_next_number(self):
        merged = job_bot.drop_cross_source_dupes([job(n=1), feed()])
        self.assertEqual(len(merged), 1)
        self.assertTrue(is_new(job(n=2), remembered(merged)))
        self.assertFalse(is_new(feed(), remembered(merged)))

    def test_next_season_alerts(self):
        keys = remembered([job(n=1), feed(place="Waterloo, IA")])
        self.assertTrue(is_new(job(n=9, posted=DEC_2027), keys))
        self.assertTrue(is_new(feed(place="Waterloo, IA", posted=DEC_2027, id="jr-next-year"), keys))

    def test_season(self):
        s = lambda title, posted=DEC_2026, terms=(): job_bot.season(job(title, posted=posted, terms=list(terms)))
        self.assertEqual(s("ME Intern - Summer 2027"), "2027")
        self.assertEqual(s("ME Intern"), "2027")
        self.assertEqual(s("ME Intern", terms=["Summer 2027"]), "2027")
        self.assertEqual(s("ME Co-op, Fall 2027"), "2027-fall")
        self.assertEqual(s("ME Intern", posted=DEC_2026 + 90 * 86400), "2027")
        self.assertEqual(s("ME Intern", posted=DEC_2027), "2028")

    def test_old_keys_expire(self):
        with tempfile.TemporaryDirectory() as d, \
                mock.patch.object(job_bot, "STATE_FILE", Path(d) / "seen.json"), \
                mock.patch.object(job_bot.supabase_sync, "enabled", return_value=False):
            now = int(time.time())
            job_bot.STATE_FILE.write_text(json.dumps(
                {"seen": {"old": now - 300 * 86400, "recent": now - 86400}}))
            self.assertEqual(set(job_bot.Seen().keys), {"recent"})


class FakeDiscord:
    """Stands in for urlopen: replies in turn, and keeps what it accepted."""

    def __init__(self, *replies):
        self.replies, self.accepted, self.calls = list(replies), [], 0

    def __call__(self, req, timeout=None, context=None):
        self.calls += 1
        reply = self.replies.pop(0) if self.replies else 200
        if callable(reply):
            reply = reply(json.loads(req.data))
        if isinstance(reply, Exception):
            raise reply
        if reply == 200:
            self.accepted.append(json.loads(req.data))
            r = mock.MagicMock(status=200)
            r.__enter__.return_value = r
            return r
        code, body = reply if isinstance(reply, tuple) else (reply, {})
        raise urllib.error.HTTPError(req.full_url, code, "", {}, io.BytesIO(json.dumps(body).encode()))


class Discord(unittest.TestCase):
    def run_dispatch(self, discord, jobs, hook="https://discord.test/hook"):
        sent, waits = [], []
        with mock.patch.object(job_bot.urllib.request, "urlopen", discord), \
                mock.patch.object(job_bot, "WEBHOOK_URL", hook), \
                mock.patch.object(job_bot, "WEBHOOK_URL_ATS", ""), \
                contextlib.redirect_stderr(io.StringIO()):
            missed, problems = job_bot.dispatch(jobs, sent.extend, waits.append)
        self.assertEqual(sorted(j["id"] for j in sent + missed), sorted(j["id"] for j in jobs))
        return sent, missed, problems, waits

    def jobs(self, n):
        return [job(n=i) for i in range(n)]

    def test_all_well(self):
        d = FakeDiscord()
        sent, missed, _, _ = self.run_dispatch(d, self.jobs(12))
        self.assertEqual((len(sent), len(missed), len(d.accepted)), (12, 0, 2))

    def test_rate_limit_waits_as_told_and_repeats_nothing(self):
        d = FakeDiscord((429, {"retry_after": 7}))
        sent, _, _, waits = self.run_dispatch(d, self.jobs(3))
        self.assertEqual((len(sent), len(d.accepted)), (3, 1))
        self.assertIn(7.5, waits)

    def test_outage_keeps_the_rest_for_next_time(self):
        d = FakeDiscord(200, 500, 500, 500)
        sent, missed, _, _ = self.run_dispatch(d, self.jobs(25))
        self.assertEqual((len(sent), len(missed)), (10, 15))

    def test_no_answer_is_not_sent_twice_in_a_run(self):
        d = FakeDiscord(TimeoutError())
        sent, missed, _, _ = self.run_dispatch(d, self.jobs(2))
        self.assertEqual((len(sent), len(missed), d.calls), (0, 2, 1))

    def test_one_bad_job_does_not_hold_back_the_others(self):
        picky = lambda body: (400, {}) if any(
            e["title"] == "Bad" for e in body.get("embeds", [])) else 200
        d = FakeDiscord(*[picky] * 20)
        sent, missed, _, _ = self.run_dispatch(d, self.jobs(3) + [job("Bad", n=77)])
        self.assertEqual((len(sent), len(missed)), (4, 0))   # "Bad" went as plain text

    def test_deleted_or_missing_webhook(self):
        sent, missed, problems, _ = self.run_dispatch(FakeDiscord(404), self.jobs(2))
        self.assertEqual((len(sent), len(missed), len(problems)), (0, 2, 1))
        sent, missed, problems, _ = self.run_dispatch(FakeDiscord(), self.jobs(2), hook="")
        self.assertEqual((len(sent), len(missed), len(problems)), (0, 2, 1))


class WholeRun(unittest.TestCase):
    """main(), with the network replaced by lists."""

    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.dir = Path(d.name)
        self.listed, self.failed, self.discord = [], set(), FakeDiscord()
        now = int(time.time())

        def fetch_all(failed, boards, read, workday):
            failed |= self.failed
            read.update({"feed/x"} | {j["_board"] for j in self.listed if "_board" in j})
            return [{"_board": "feed/x", **j, "date_posted": now - 86400 * j.get("age", 0) - 3600}
                    for j in self.listed]
        for target, name, value in (
                (job_bot, "STATE_FILE", self.dir / "seen.json"), (job_bot, "SITE_FILE", self.dir / "data/jobs.json"),
                (job_bot.details, "DETAILS_FILE", self.dir / "details.json"), (job_bot, "fetch_all", fetch_all),
                (job_bot.details, "update", lambda *a, cache=None, **k: cache or {}),
                (job_bot, "post_status", lambda *a: None), (job_bot.time, "sleep", lambda s: None),
                (job_bot, "WEBHOOK_URL", "https://discord.test/hook"), (job_bot, "WEBHOOK_URL_ATS", ""),
                (job_bot.supabase_sync, "enabled", lambda: False)):
            p = mock.patch.object(target, name, value)
            p.start()
            self.addCleanup(p.stop)

    def run_bot(self, *args, discord=None):
        self.discord = discord or FakeDiscord()
        out = io.StringIO()
        with mock.patch.object(job_bot.urllib.request, "urlopen", self.discord), \
                mock.patch.object(sys, "argv", ["job_bot.py", *args]), \
                mock.patch.object(job_bot, "Path", Path), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = job_bot.main()
        return code, [e["title"] for m in self.discord.accepted for e in m["embeds"]]

    def site(self):
        return json.loads((self.dir / "data/jobs.json").read_text())["jobs"]

    def relative(self):
        return mock.patch.object(job_bot, "__file__", str(self.dir / "job_bot.py"))

    def test_first_run_then_new_then_failure_then_recovery(self):
        with self.relative():
            self.listed = [job(n=1)]
            self.assertEqual(self.run_bot(), (0, []))                       # remembers, posts nothing
            self.listed.append(job("Quality Engineer Intern", n=2))
            code, posted = self.run_bot(discord=FakeDiscord(500, 500, 500))
            self.assertEqual((code, posted), (1, []))                       # down: nothing lost
            self.assertEqual(self.run_bot(), (0, ["Quality Engineer Intern"]))
            self.assertEqual(self.run_bot(), (0, []))                       # and nothing repeated

    def test_a_crash_after_posting_does_not_repeat(self):
        with self.relative():
            self.listed = [job(n=1)]
            self.run_bot()
            self.listed.append(job("Quality Engineer Intern", n=2))
            with mock.patch.object(job_bot, "export_site", side_effect=RuntimeError("database down")):
                with self.assertRaises(RuntimeError):
                    self.run_bot()
            self.assertEqual(len(self.discord.accepted), 1)
            self.assertEqual(self.run_bot(), (0, []))

    def test_a_silent_source_keeps_its_jobs_open(self):
        with self.relative():
            self.listed = [job(n=1, id="gh-deere-1"), job("CAD Intern", n=2, id="gh-other-2")]
            self.run_bot()
            self.listed, self.failed = [], {"gh-deere-"}
            self.run_bot()
            self.assertEqual([j["id"] for j in self.site()], ["gh-deere-1"])

    def test_first_look_at_a_board_and_old_jobs_do_not_alert(self):
        with self.relative():
            self.listed = [job(n=1)]
            self.run_bot()
            self.listed += [job("CAD Intern", n=2, _board="b"), job("Tooling Intern", n=3, age=20)]
            self.assertEqual(self.run_bot(), (0, []))
            self.assertEqual(len(self.site()), 3)                           # but they are shown
            self.listed.append(job("Welding Intern", n=4, _board="b"))
            self.assertEqual(self.run_bot(), (0, ["Welding Intern"]))

    def test_every_board_is_counted_once(self):
        boards = [("lever", "a"), ("lever", "b"), ("workday", "c.wd1/S"), ("workday", "d.wd1/S")]
        with self.relative(), mock.patch.object(job_bot.ats, "COMPANIES", boards):
            self.listed = [job(n=1, _board="lever/a")]
            self.failed = {"lv-b-", "no answer lever/b", "wd-c-", "wd-d-"}
            self.run_bot()
        scanned = json.loads((self.dir / "data/jobs.json").read_text())["scanned"]
        self.assertEqual([scanned[k] for k in ("boards", "answered", "unanswered", "waiting")], [4, 1, 1, 2])

    def test_what_a_missing_listing_means(self):
        may = lambda source, *ids, failed=(), ended=(): job_bot._may_be_open(
            {"id": ids[0], "source": source, "seen_keys": list(ids)}, set(failed), set(ended))
        self.assertTrue(may("jobright", "jr-1"))                            # the table is only so long
        self.assertFalse(may("jobright", "jr-1", "abc", ended=["abc"]))     # Simplify says it closed
        self.assertFalse(may("coawp", "cw-1"))
        self.assertTrue(may("coawp", "cw-1", failed=["coawp"]))
        self.assertFalse(may("ats", "jr-1", "wd-acme-R1"))                  # the board was read
        self.assertTrue(may("ats", "jr-1", "wd-acme-R1", failed=["wd-acme-"]))

    def test_places_that_cannot_be_read_yet(self):
        url = "https://acme.wd1.myworkdayjobs.com/en-US/Site/job/{}/Quality-Engineer-Intern_R{}"
        jobs = [job("Quality Engineer Intern", "2 Locations", id=f"wd-acme-R{i}", url=url.format(p, i))
                for i, p in enumerate(("Boise-ID", "Building-7", "Munich-Germany"))]
        with contextlib.redirect_stdout(io.StringIO()):
            out, _ = job_bot.find_places(jobs, {})
        self.assertEqual([j["locations"] for j in out], [["Boise ID"], [], ["2 Locations"]])
        self.assertEqual([bool(j.get("_unplaced")) for j in out], [False, True, False])

    def test_a_job_keeps_its_id_when_the_board_copy_appears(self):
        with self.relative():
            self.listed = [feed(id="jr-abc")]
            self.run_bot()
            self.listed = [feed(id="jr-abc"), job(n=5, id="gh-deere-5")]
            self.run_bot()
            [only] = self.site()
            self.assertEqual((only["id"], only["source"]), ("jr-abc", "ats"))
            self.listed = [job(n=5, id="gh-deere-5")]                       # the feed drops it
            self.run_bot()
            self.assertEqual([j["id"] for j in self.site()], ["jr-abc"])

    def test_no_two_listings_get_one_id(self):
        known = {"jr-a": ("jr-a", 5), "dn:x": ("jr-a", 5)}
        hits = [{"id": "gh-1", "_lookup": {"gh-1", "dn:x"}}, {"id": "jr-a", "_lookup": {"jr-a"}},
                {"id": "gh-2", "_lookup": {"gh-2", "dn:x"}}]
        self.assertEqual([jid for _, jid, _ in job_bot._keep_ids(hits, known)], ["gh-1", "jr-a", "gh-2"])
        self.assertEqual([jid for _, jid, _ in job_bot._keep_ids(hits[::2], known)], ["jr-a", "gh-2"])


if __name__ == "__main__":
    unittest.main()
