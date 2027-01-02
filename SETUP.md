# Putting Eng Openings online

Do the steps in order. Allow about 90 minutes, some of it waiting. Everything fits in free plans.

**Keep keys private.** Never paste one into a chat (including with Claude), a file in this folder, an issue or a commit. Paste them only where a step says to. Keep a copy in a password manager.

Words in CAPITALS, such as `YOUR-GITHUB-NAME`, are placeholders. Dashboards change, so a button may have moved or have a slightly different name. Checked against the official docs on 29 December 2026.

## Accounts

You probably have all of these from data-openings.

| Account | What it does here |
|---|---|
| GitHub | Holds the code and runs the bot |
| Supabase | Database and sign-in. **A new project**, not the data-openings one |
| Discord | Receives the alerts. You need Manage Webhooks on the server |
| Vercel | Runs the website |
| cron-job.org | Starts the bot every 15 minutes |

## Every key and setting

| Name | Where to get it | Where it goes | Secret? |
|---|---|---|---|
| `SUPABASE_URL` | Supabase project URL (step 1) | GitHub secret | No, but store it as one |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase **secret key** named `github` | GitHub secret | **Yes** |
| `WEBHOOK_URL` | Discord (step 2) | GitHub secret | **Yes** |
| `WEBHOOK_URL_ATS` | Discord, second channel. Optional | GitHub secret | **Yes** |
| `NEXT_PUBLIC_SUPABASE_URL` | The same project URL | Vercel | No |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase **publishable key** | Vercel | No |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase **secret key** named `vercel` | Vercel | **Yes** |
| `ALLOWED_USER_EMAIL` | The email you will sign in with | Vercel | Private |
| `AGENT_API_KEY` | You make it up. Optional | Vercel | **Yes** |
| `NEXT_PUBLIC_OAUTH_PROVIDERS` | You type it: `google`, `github` or both. Optional (step 5) | Vercel | No |
| `SITE_DAYS` | You choose a number. Optional, 60 without it | GitHub **variable** | No |
| GitHub token | GitHub (step 6) | cron-job.org only | **Yes** |

The code uses Supabase's old names. **`ANON_KEY` means the publishable key (`sb_publishable_...`) and `SERVICE_ROLE_KEY` means a secret key (`sb_secret_...`).** Don't use the "legacy" `anon` and `service_role` keys: Supabase is retiring them.

---

## 1. Supabase

The database must exist before the bot first runs.

### Create the project

1. Go to <https://supabase.com/dashboard> and click **New project**. The free plan allows 2 active projects, and data-openings is one.
2. Name it `eng-openings`, generate a database password and save it in your password manager. Nothing in this project asks for it. Pick a region near you.
3. Leave the **Data API** on. "Automatically expose new tables" can be off, because the script below grants what is needed.
4. Create it and wait until it is ready.

### Create the tables

1. Copy the schema:

   ```bash
   pbcopy < ~/Code/eng-openings/supabase/migrations/001_initial_schema.sql
   ```

2. In Supabase, open **SQL Editor**, start a new query, paste and click **Run**. If it warns about destructive operations, continue: this project is empty. **Check that the project name at the top is `eng-openings`.**

**It worked if** it says "Success. No rows returned" and **Table Editor** lists 9 tables, including `jobs` and `workspace_owner`.
**If not,** copy the whole file again and rerun it. Running it twice is safe.

3. Do the same with the second file, in another new query. It lets the bot keep one record for each job:

   ```bash
   pbcopy < ~/Code/eng-openings/supabase/migrations/002_job_records.sql
   ```

If you ever rerun the first file, rerun this one after it.

### Make yourself the owner

1. Copy the owner script:

   ```bash
   pbcopy < ~/Code/eng-openings/supabase/set_owner.sql
   ```

2. Paste it into another new query. **In the browser, not in the file,** replace `CHANGE_ME` with your email, keeping the quotes. The file will be public. Click **Run**.

**It worked if** `workspace_owner` in the Table Editor has one row with your email.
**If it says** "Put your email in owner_email first", `CHANGE_ME` is still there or the address has a typo.

