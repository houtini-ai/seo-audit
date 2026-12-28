# Majestic functions

[Majestic](https://majestic.com) scores websites by how trusted their links are. The console uses it to sort link prospects, so that directories and syndicated press sites drop down the list. DataForSEO's own **domain rank** measures the volume of links, and on that measure those sites come near the top even though they aren't worth pitching.

Majestic is optional, paid, and separate from DataForSEO. It adds to two tools, and both work without it:

- [`link_intersect`](dataforseo.md#link_intersect) lists sites that link to your competitors and not to you. Majestic re-sorts that list.
- [`pull_backlinks`](dataforseo.md#pull_backlinks) reads the links to your own site. Majestic scores your linked pages.

## What it adds

### Trust Flow (0 to 100)
A score for how trusted a domain's links are. Majestic starts from a set of trusted sites and follows the links out from them, so a domain scores well when trusted sites link to it. In testing, a domain that DataForSEO gave a rank of **227** (out of 1000) had a **Trust Flow of 0**.

### Topical Trust Flow
The same score, broken down by topic, so you can see whether a domain is trusted in your niche or in another one. The tool shows each prospect's leading topic beside its Trust Flow. It doesn't sort on the topic, so judge the relevance yourself.

## How it's used

**Link prospects.** `link_intersect` gets the list from DataForSEO, then sends the strongest prospects to Majestic: the top 100 by DataForSEO domain rank, or up to 500 if you set `enrichLimit`. Each uses roughly one Majestic unit. The list is then sorted by Trust Flow, with followed links first. Nothing is removed because of a Majestic score. If more prospects qualified than were scored, the answer says how many. If Majestic returns an error, you still get the list, sorted by DataForSEO domain rank, with the error under it.

**Your own pages.** `pull_backlinks` gets Trust Flow, Citation Flow (Majestic's score for the volume of links) and Topical Trust Flow for your most-linked pages, up to 500 each time. The dashboard uses them in **Trapped authority**, under **Site structure > More**. That report lists pages with outside links that sit three or more clicks from your homepage, or that no page links to in its text. It ranks them by Trust Flow and by how deep they are.

- **Cache:** every answer is kept in `majestic-cache.db` for 30 days (`MAJESTIC_CACHE_DAYS` changes this). Reusing one costs no units.
- **Privacy:** Majestic receives the prospects' domain names from `link_intersect` and your linked page addresses from `pull_backlinks`, and nothing else about your site.
- **Technical details:** the console calls `GetIndexItemInfo` at `https://api.majestic.com/api/json`, with up to 100 items in a call, and reads Majestic's Historic Index. `MAJESTIC_API_HOST` changes the host.

## Setup

1. Choose a [Majestic plan](https://majestic.com/plans-pricing) that includes API access.
2. Copy your key from [Majestic's API page](https://majestic.com/account/api).
3. Add it as `MAJESTIC_API_KEY`: [Where to add a key](getting-started.md#where-to-add-a-key) shows you how. Then restart Claude.
4. In the dashboard, open **Settings** and click **Check** beside Majestic. It reads **Working** and shows the units you have left.

`link_intersect` also needs DataForSEO's Backlinks subscription. The full workflow is in [competitive.md](competitive.md#link-intersect-link_intersect).

---
*Trust Flow and Topical Trust Flow are trademarks of Majestic (Majestic-12 Ltd).*
