# Security

## Report a problem

Please tell us privately rather than opening an issue: use [**Report a vulnerability**](https://github.com/houtini-ai/seo-audit/security/advisories/new) on GitHub, or email **hello@houtini.com**. Include the version (`seo_audit_help` shows it) and the steps to see it. Leave keys and Search Console data out of the report.

We fix it first, then publish [an advisory](https://github.com/houtini-ai/seo-audit/security/advisories) that says what was wrong and who found it. Fixes go into the latest version, so please update before reporting.

## What it can reach

[Why Claude warns you](README.md#why-claude-warns-you) lists what runs on your computer, what it reads and writes, and how to remove it. [Privacy and data](README.md#privacy-and-data) lists every service it contacts.

- **Your Google key** gives only what you grant it. For Search Console we suggest **Full**, the level we have tested. The console signs in to it read-only, so it can't change anything there. Merchant Center has no read-only key, so give that account the lowest role that works. This console only reads your products.
- **Your keys** stay on your computer and go only to the service they belong to.
- **The dashboard** answers only your own computer, unless you set it up otherwise in Docker. It refuses requests that come from other websites.
- **Other people's pages** can't point it at your network. A link or redirect on them that leads to a private address is refused.

## What we have tested

This is our own review, on 30 December 2026, of version 1.7.0. Nobody independent has audited this project.

- **Keys and packages:** no keys in the code or its history, and no known flaws in the 341 packages it is built with.
- **Hostile content:** we filled a database with 44,915 strings of attack code and opened 47 screens and reports. None of it ran.
- **The dashboard's server:** it refused requests from other sites, attempts to reach other files, and oversized requests.
- **The database tool:** names are checked and values are kept apart from the query, so a question can't change it.
- **Spreadsheets:** exported cells can't run as formulas.

We found two faults and fixed both in 1.8.0. A hostile `robots.txt` could freeze the program, and Claude could move your data folder without your asking.

On 31 December 2026 we went through the whole program again, with AI reviewers each taking one area and trying to break it. They found no way for a website to run code or read files on your computer. They did find faults, and these are fixed in the version after 1.8.3:

- A page, `robots.txt` or sitemap written to be slow could freeze the program while it crawled that site.
- The optional browser, used for PDFs and JavaScript checks, ran with its own sandbox switched off.
- With that browser, a hostile site could read other devices on your network.
- A cancelled crawl replaced the last finished one, and some suggested redirect rules would have caught the wrong pages.

## What is still a risk

**Pages can talk to Claude.** Claude reads text from the pages you crawl, and a page could hide instructions in it. No scan can rule that out, for this or any other tool that reads the web. Be wary if Claude suggests something you didn't ask for after reading a site, above all one that isn't yours.

**Your own computer is trusted.** The dashboard has no password. Other programs on the computer, and other people signed in to it at the same time, can open it, read what it shows and use its buttons.

## How a release is made

- `master` can't be deleted or have its history overwritten, and a published release can't be changed.
- Every change is built and tested on GitHub, and scanned by CodeQL. The build tools are pinned to exact versions.
- GitHub blocks a push that contains a recognised key, and warns us when a package we use has a known flaw.