### Create your sign-in

You sign in with a password. Signing in by email also works, but Supabase's own email service sends only 2 messages an hour.

1. Open **Authentication > Users**, then **Add user > Create new user**.
2. Enter the same email and a new, strong password. Tick **Auto Confirm User**. Create it.
3. Open **Authentication > Sign In / Providers**. Turn **Allow new users to sign up** off and save. Leave **Confirm email** on under Email.

**It worked if** your email is listed under Users.

### Collect the keys

1. Click **Connect** at the top and copy the project URL: `https://YOUR-PROJECT-REF.supabase.co`.
2. Open **Settings > API Keys**. Copy the **publishable key**.
3. Create two **secret keys**, named `github` and `vercel`. With two, you can replace one without breaking the other.

Put all four values in your password manager.

## 2. Discord

1. Create a text channel, such as `#eng-openings`. Don't use a forum channel.
2. Open **Edit Channel** (the gear) **> Integrations > Webhooks**. Create a webhook, name it, and click **Copy Webhook URL**.
3. Optional: do the same in a second channel for jobs found directly on company boards. That one is `WEBHOOK_URL_ATS`. Without it, everything goes to the first channel.

Test it with three sample jobs. The first command waits for you to paste, and shows nothing as you do. Press Enter after pasting.

```bash
cd ~/Code/eng-openings
read -rs "WEBHOOK_URL?Paste the webhook URL: " && export WEBHOOK_URL
```

```bash
python3 job_bot.py --test 3 --workday 0
```

```bash
unset WEBHOOK_URL
```

**It worked if** three jobs appear in Discord. This takes a few minutes and remembers nothing.
**If you see** `WEBHOOK_URL is not set`, repeat the first command. For a certificate error, run `pip3 install certifi`. If Discord refuses the message, copy the URL again.

**Don't run `python3 job_bot.py` without `--test`, `--export` or `--dry-run` on your Mac.** That is a real run with its own separate memory, so it can post jobs the online bot also posts.

`--dry-run` shows 0 jobs to post on a fresh copy. That is correct: the first look at any source is always silent.

## 3. GitHub

Make the repository **public**. Public repositories run Actions free. A private one gets about 2,000 free minutes a month, and a run every 15 minutes needs several times that.

### Prepare the folder

```bash
cd ~/Code/eng-openings
git init -b main
```

The branch must be called `main`, because the workflows name it. The working notes in `notes/` and `design/` stay on your Mac: `.gitignore` already leaves them out.

Your name and email are public in every commit. At <https://github.com/settings/emails>, copy your `noreply` address and use it here:

```bash
git config user.name "YOUR-GITHUB-NAME"
git config user.email "YOUR-NOREPLY-ADDRESS"
```

```bash
git add -A
git ls-files | grep -E '(^|/)\.env|^notes/|^design/|seen\.json|details\.json'
git grep --cached -lE 'sb_secret_[A-Za-z0-9]{10}|api/webhooks/[0-9]|github_pat_[A-Za-z0-9]{10}'
```

**It worked if** the only line printed is `web/.env.example`, which has names and no values. **If anything else appears, stop** and remove it before going on.

```bash
git commit -m "Eng Openings"
```

### Create the repository, without pushing yet

```bash
gh auth login
```

Choose GitHub.com, HTTPS, yes to Git credentials, and the web browser. Skip this if you are already signed in.

```bash
gh repo create eng-openings --public --source=. --remote=origin
```

### Add the secrets before the code

The bot stops with an error if the two Supabase secrets are missing. Adding them first means no run can start without them. Each command asks for the value and hides what you paste.

```bash
gh secret set SUPABASE_URL
```

```bash
gh secret set SUPABASE_SERVICE_ROLE_KEY
```

```bash
gh secret set WEBHOOK_URL
```

Only if you made the second channel:

```bash
gh secret set WEBHOOK_URL_ATS
```

```bash
gh secret list
```

**It worked if** the list shows 3 names, or 4. For `SUPABASE_SERVICE_ROLE_KEY`, use the secret key named `github`.

