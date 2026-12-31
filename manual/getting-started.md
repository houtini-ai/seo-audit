# Getting started

This page takes you from nothing to your first audit. You install the console, give it access to Google Search Console, connect it to Claude and ask for an audit. You do the setup once, and it takes about ten minutes. You don't need to have used a terminal before.

## What you need

- **Claude Desktop** or **Claude Code** (any MCP client works; these are the two I test on).
- A **Google Search Console property you own**. If your site isn't verified there yet, do that first: it's free and takes about ten minutes.
- **Node.js 22.19 or newer**, unless you use the one-click install for Windows. It's a free program that runs the console, and step 0 shows you how to get it.

These are optional, and you can add any of them later:

- A **DataForSEO** account, for keyword volumes, competitor data and backlinks. DataForSEO charges you for each lookup. See [competitive.md](competitive.md) for what it adds and what it costs.
- A free **Chrome UX Report (CrUX) API key**, for loading speed as real visitors experience it (Core Web Vitals, including INP, which a lab test can't measure). See [CrUX key (optional)](#crux-key-optional).
- A **[Majestic](https://majestic.com/plans-pricing)** API key, if you do link building. It adds Trust Flow, a score for how trusted a site's links are, to your list of link prospects. See [majestic.md](majestic.md).
- A **Gemini** API key, to check facts on your pages against the sources they link to.

## Choose how to install

| You have | Do this |
|---|---|
| The Claude app, using its Code tab, on Windows or a Mac | [Step 0](#0-install-nodejs), [step 2](#2-connect-google-search-console), then [add the plugin](#add-the-plugin-in-the-claude-app). There is no file to edit. |
| Claude Desktop on Windows | [Step 2](#2-connect-google-search-console), then the [one-click install](#one-click-install-claude-desktop-on-windows). There is no file to edit. |
| Claude Desktop on a Mac | [Step 0](#0-install-nodejs), [step 2](#2-connect-google-search-console), then [step 3a](#3a-configure-claude-desktop). |
| Claude Code | [Step 0](#0-install-nodejs), [step 2](#2-connect-google-search-console), then [step 3b](#3b-configure-claude-code). |
| Any of these, and you want the source code | [Step 0](#0-install-nodejs), [step 1](#1-build-it-source-route-only), step 2, then step 3a or 3b. |

Steps 3a and 3b use **npx**, a tool that comes with Node.js. It downloads the console the first time Claude starts it, and looks for a newer version each time after that. The one-click install doesn't update itself: to update, download the newer file and install it the same way.

## One-click install (Claude Desktop on Windows)

The bundle is one file that holds the console and everything it needs. It's for Windows only, because parts of it are built for one system. Do [step 2](#2-connect-google-search-console) first, so that you have your Google key file ready.

1. Open the [latest release page](https://github.com/houtini-ai/seo-audit/releases/latest). Under **Assets**, click `seo-audit-console.mcpb` to download it.
2. In Claude Desktop, open **Settings > Desktop app** and click **Manage** next to **Extensions**. In older versions, open **Settings > Extensions**.
3. Click **Advanced settings**, then **Install Extension...**, and choose the file you downloaded.
4. Follow the prompts. Claude shows a form. In **Google service-account JSON key**, choose the key file from step 2. That is the only box you must fill in.
5. Leave the rest as they are, or add your DataForSEO, Majestic, CrUX or Gemini details. An empty box leaves that service off.

To change an answer later, go back to **Extensions** and click SEO Audit Console. When the form is saved, go to [step 4](#4-first-run).

## Add the plugin in the Claude app

SEO Audit Console is in Claude's plugin directory. The plugin works in the app's Code tab, not in ordinary chat. There's a longer walk-through at [houtini.com](https://houtini.com/articles/seo-audit-in-claude/). Do [step 0](#0-install-nodejs) and [step 2](#2-connect-google-search-console) first: the plugin can't start without Node.js, and it asks for your Google key file.

1. In the Claude app, open **Settings > Plugins** and search for `houtini`. Choose **Houtini SEO Audit Console**.

   ![Searching for houtini on the Plugins page, with Houtini SEO Audit Console highlighted](../assets/setup/plugin-1-find.png)

2. Click **Add**. Claude warns you that the plugin runs a program on your computer. That program is the console. Click **Continue**.

   ![The warning that this plugin includes local MCP servers, with Cancel and Continue buttons](../assets/setup/plugin-2-warning.png)

3. Click **Open settings**, or the **Settings** tab marked **Needs setup**.

   ![The plugin's page after adding it, with an Open settings button and a Settings tab marked Needs setup](../assets/setup/plugin-3-open-settings.png)

4. In **Google service account key (JSON)**, type the full path to the key file from step 2, such as `C:\Users\you\Documents\google-key.json`. Leave the other boxes empty for now. Each one switches on an optional service.

   ![The plugin's settings, with the path to the Google key file filled in](../assets/setup/plugin-4-google-key.png)

5. Click **Save** at the bottom of the page. A second box asks you to confirm. Click **Save** there too: **Cancel** is the one that's highlighted.

   ![The confirmation box, with Cancel highlighted and Save beside it](../assets/setup/plugin-5-save.png)

6. **Start a new session.** The one you have open doesn't pick up the settings.
7. Ask *"List my Search Console properties"*. When you see your site, go to [step 4](#4-first-run). A finished audit opens beside the chat:

   ![A finished audit in the Claude app: the dashboard's Summary, with the five things to do first](../assets/setup/plugin-6-audit-complete.png)

The first start downloads the console, so it can take half a minute or more. If Claude says it couldn't connect, start another new session: the download is usually done by then. If it still can't, see [Troubleshooting](#troubleshooting).

## 0. Install Node.js

Skip this step if you used the one-click install.

1. Go to [nodejs.org](https://nodejs.org) and download the version marked **LTS**.
2. Open the file and accept the defaults.
3. Check that it worked. Open a terminal, a window you type commands into. On Windows, open the Start menu, type `PowerShell` and press Enter. On a Mac, press Cmd+Space, type `Terminal` and press Enter.
4. Type this and press Enter:

```bash
node --version
```

You should see a version number, such as `v24.11.0`. `v22.19` or later is fine, and so is any `v24`. If yours is older, install the LTS version over it. If the command isn't found, close the terminal, open a new one and try again.

**Git** is a second free program, and only the source route in step 1 uses it. On Windows, get it from [git-scm.com](https://git-scm.com/download/win) and accept the defaults. On a Mac, type `git --version` in Terminal and say yes if macOS offers to install its command-line tools.

## 1. Build it (source route only)

Everyone else can go to step 2. In your terminal, in the folder where you want the console to live:

```bash
git clone https://github.com/houtini-ai/seo-audit.git
cd seo-audit
npm install
npm run build
```

To do it without Git, open the [GitHub page](https://github.com/houtini-ai/seo-audit), click the green **Code** button, then **Download ZIP**. Unzip it somewhere permanent, `cd` into the folder and run the last two commands.

The build makes `dist/index.js`, the file your Claude settings point at. If `npm install` gives certificate or proxy errors on a work computer, your company's network filter is the likely cause, so ask your IT team.

To update later, run `git pull`, `npm install` and `npm run build` in the same folder, then fully restart Claude. If you used the ZIP, download a fresh one.

## 2. Connect Google Search Console

The console reads Search Console through a **service account**: a robot user that you create once in Google Cloud. It has its own email address, and a key file that works as its password. Creating one is free.

If you'd like a second set of pictures, [Setting it up from scratch](https://houtini.com/articles/better-search-console/#setting-it-up-from-scratch) on houtini.com walks through the same steps.

### Turn on the Search Console API

1. Open [Google Cloud Console](https://console.cloud.google.com) and sign in with your Google account. If it asks, create a project. Any name will do.
2. Under **Quick access**, click **APIs and services**.

   ![Google Cloud Console home, with APIs and services highlighted](../assets/setup/console-cloud-home-1.jpg)

3. In the search box at the top, type `search console` and click **Google Search Console API**.

   ![Searching for the Search Console API](../assets/setup/search-for-search-console-api.jpg)

4. Click **Enable**. After a few seconds the page changes, and **Status** reads **Enabled**.

   ![The Search Console API page with the Enable button](../assets/setup/enable.jpg)

### Create the service account

1. Open [Service Accounts](https://console.cloud.google.com/iam-admin/serviceaccounts) (in the menu, **IAM and admin > Service Accounts**). Choose your project if it asks, then click **Create service account**.
2. Type a name, such as `seo-audit`. Google fills in the ID. Click **Create and close**: the optional parts aren't needed.

   ![The empty form for creating a service account](../assets/setup/create-service-account.jpg)

3. The account now has an email address ending in `.iam.gserviceaccount.com`. You'll find it in the list of service accounts, and on the API's **Credentials** tab, as here. Copy the address, then click it to open the account.

   ![The API's Credentials tab, with the service account's email address highlighted](../assets/setup/service-account-link.jpg)

### Download the key file

1. Open the **Keys** tab and click **Add key > Create new key**.
2. Choose **JSON** and click **Create**. A file downloads.

   ![The Keys tab: Add key, then JSON, then Create](../assets/setup/download-json-key.jpg)

3. Move the file out of Downloads to a folder where it can stay, and note where that is. Anyone who has the file can read what the account can read, so don't email it or put it in a shared folder.

If Google says that creating keys is blocked, your organisation has turned them off. Ask whoever runs its Google Cloud to allow it.

### Give the account access to your site

**This is the step most people miss.** The service account sees nothing until you add it to your property, as you would a new colleague. If `list properties` comes back empty later, this is almost always why.

1. Open [Search Console](https://search.google.com/search-console) and choose your property.
2. Open **Settings > Users and permissions** and click **Add user**.
3. Paste the service account's email address, choose **Full** and click **Add**.

You'll see the address in the list of users. The picture shows it as an Owner, which also works. Repeat this for each property you want to audit.

![Search Console's Users and permissions, with the service account added](../assets/setup/service-account-user-added.jpg)

## 3a. Configure Claude Desktop

Skip this if you used the one-click install.

1. In Claude Desktop, open **Settings > Developer** and click **Edit Config**. This leads you to a file called `claude_desktop_config.json`.
2. Open the file in Notepad (Windows) or TextEdit (Mac).
3. If it's empty, paste in all of this:

```json
{
  "mcpServers": {
    "seo-audit-console": {
      "command": "npx",
      "args": ["-y", "@houtini/seo-audit-console"],
      "env": {
        "GOOGLE_APPLICATION_CREDENTIALS": "C:/path/to/service-account.json",
        "DATAFORSEO_USERNAME": "",
        "DATAFORSEO_PASSWORD": "",
        "MAJESTIC_API_KEY": "",
        "CRUX_API_KEY": "",
        "GEMINI_API_KEY": ""
      }
    }
  }
}
```

If the file already has text in it, keep what is there. Where it has an `mcpServers` part, add only the `"seo-audit-console": { ... }` entry inside it, with a comma between entries. Where it doesn't, add the whole `"mcpServers": { ... }` part inside the outer brackets, again with a comma.

4. Change `C:/path/to/service-account.json` to where your key file is. On Windows, use `/` in the path, or write each `\` twice. On a Mac it looks like `/Users/you/seo/key.json`.
5. Save the file, then **fully restart Claude Desktop**. On Windows, right-click the Claude icon in the system tray (by the clock) and choose **Quit**. On a Mac, press Cmd+Q. Closing the window isn't enough, because the old copy keeps running.

Only `GOOGLE_APPLICATION_CREDENTIALS` is needed. An empty value leaves that service off, and you can delete the lines you don't use. The other settings are under [Environment variables](#environment-variables).

If you built from source, use `"command": "node"` and `"args": ["C:/path/to/seo-audit/dist/index.js"]` in place of the npx pair.

## 3b. Configure Claude Code

Claude Code is, in my view, the best home for this tool: the audit finds the issue, and the same session has your site's code, a terminal and git to apply the fix. There are two ways to add it.

**One command.** Run this in a terminal, with the path to your own key file:

```bash
claude mcp add seo-audit-console --scope user --env GOOGLE_APPLICATION_CREDENTIALS=C:/path/to/service-account.json -- npx -y @houtini/seo-audit-console
```

`--scope user` makes it available in all your projects; leave it out to add it to the current project only. For each optional key, add another `--env` before the `--`, such as `--env CRUX_API_KEY=...`. If you built from source, end the command with `-- node C:/path/to/seo-audit/dist/index.js`. Start a new session afterwards.

**A `.mcp.json` file in your site's repository,** so the whole team gets it:

```json
{
  "mcpServers": {
    "seo-audit-console": {
      "command": "npx",
      "args": ["-y", "@houtini/seo-audit-console"],
      "env": {
        "GOOGLE_APPLICATION_CREDENTIALS": "C:/path/to/service-account.json"
      }
    }
  }
}
```

Everyone needs a key file at that path. Never commit the key file itself.

### Environment variables

| Env var | Required | Purpose |
|---|---|---|
| `GOOGLE_APPLICATION_CREDENTIALS` | yes | Path to the GSC service-account JSON key |
| `SAC_DATA_DIR` | optional | Where per-property SQLite databases and reports live (default: `~/Documents/seo-audit-console`) |
| `DATAFORSEO_USERNAME` / `DATAFORSEO_PASSWORD` | optional | Switches on the keyword, search results, competitor, Lighthouse and backlink tools. DataForSEO charges you for each lookup. Use the **API login and API password** from DataForSEO's [API Access](https://app.dataforseo.com/api-access) tab, not your dashboard login. No account yet? [Sign up for DataForSEO](https://app.dataforseo.com/?aff=5a26ffe8-1cee-437e-ac44-b612ed76e955) (affiliate link) |
| `DATAFORSEO_CACHE_DAYS` | optional | How many days a DataForSEO answer is kept and reused (default 20). A reused answer costs nothing. |
| `MAJESTIC_API_KEY` | optional | Adds **Trust Flow** and **Topical Trust Flow** to the strongest `link_intersect` prospects (100 unless you ask for more) and sorts the list by Trust Flow. `pull_backlinks` adds them to your own most-linked pages (up to 500), for the dashboard's Trapped authority report. Both tools work without it. See [majestic.md](majestic.md). |
| `MAJESTIC_CACHE_DAYS` | optional | How many days a Majestic answer is kept and reused (default 30). A reused answer costs no Majestic units. |
| `CRUX_API_KEY` | optional | Switches on `sync_crux` and the CrUX step of `refresh_property`: real-user Core Web Vitals from the Chrome UX Report, and the `crux-field-*` / `crux-regression` checks. Free; see [CrUX key (optional)](#crux-key-optional). |
| `GEMINI_API_KEY` | optional | Switches on checking in Research, **Facts to check**: compares prices, versions, dates and requirements on your pages with the sources they link to. It is your own key and Google bills it. On the free tier Google may use what is sent to improve its products; only text from public pages is sent, never Search Console data. |
| `MERCHANT_CREDENTIALS_FILE` | optional | Path to a different service-account key file for Google Merchant Center. Leave it out and the Search Console key file is used. Merchant Center is only ever read. |

Most people never need these:

| Env var | Required | Purpose |
|---|---|---|
| `SAC_RERANK_DEVICE` | optional | Pins the local passage-scoring model to a device: `dml` (any DirectX 12 GPU on Windows) or `cpu`. Unset, it tries the GPU and falls back to CPU on its own - set it only if that fallback misbehaves. |
| `MAJESTIC_API_HOST` | optional | Points the Majestic client at a different host. The default is the live API (`api.majestic.com`); Majestic's developer sandbox holds old data, for testing without spending units. |
| `SAC_AUTOSERVE` | optional | Set to `0` (or `false` / `no` / `off`) to stop the local dashboard server starting by itself after a refresh, sync, crawl, inspection or audit. `open_dashboard` and `serve_dashboard` still start it when you ask. |
| `SAC_DASHBOARD_BIND` | optional | The address the dashboard server binds (default `127.0.0.1`). Set `0.0.0.0` inside a container so a published port reaches it, and publish it to `127.0.0.1` only (`-p 127.0.0.1:8788:8788`): the server answers only requests addressed to localhost, which stops a web page reaching it through DNS rebinding, but it is not a password, so anything that can reach the port directly can read the dashboard. |
| `SAC_DASHBOARD_PORT` | optional | A fixed port for the dashboard server (default: a random free port). Needed when a container publishes the port. It also gives every session one stable link: run `seo-audit-dashboard` with the same `SAC_DASHBOARD_PORT` and data dir as a standing process, and the MCP hands out that dashboard's link instead of starting its own. |
| `SAC_DASHBOARD_URL_HOST` | optional | The host written into the dashboard links the tools hand you (default `127.0.0.1`). |
| `SAC_JOB_RUNNER` | optional | `external`: the MCP server only queues long jobs, and a separate `seo-audit-runner` process runs them (the Docker MCP gateway setup below). Unset, jobs run in the MCP process. |
| `SAC_RUNNER_CONCURRENCY` | optional | On `seo-audit-runner`: how many jobs run at once (default 1, max 16); jobs for one property never run side by side. |
| `SAC_RUNNER_POLL_MS`, `SAC_RUNNER_CANCEL_POLL_MS`, `SAC_RUNNER_HEARTBEAT_MS`, `SAC_RUNNER_JOB_HEARTBEAT_MS`, `SAC_RUNNER_SHUTDOWN_MS` | optional | On `seo-audit-runner`, timing knobs you shouldn't need: how often it looks for queued jobs (default 1000 ms) and for cancels (2000 ms), its heartbeat (10000 ms) and each job's (20000 ms), and how long it waits for running jobs on shutdown (8000 ms). |

**Leave a key blank to switch its service off.** A value that is still example text (`your-majestic-api-key`, `<your key>`, `changeme`, anything containing `example`, or an unfilled `${...}`) counts as blank too. The server then writes a line to its log, such as `MAJESTIC_API_KEY looks like a placeholder; Majestic tier disabled.`

### The text-model add-on

Scoring passages, finding near-duplicate pages, `draft_content` and the Research reports that compare what your pages say use two small language models that run on your own computer. The package that runs them is about 470 MB, so it isn't part of the install. Everything else works without it.

To add it, once, on a Mac or Linux:

```
npm install --prefix ~/.seo-audit-console/model @huggingface/transformers@4.3.1
```

On Windows, in PowerShell:

```
npm install --prefix "$HOME\.seo-audit-console\model" @huggingface/transformers@4.3.1
```

The command uses npm, which comes with Node.js, so you need [step 0](#0-install-nodejs) even if you used the one-click install. If PowerShell says that running scripts is disabled, type `npm.cmd` in place of `npm`.

You don't need to restart anything. To see that it works, open **Settings** in the dashboard, find **Reading your pages on this computer** and click **Test**. The first test downloads the two models, about 175 MB, and then the card reads **Working**. The add-on stays there when the console updates.

### Where to add a key

You can add a key at any time. In the dashboard, click **Settings**. The **Keys** table shows which keys are set, which are working, and a link to get each one that is missing. Under it, **Where to add a key** shows the settings files on your own computer and the exact line to paste. The console never changes those files, and the page never receives a key.

1. **Open the settings file.** It depends on how you run the console:
   - **Claude Code:** `.claude.json` in your home folder (`C:\Users\you\.claude.json` on Windows, `~/.claude.json` on a Mac). If a project has its own `.mcp.json` with the entry in it, change that file.
   - **Claude Desktop:** open **Settings > Developer > Edit Config**, which leads to the right file. It is usually `%APPDATA%\Claude\claude_desktop_config.json` on Windows and `~/Library/Application Support/Claude/claude_desktop_config.json` on a Mac.
   - **The `.mcpb` extension:** no file to change. Open **Settings > Desktop app**, click **Manage** next to **Extensions** (**Settings > Extensions** in older versions), choose SEO Audit Console and fill in its form.
   - **The Claude Code plugin:** it asks for its keys when you turn it on.
   - **Docker, or the dashboard on its own:** environment variables, such as `-e MAJESTIC_API_KEY=...`.
2. **Find the `seo-audit-console` entry** under `mcpServers`, then `env` inside it. Add the setting there, with a comma between it and the line before:

   ```json
   "env": {
     "GOOGLE_APPLICATION_CREDENTIALS": "C:\\path\\to\\your-key-file.json",
     "GEMINI_API_KEY": "your-gemini-api-key"
   }
   ```

   For Search Console the value is the path to the key file, not what is inside it. On Windows, use `/`, or write each `\` twice. Leave the rest of the file as it is.
3. **Save, then restart Claude** or start a new session. If you run the dashboard on its own, restart that too.
4. **Open Settings in the dashboard and click Check** beside the key. Each check is one free call to that service. If the service can't be reached it says "Couldn't check", which is not the same as a key that doesn't work.

Don't paste a key into a chat with Claude.

### CrUX key (optional)

The Chrome UX Report is Google's record of how fast your pages are for real Chrome users, and the source of the Core Web Vitals report in Search Console. It's free. You need a Google Cloud API key with one API switched on:

1. Open the [Google Cloud console](https://console.cloud.google.com/) and pick a project. The one that holds your Search Console service account is fine.
2. Go to **APIs and services > Library**, search for **Chrome UX Report API**, and click **Enable**.

   ![The Chrome UX Report API product page with the Enable button](../assets/setup/crux-1-enable-api.png)

3. Once it's enabled you land on the API's details page, with its status reading **Enabled**. Open its **Credentials** tab.

   ![The Chrome UX Report API details page: status Enabled, and the Metrics, Quotas and Credentials tabs](../assets/setup/crux-2-api-details.png)

4. Click **Create credentials > API key**.

   ![The Credentials tab with Create credentials open and API key highlighted](../assets/setup/crux-3-create-api-key.png)

5. Restrict the key: under **API restrictions**, choose **Restrict key**, filter for *chrome*, tick only **Chrome UX Report API**, and click **OK**, then **Save**. The key can then do nothing else.

   ![The API restrictions list filtered to Chrome UX Report API](../assets/setup/crux-4-restrict-key.png)

6. Optional: to use the free Speed test in Research, turn on **PageSpeed Insights API** in the same project and add it to the key's allowed APIs.

7. Copy the key and add it as `CRUX_API_KEY` ([Where to add a key](#where-to-add-a-key)), then fully restart Claude.

Then ask *"pull CrUX data for yoursite.com"*. Every audit after that collects it too. The API allows 150 calls a minute and the tool stays under that; the first pull for a site is about 200 calls (history, then the latest window, for the origin and 50 pages on phone and desktop), so it takes a minute or two. A page without enough Chrome visitors is recorded as *insufficient data*, never as a zero.

### Moving your data

To see where your data is kept, ask *"where is my audit data stored?"*. To change it, ask *"set the data location to D:/seo-data"* and restart Claude. The choice is saved in `~/.seo-audit-console.json`. If `SAC_DATA_DIR` is set, it decides instead, so change it there.

To keep what you have, quit Claude (and the dashboard, if it runs by itself), then move everything in the old folder to the new one. Move every file, not only the `.db` files: the newest data can be in the files beside them.

## 4. First run

In a new chat, type:

> list properties

You should see your Search Console properties. If yours is in the list, you're connected. If it's empty, go back to [giving the account access](#give-the-account-access-to-your-site). Then type:

> Audit my site, yoursite.com

A plain domain is enough: the console finds the matching property. One background job then:

- downloads your Search Console history (the last 90 days the first time, only the new days after that);
- crawls your site, following `robots.txt` and never downloading images;
- asks Google how it has indexed your top pages;
- collects real-visitor speed, if you've added a CrUX key;
- checks everything and updates the dashboard.

One more step is paid. If you've connected DataForSEO, the job can fetch your ranking history, for which DataForSEO charges about $0.21. It does so only if you ask for it.

A card in the chat follows each step. The first run takes a few minutes on a small site and longer on a large one, and you can carry on with something else, but don't quit Claude until it's done. If you're curious, ask *"check the sync status"*.

When it finishes, you get a link to your dashboard, and Claude writes two short audits from the figures. The SEO audit covers what is happening, why it matters and what to do first. The content audit covers the pages losing clicks, the pages competing with each other and the subjects you have no page for. Claude then asks if you'd like them as a PDF. To see the dashboard at any other time, ask *"open the dashboard for yoursite.com"* (see [dashboard.md](dashboard.md)).

To check the same data again without collecting it, ask:

> Run an SEO audit on yoursite.com

You get a list of findings sorted by **expected clicks per developer-hour**: how many clicks a fix is likely to win, divided by how long it takes. Work down from the top. Each finding shows the traffic at stake and its evidence. For a top item, ask:

> Generate the fix for #1

You get something ready to paste: a redirect rule, a block of structured data, or a list of pages to link from. For findings with no safe automatic fix, you get instructions. The console never changes your site.

Some checks need judgement, such as whether a page suits the reason people search. They're off by default because they can be wrong. To include them, ask:

> Run an SEO audit on yoursite.com and include the judgement findings

[checks.md](checks.md) explains the difference. If you run the server in Docker or behind the Docker MCP gateway, read [the section below](#running-under-the-docker-mcp-gateway) before your first audit.

## A suggested routine

Ask for *"Audit my site, yoursite.com"* each week, then *"detect changes on yoursite.com"*, which compares your two latest crawls and points out what broke. Run the audit again after a fix goes live to watch the finding drop off the list. That last part is oddly satisfying.

## Running under the Docker MCP gateway

Skip this unless you run the server through the Docker MCP gateway. With npx or Claude Desktop the server is one long-lived process, and it runs its own background jobs.

The gateway causes two problems, and each has its own fix.

- **Slow start.** The gateway runs the server in a worker container: a new one for every tool call, or one per client connection with `longLived: true` on the catalog entry. Started with `npx` on `node:22-slim`, each new worker installs the package first, which takes 60-90 seconds. Claude Code gives up at about 60, so every call times out. **Fix: an image with the package preinstalled, plus `longLived: true`.** First call about 2 seconds, later calls instant.
- **Jobs dying.** The gateway replaces workers whenever it likes (a disconnect, a router recreate, an idle reap), and a crawl running inside a worker dies with it. **Fix: the job runner**, one long-running container, `seo-audit-runner`, from the same package. The server only queues each job in `_jobs.db` in the data directory, and the runner picks it up from there.

**1. Build the image** from this Dockerfile. Put the current release in place of `1.6.3` here and below:

```dockerfile
FROM node:22-slim
RUN npm install -g @houtini/seo-audit-console@1.6.3
ENTRYPOINT ["seo-audit-console"]
```

`docker build -t seo-audit-console:1.6.3 .`, then in the server's catalog entry set `image: seo-audit-console:1.6.3`, delete the `command:` line, and add `longLived: true`.

**2. Start the runner** once, from the same image, on the same data volume and credentials the gateway uses:

```bash
docker run -d --init --name seo-audit-runner --restart unless-stopped \
  -v mcp-sac-data:/data -v mcp-sac-creds:/creds:ro \
  -e SAC_DATA_DIR=/data -e GOOGLE_APPLICATION_CREDENTIALS=/creds/gsc.json \
  -e DATAFORSEO_USERNAME -e DATAFORSEO_PASSWORD -e MAJESTIC_API_KEY -e CRUX_API_KEY \
  --entrypoint seo-audit-runner seo-audit-console:1.6.3
```

- The `-e NAME` flags with no value copy those keys from your shell; drop any you don't use. The runner needs the same keys as the server, because it is the one that calls the APIs.
- Windows, Git Bash: put `MSYS_NO_PATHCONV=1` in front, or MSYS turns `/data` and `/creds` into Windows paths. PowerShell doesn't need it.
- `docker logs seo-audit-runner` shows the runner start and every job it claims.

**3. Add `SAC_JOB_RUNNER=external`** to the env of the server's gateway catalog entry. Keep `longLived: true`: the runner keeps jobs alive, `longLived` keeps the worker warm, and they work together.

A job now reads `queued: waiting for the job runner` until the runner claims it. If it stays queued for over a minute with no runner checking in, the status tells you no runner seems to be running, with the command above. After about two minutes without a runner heartbeat it reads `queued (no runner)`, and it no longer blocks `data_storage` prune or repair. The runner does one job at a time; `SAC_RUNNER_CONCURRENCY=2` (or more) on the runner lets jobs for different properties run side by side. To update, build the image for the new release, change the tag in the catalog entry, restart the gateway, then remove the runner container and run the command again with the new tag. A job that was running at that moment reads `interrupted`, so start it again.

If the catalog entry still runs `npx`, the server logs a warning at start-up (in `docker logs` for the gateway) pointing at this section.

**After upgrading, restart the MCP client.** Clients read the tool list once, when they connect, and keep it. Until Claude Desktop or Claude Code is restarted (fully, from the tray on Windows), tools added in the new release, such as `sync_crux`, stay invisible even though the server has them.

## Troubleshooting

- **"Connection closed", or `'npx' is not recognized as an internal or external command`.** Claude can't find Node.js. [Install it](#0-install-nodejs), close Claude completely, including its icon by the clock, and open it again. On Windows you can use the [one-click install](#one-click-install-claude-desktop-on-windows) instead, which doesn't need Node.js.
- **"SEO Audit Console needs a newer Node.js."** Yours is too old. Install the version marked LTS over it, then restart Claude.
- **It fails to connect the first time only.** The first start downloads the console, and Claude waits 30 seconds for it. Start a new session and try again.
- **Not sure what's set up?** Ask *"run seo_audit_help"*. It starts with **Setup on this machine**: whether your Search Console key file is found and valid (with its email address), which optional keys are on, how many properties have data, and how to fix each gap. It's free. The dashboard's **Settings** page shows the same keys and can test each one.
- **`list properties` is empty.** The service account hasn't been added to your property: see [giving the account access](#give-the-account-access-to-your-site).
- **`list properties` gives an error, or Claude doesn't know the tool.** Check that the path to your key file is right and that the settings file has no missing comma or quote, then fully restart Claude. **Settings > Developer** in Claude Desktop shows whether the server started.
- **The audit comes back with 0 findings, or the dashboard says there's no synced data.** Ask *"Audit my site, yoursite.com"* and let it finish. *"Run an SEO audit"* only checks data you've already collected.
- **A large site feels slow.** That's the crawl, and it's normal. It backs off when your server rate-limits, so it stays gentle.
- **A keyword or competitor tool says it needs credentials.** Those are the optional DataForSEO tools. Everything in the core flow works without them.
- **`link_intersect` shows a "Domain trust" column, not "Trust Flow".** Majestic added nothing to this list. Either `MAJESTIC_API_KEY` isn't set, Claude hasn't been restarted since you added it, or Majestic returned an error, which is shown under the table (usually a wrong key or no units left).
- **Every DataForSEO tool fails with an authentication error.** The credentials are almost always the dashboard login instead of the API ones. Copy the API login and API password from DataForSEO's [API Access](https://app.dataforseo.com/api-access) tab (after the first 24 hours the password is hidden: use **Send by e-mail** there), then fully restart the client.
- **`pull_backlinks` errors even though DataForSEO works.** Backlinks is a separate DataForSEO subscription from SERP/Keywords/Labs - a 40204 error means it isn't active on your account.
- **Anything on the DataForSEO account side** (activating an API family, balance, billing): their support team runs a 24/7 live chat in the DataForSEO dashboard, for trial accounts too. More in [DataForSEO functions](dataforseo.md#account-credentials-and-getting-help).
- **You changed the code and nothing changed.** The running MCP server holds the previous build. `npm run build`, then fully restart the client.
- **A tool from the new release is missing after an upgrade** (`sync_crux`, say). The client cached the tool list when it connected. Fully restart Claude Desktop or Claude Code so it fetches the new list.
- **Under the Docker MCP gateway, the first call times out or several workers appear.** A fresh worker spends about a minute in `npx` installing the package. Use an image with the package already installed: [Running under the Docker MCP gateway](#running-under-the-docker-mcp-gateway).

Forget what's possible at any point? Ask *"run seo_audit_help"* - after the setup status it returns the full menu with an example prompt for every feature.

## Where your data lives

Everything is in one folder, `~/Documents/seo-audit-console` unless you changed it:

- one SQLite database per property. A Domain property is `example.com.db` and a URL-prefix one is `example.com_https.db`. A Domain property is `example.com_domain.db` if an older URL-prefix database already uses the first name;
- `_portfolio.db` for the All domains page, `_research.db` for Research results and lists, and `_jobs.db` for background jobs;
- answers kept so that they aren't fetched or paid for twice: `dataforseo-cache.db`, `majestic-cache.db`, `wikidata-cache.db` and `_sources.db`;
- `reports`, a folder for the reports you export.

Ask *"how much disk is my audit data using?"* for the list with sizes.

Your Search Console history and crawl stay on your computer, and so does the text the add-on reads. There is no telemetry. The console does send these requests:

- **Google:** your own Search Console data, and with a CrUX key, your site's address and top page addresses.
- **Services you add a key for:** DataForSEO gets the keywords and domains you look up. Majestic gets prospect domains and your linked page addresses. Gemini gets text from public pages when you check facts.
- **Other websites:** after a crawl, one request to each page you link to (`checkExternal:false` skips this), and the competitor pages you ask it to compare. It never connects to a private or local network address, even through a redirect.
- **Free public sources,** such as Wikidata, Wikipedia and Google News, when a report uses them. **Settings > Free data sources** lists them, with a switch for each.
- **Hugging Face:** one download of each small model, if you use the add-on.

Next: [tools.md](tools.md) for the full tool reference, or [composition.md](composition.md) for asking your own questions across the data.
