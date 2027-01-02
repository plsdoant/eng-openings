# Eng Openings

Watches for US mechanical, design and manufacturing engineering internships and
co-ops, posts new ones to Discord, and shows them on a website where you can
pass on them, save them and track applications.

- `job_bot.py`: one run polls every source, filters, removes duplicates, posts, and updates the website's data.
- `web/`: the Next.js site: a conveyor belt of jobs, newest at the top, and a tracker.
- `supabase/`: the database schema and the script that names the owner.

## Run it locally

No accounts, keys or Python packages needed. If Python can't verify
certificates on a Mac, run `pip3 install certifi`.

```bash
python3 job_bot.py --export --workday 0   # writes data/jobs.json, posts nothing
cd web && npm ci && npm run dev           # then open http://localhost:3000/browse
```

`/browse` keeps what you do in the browser. `/` is read-only until Supabase is
set up. To try the signed-in site with fake data, run
`node dev/mock.mjs` in `web/` and follow the note at the top of that file.

| Command | What it does |
|---|---|
| `python3 job_bot.py` | A normal run. Posts to `WEBHOOK_URL` |
| `--dry-run` | Prints what it would post, remembers nothing |
| `--export` | Updates the website's data only |
| `--details` | Like `--export`, and reads every posting for pay, skills and citizenship rules |
| `--workday N` | Reads N Workday boards instead of 13 |
| `--test 3` | Posts the 3 newest matches to check the formatting |
| `--suggest-boards --dry-run` | Lists boards the feeds link to that aren't polled |
| `python3 -m unittest discover -s tests` | The tests. No network |
| `node dev/import.test.mjs` in `web/` | Checks the CSV and Google Sheet import. No network |

## Change what it finds

- **Titles and groups of roles:** `words.json`, and nowhere else. The notes at the top explain it.
- **Companies:** one file each in `boards/`. Delete a file to stop polling that company.
- **Days shown on the site:** `SITE_DAYS`, 60 by default. Online, set it as a repository variable on GitHub (Settings, Secrets and variables, Actions, Variables). Locally, in the environment.
- **Days a job can alert:** `ALERT_DAYS`, 14.

Try a title: `python3 filters.py "Process Engineer Co-op" "Boise, ID"`

## How it behaves

- **First look.** The first run, and the first time any board is read, remembers the open jobs without posting them.
- **Alerts.** A job is remembered as soon as Discord confirms it. If Discord is down, the job waits for the next run, and the run exits with an error so it gets noticed.
- **Same title, different plant.** These are separate jobs, and so are two posting numbers. The same job from two sources is merged.
- **One job, one record.** A job keeps its id and its first posting date for good. When a source lists it again under a new id, a new date or a reworded title, it stays the same job: no second alert, no jump to the top, and what you passed on or applied to still holds. Its details then say "Reposted". This needs `002_job_records.sql`; until that has run, the log says "job records are off". Without Supabase, the bot only remembers the jobs it currently lists.
- **Next season.** Jobs are remembered with their season and forgotten after 270 days, so next year's opening alerts again.
- **Closed jobs.** A job closes when its source was read three times in a row and didn't list it, or at once if the source says it closed. A board that fails to answer changes nothing. Jobright shows only its newest 100, so its jobs stay until they are too old.
- **Old jobs.** In Supabase, a closed job is deleted 90 days after it was last listed, unless you applied to it, saved it or passed on it. It still won't alert again: that memory is separate.
- **"3 Locations".** The bot asks the posting. Until that works, the job is kept with the first place in its link or with no location, unless that place is abroad.

## The simple view

"Simple view" in the site's header swaps the conveyor belt for a plain list, with the same jobs, filters and keys. "Belt view" goes back. Each browser remembers its own choice. On narrow windows, Sign out is at the foot of Import.

## Sources

- [Simplify](https://github.com/SimplifyJobs/Summer2027-Internships) and [Jobright](https://github.com/jobright-ai/2026-Engineer-Internship). Neither repo states a licence.
- [coawp.com](https://coawp.com), CC BY 4.0. The credit in the site's footer is required.
- Company boards on Greenhouse, Lever, Ashby, SmartRecruiters, Workday and Oracle.

**Workday** limits how often it can be asked. The bot reads 13 boards a run in
turn, about 50 an hour. Each Workday server (`wd1`, `wd5`, ...) has its own
limit, so each is asked at most once a second. After a refusal the bot leaves
that server alone for 15 seconds or more, then goes on more slowly until it has
had 50 answers in a row. If it keeps refusing, or has been waited for two
minutes in all, the bot leaves that server alone for an hour and the others
carry on. It does not try to get around refusals. Each run's log lists the time,
requests and refusals per server.

**Oracle** boards are read through the public address their career sites use, at
most hourly. Oracle's and the employers' terms have not been reviewed.

`board_queue.json` holds 205 Workday boards nobody has checked. The Friday
workflow tries a few at a time and opens a pull request for each that works.

## Put it online

Nothing here has been deployed yet.

1. **Supabase:** create a new project. In the SQL Editor run `supabase/migrations/001_initial_schema.sql`, then `supabase/migrations/002_job_records.sql`, then `supabase/set_owner.sql` with your email in it. Keep email confirmation on. Under Authentication, Users, add yourself with a password: that is how you sign in. The email option works too, with a link that opens in the browser you asked from.
2. **GitHub secrets:** `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (the workflow stops without them), `WEBHOOK_URL`, and optionally `WEBHOOK_URL_ATS` for a separate company-board channel.
3. **cron-job.org:** trigger the `job watch` workflow every 15 minutes. `backup.yml` also starts it every 4 hours, in case that service stops.
4. **Pull requests:** allow GitHub Actions to create them, in the repository's Actions settings.
5. **Vercel:** set the root directory to `web`, keep "Include files outside the root directory" on, and add the names in `web/.env.example`. The Google and GitHub buttons on the login page stay hidden until `NEXT_PUBLIC_OAUTH_PROVIDERS` names them (`google`, `github` or `google,github`). Set the provider up in Supabase first.

**GitHub's 60 days.** In a public repository, GitHub
[turns off scheduled workflows](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows)
after 60 days without activity, and a workflow that is off can't be started any
other way. The rule names only scheduled workflows, so `jobwatch.yml` has no
schedule and needs no keepalive. The backup and the Friday board search can be
turned off. To turn one back on: `gh workflow enable backup.yml`.

**Supabase's 5 GB of downloads.** The bot asks for what it needs instead of
downloading whole tables: an estimated 0.5 GB a month at 640 open jobs and 1 GB
at 1,500, before opening the website. The allowance is shared by every project
in the same Supabase organization.