### Push

```bash
git push -u origin main
```

**It worked if** the code is on GitHub and the **Actions** tab lists `job watch`, `backup schedule` and `find boards`.
**If it is refused** with a message about `workflow` scope, run `gh auth refresh -s workflow` and push again.

### Allow the weekly pull requests

In the repository, open **Settings > Actions > General**. Under **Workflow permissions**, tick **Allow GitHub Actions to create and approve pull requests** and save. Leave the read-only default alone: each workflow asks for what it needs.

On Fridays, `find boards` offers new companies as pull requests. Merge one to add the company, close it to decline. You can skip this setting, but that workflow will then fail each time it finds a company.

## 4. The safe first run

The first run remembers every open job without posting any. Expect only one or two status messages in Discord.

```bash
gh workflow run jobwatch.yml --ref main
```

Wait ten seconds, then pick the run from the list:

```bash
gh run watch
```

It may take 5 to 20 minutes. The workflow stops itself at 25.

**It worked if** all of these are true:

- The run is green.
- The log for the step "Poll for new listings" says `0 of them to post` and `synced ... active jobs to Supabase`.
- The `jobs` table in Supabase has hundreds of rows.

| If you see | Do this |
|---|---|
| `Supabase ... HTTP 401` | Set `SUPABASE_SERVICE_ROLE_KEY` again, with the secret key and not the publishable one |
| `Add the secrets SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY` | One is missing or misspelled. Check `gh secret list` |
| `HTTP 404`, or a table or function it could not find | Check `SUPABASE_URL`, then run the whole schema file again in this project |
| `WARN` about a few boards | Normal. Some boards fail or limit requests on any run |

Run it a second time the same way. Now it may post a few truly new jobs. Workday companies are read 13 boards at a time, so they fill in over about 16 runs, also silently. That is about 4 hours once the schedule is on.

## 5. Vercel

1. Go to <https://vercel.com/new> and import `eng-openings`. If it isn't listed, let Vercel's GitHub app see the repository.
2. Set **Root Directory** to `web`. The framework should say Next.js. Leave the build commands alone.
3. Open **Environment Variables** and add these, for **Production** only:

   | Name | Value |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | Project URL |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Publishable key |
   | `SUPABASE_SERVICE_ROLE_KEY` | Secret key named `vercel` |
   | `ALLOWED_USER_EMAIL` | Same email as in `set_owner.sql` |
   | `AGENT_API_KEY` | Optional, see below |
   | `NEXT_PUBLIC_OAUTH_PROVIDERS` | Optional, see below. Leave it out for now |

   **Never put a secret key in a name that starts with `NEXT_PUBLIC_`.** Those are sent to every visitor.
4. Click **Deploy**, then open the site and note its address: `https://YOUR-SITE.vercel.app`.

If the build can't find `words.json`, open **Settings > Build and Deployment > Root Directory**, turn on **Include files outside the root directory in the Build Step**, and redeploy.

### Tell Supabase the address

In Supabase, open **Authentication > URL Configuration**:

- **Site URL:** `https://YOUR-SITE.vercel.app`
- **Redirect URLs:** add `https://YOUR-SITE.vercel.app/auth/callback`

### Sign in

Open `https://YOUR-SITE.vercel.app/login` and sign in with the email and password from step 1.

**It worked if** you see the belt of jobs, and a job you pass on is still passed after a refresh.

| If you see | Do this |
|---|---|
| "Signing in isn't set up yet" | A `NEXT_PUBLIC_` value is missing. Add it and redeploy |
| "This workspace is locked to its owner's account" | `ALLOWED_USER_EMAIL` is missing or different. Fix it and redeploy |
| "This email isn't set as the owner in the database yet" | Run `set_owner.sql` again with this email |
| "Invalid login credentials" | Check the user under Authentication > Users |

Changes to variables only apply after a redeploy: **Deployments**, the menu on the newest one, **Redeploy**.

### Optional, skip any of these

