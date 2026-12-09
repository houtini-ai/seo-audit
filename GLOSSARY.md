# SEO Audit Console

Audits a website's search performance by joining Search Console history, a first-party crawl, URL inspection and DataForSEO data for one property, then turns what it finds into prioritised, fixable work.

## Language

### Audit

**Check**:
One named audit rule that looks at a property's data and reports every place it fails.
_Avoid_: rule, test, audit item

**Finding**:
One place where a Check failed: a page (or the whole site), with the evidence that shows why.
_Avoid_: issue, error, problem

**Fix guidance**:
The fixed, human-readable advice a Check gives for all of its Findings.
_Avoid_: recommendation, explanation

**Generated fix**:
A paste-ready remediation written for one specific Finding, such as a redirect rule, a block of structured data or a set of internal links.
_Avoid_: automated fix, auto-fix, artifact

**Fix generator**:
What a Check uses to produce a Generated fix for one of its Findings. For a given Finding it either produces a Generated fix or hands the Finding to a human.

**Hand-off to a human**:
The outcome where a Fix generator declines to write a Generated fix because no safe one exists for that Finding, so the Finding gets its Fix guidance and is flagged for a person to decide.
_Avoid_: fallback, unsupported

**Stale finding**:
A Finding whose underlying data has changed or gone since the audit ran, so no fix can be written until the property is re-crawled and re-audited.
_Avoid_: missing data, outdated finding

**Automated check**:
A Check whose fix is expected to be a Generated fix. Every Automated check has a Fix generator; other Checks may have one too.
_Avoid_: auto-fixable check
