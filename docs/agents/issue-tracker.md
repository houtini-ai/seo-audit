# Issue tracker: GitHub Issues

Issues and specs for this repo live as GitHub Issues on `houtini-ai/seo-audit`, worked with the `gh` CLI.

## When a skill says "publish to the issue tracker"

`gh issue create -R houtini-ai/seo-audit --title "..." --body-file <file>`. A spec is one issue; implementation tickets are one issue each, and each ticket's body opens with a `Blocked by: #N, #N` line.

## When a skill says "fetch the relevant ticket"

`gh issue view <number> -R houtini-ai/seo-audit --comments`.