- **`AGENT_API_KEY`** lets a scheduled Claude task update your tracker from your mailbox. Make one with the command below. The site's import page has the prompt to use. Without the key, that API refuses everyone.

  ```bash
  openssl rand -hex 24 | pbcopy
  ```

- **Visitor counts.** Open **Analytics** in the Vercel project and enable Web Analytics.
- **"Sign in by email instead".** This works without more setup if your owner email belongs to a member of your Supabase organization. Supabase's own service sends to nobody else. Open the link in the browser you asked from.
- **Bringing in old applications.** The site can import a CSV file or a Google Sheet. It must have columns named `Company` and `Role`. A sheet must be shared as "Anyone with the link can view", so prefer the CSV file if it is private.
- **Google or GitHub sign-in.** The login page hides both until you turn them on. In Supabase, open **Authentication > Sign In / Providers**, open the provider and copy its callback URL. Then:
  - GitHub: **Settings > Developer settings > OAuth Apps**, register an app with your site as the homepage and that callback URL. Generate a client secret.
  - Google: in the Google Cloud console, open **Google Auth Platform**, set up the audience and the `openid` scope, then **Clients**, and create a **Web application** client. Your site is the JavaScript origin and the callback URL is the redirect URI.
  - Paste the client ID and secret into Supabase, enable the provider and save. The account must use your owner email.
  - Last, in Vercel, set `NEXT_PUBLIC_OAUTH_PROVIDERS` to `google`, `github` or `google,github`, and **redeploy**. The buttons appear only after that.

## 6. Turn on the 15-minute schedule

cron-job.org does the real work. The `backup schedule` workflow also starts a run every 4 hours, often late, in case cron-job.org stops.

### Make a token

1. On GitHub, open **Settings > Developer settings > Personal access tokens > Fine-grained tokens > Generate new token**.
2. Name it `eng-openings cron`. Set the expiration to a year and **put a reminder in your calendar**. When it expires, only the 4-hourly backup is left.
3. **Repository access: Only select repositories**, and pick `eng-openings`.
4. **Permissions > Repository permissions > Actions: Read and write.** Nothing else.
5. Generate it and copy it. GitHub shows it once.

### Make the cron job

1. At <https://console.cron-job.org>, create a cronjob titled `eng-openings`.
2. Set the URL:

   ```text
   https://api.github.com/repos/YOUR-GITHUB-NAME/eng-openings/actions/workflows/jobwatch.yml/dispatches
   ```

3. Schedule: every 15 minutes, or this custom expression:

   ```text
   */15 * * * *
   ```

4. In the advanced settings, set the method to **POST** and add these headers:

   | Header | Value |
   |---|---|
   | `Authorization` | `Bearer YOUR-TOKEN` |
   | `Accept` | `application/vnd.github+json` |
   | `X-GitHub-Api-Version` | `2026-03-10` |
   | `Content-Type` | `application/json` |

5. Set the request body:

   ```json
   {"ref":"main"}
   ```

6. Turn on the email for failures. cron-job.org switches a job off after more than 25 failures in a row.
7. Do a test run, then save.

**It worked if** the response is 200 (or 204) and a new `job watch` run appears in GitHub's Actions tab.

| Response | Cause |
|---|---|
| 401 | The token is wrong or expired, or `Bearer ` is missing |
| 403 | The token lacks Actions: Read and write |
| 404 | A typo in the URL, or the token can't see this repository |
| 422 | The body is wrong, or the workflow is disabled |

If a run is still going when the next one starts, the next one waits. A run marked "cancelled" while waiting is normal.

## 7. Final checks

- [ ] Two scheduled runs in a row are green.
- [ ] The status message in Discord has a recent "last run" time.
- [ ] `https://YOUR-SITE.vercel.app/browse` works in a private window, and `/` sends you to the login page. `/browse` is open to anyone, but never shows your tracker.
- [ ] A saved application shows in the `applications` table.
- [ ] The repository has no `notes/`, `design/` or `seen.json`.
- [ ] GitHub emails you about failed Actions: **Settings > Notifications > Actions**.

---

## Costs and limits

| Service | Free limit | What to watch |
|---|---|---|
| GitHub | Actions are free for public repositories | After 60 days with no activity in the repository, GitHub turns off workflows that have a schedule: `backup.yml` and `boards.yml`. `job watch` has no schedule, so cron-job.org should keep it going. To turn one back on: `gh workflow enable backup.yml` |
| Supabase | 500 MB database, 2 active projects, 5 GB of downloads (egress) a month | The 5 GB is shared by every project in the same Supabase organization, **including data-openings if it is there**. The bot's share is an estimated 0.5 GB a month at 640 open jobs, and visits to the site add to it. Check **Usage** in the organization now and then |
| Vercel Hobby | 100 GB transfer, 1,000,000 function calls a month | Personal, non-commercial use only |
| cron-job.org | Free | |
| Discord | Free | |

If a Workday server refuses a request, the bot waits and tries again. If it keeps refusing, the bot leaves that server alone for an hour and carries on with the others. That is normal now and then.

## Pause it

Switch off the job on cron-job.org, then:

```bash
gh workflow disable backup.yml
gh workflow disable boards.yml
gh workflow disable jobwatch.yml
```

The site stays up with the last jobs it had. Supabase pauses a free project after about a week without use. Restore it from the dashboard before you start again.

To restart, switch cron-job.org back on and run:

```bash
gh workflow enable jobwatch.yml
gh workflow enable backup.yml
gh workflow enable boards.yml
```

## If a key leaks

Replace it straight away. Deleting it from a file or commit is not enough.

| Key | What to do |
|---|---|
| Supabase secret key | **Settings > API Keys**: create a new one. Put it in GitHub (`gh secret set SUPABASE_SERVICE_ROLE_KEY`) or in Vercel and redeploy. Check that it works, then delete the old one |
| Discord webhook | Delete the webhook in Discord, create another, and set `WEBHOOK_URL` or `WEBHOOK_URL_ATS` again |
| GitHub token | Delete it under Fine-grained tokens, make a new one, and replace the header on cron-job.org |
| `AGENT_API_KEY` | Make a new one, change it in Vercel, redeploy, and update the Claude task |

The publishable key and project URL are meant to be public.

## Change what it finds

Get the latest version first, because the Friday workflow makes commits too:

```bash
cd ~/Code/eng-openings
git pull
```

**Words.** Edit `words.json`. The notes at the top explain each list. Try a title, then run the tests:

```bash
python3 filters.py "Process Engineer Co-op" "Boise, ID"
python3 -m unittest discover -s tests
```

**Companies.** Each has a file in `boards/`. Delete the file to stop watching it. To add one, make `boards/COMPANY.json`:

```json
{
 "company": "Company Name",
 "boards": [
  { "kind": "greenhouse", "slug": "companyname", "added": "2027-01-15" }
 ]
}
```

| `kind` | Where the `slug` is in the jobs page address |
|---|---|
| `greenhouse` | `job-boards.greenhouse.io/SLUG` |
| `lever` | `jobs.lever.co/SLUG` |
| `ashby` | `jobs.ashbyhq.com/SLUG` |
| `smartrecruiters` | `jobs.smartrecruiters.com/SLUG` |
| `workday` | `TENANT.wd5.myworkdayjobs.com/SITE` becomes `TENANT.wd5/SITE` |

A new company's current jobs go on the site without alerts. Alerts start with its next new job.

**The 60-day window.** This is a repository variable on GitHub, so there is nothing to edit or push. For 45 days:

```bash
gh variable set SITE_DAYS --body 45
```

It applies from the next run. Use a plain number. To go back to 60:

```bash
gh variable delete SITE_DAYS
```

A Vercel variable or a GitHub *secret* with this name does nothing. How old a job can be and still alert is separate: `ALERT_DAYS` in `job_bot.py`, 14.

**Publish a change to words, companies or `ALERT_DAYS`:**

```bash
git add -A
git commit -m "Update filters"
git push
```

The bot uses the change on its next run. Vercel rebuilds the site by itself.
