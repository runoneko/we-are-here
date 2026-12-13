# PERFORMANCE-REPORT — Pass 04–05

All numbers below were **measured here** (`scripts/perf-directory.ts`, raw output in `docs/perf-results.json`). They are **local** figures: PostgreSQL 16 on a 2-core container, queries run as the `anon` role through the real public RPCs, each query repeated and the median (p50) reported. **They are not production numbers.** Supabase's hosted Postgres, network latency (typically +20–120 ms per request from the browser), PostgREST overhead and connection pooling were not measured. Treat the table as a relative guide, not a promise.

Datasets are **synthetic** (generated names, no real communities): 1,000 / 10,000 / 50,000 published communities spread over 60 countries, 9 categories, 4 scopes, 1–3 artists each, mixed languages and platforms.

## Query timings (p50, milliseconds, in the database, 24 cards per page)

| Query | 1k | 10k | 50k |
|---|---|---|---|
| browse (default sort, page 1) | 11.39 | 14.45 | 22.1 |
| browse page 100 (deep) | 2.2 | 19.17 | 22.65 |
| text: name prefix | 21.5 | 108.76 | 510.57 |
| text: description word | 13.49 | 72.52 | 41.5 |
| text: artist name | 12.88 | 20.44 | 34.9 |
| text: typo (trigram) | 18.53 | 77.39 | 346.87 |
| filter: country | 10.66 | 12.75 | 13.59 |
| filter: country + city + language | 3.25 | 13.31 | 17.73 |
| filter: artist | 4.43 | 12.64 | 13.62 |
| filter: category + platform | 0.74 | 0.77 | 0.78 |
| sort: name | 13.62 | 13.4 | 20.98 |
| sort: relevance + text + country | 2.5 | 4.73 | 14.46 |
| facets | 3.31 | 24.75 | 127.92 |
| country counts | 1.46 | 16.26 | 182.44 |
| country page | 2 | 4.53 | 14.95 |
| artist page | 1.67 | 1.93 | 3.84 |

How to read it:
- **Browse, country, artist, category, sort and deep pagination stay between ~1 and ~25 ms even at 50k.** They use partial indexes (`groups_pub_recent`, `groups_pub_country`, …) restricted to published+public rows.
- **Free-text search is the expensive part.** The "name prefix" row (0.5 s at 50k) is a deliberate worst case: in the synthetic data every name starts with the same word, so the filter is not selective and the trigram index cannot narrow it. Real names are far more varied; expect this row to be much lower, but that is an expectation, not a measurement. The typo (trigram) row is similar (0.35 s at 50k).
- "description word" is 72 ms at 10k and 42 ms at 50k — the planner chose a different plan at the larger size; the value is real but not monotonic.
- "category + platform" (~0.8 ms) is fast because the synthetic combination matches few rows; do not read it as a general guarantee.
- **Facets and country counts are O(N)** (128 ms and 182 ms at 50k). The client caches them; they are the first candidates for a materialised view if the directory ever reaches tens of thousands of communities.
- Building the JSON for a card costs about 0.5 ms (a 24-card page ≈ 12 ms), independent of N.

Before/after one optimisation: browse at 50k took **305 ms** while the visibility check was a per-row function call that hid the indexes; inlining the predicate (and `community.artist_hidden()` for artist-less visibility) brought it to **22 ms**.

## Query plans (EXPLAIN ANALYZE, execution time inside Postgres)

**1,000 communities** (load 0.6 s, table 4184 kB):

- browse: 0.04 ms in-DB, index groups_pub_recent (Limit → Index Only Scan)
- country: 0.08 ms in-DB, index groups_pub_country (Limit → Sort → Bitmap Heap Scan → Bitmap Index Scan)
- name search: 0.11 ms in-DB, sequential scan (Limit → Seq Scan)
- typo: 0.12 ms in-DB, sequential scan (Limit → Seq Scan)
- language: 0.14 ms in-DB, sequential scan (Limit → Seq Scan)

**10,000 communities** (load 5.9 s, table 31 MB):

- browse: 0.07 ms in-DB, index groups_pub_recent (Limit → Index Only Scan)
- country: 0.65 ms in-DB, index groups_pub_recent (Limit → Index Scan)
- name search: 0.37 ms in-DB, sequential scan (Limit → Seq Scan)
- typo: 0.41 ms in-DB, sequential scan (Limit → Seq Scan)
- language: 0.49 ms in-DB, sequential scan (Limit → Seq Scan)

**50,000 communities** (load 30.3 s, table 117 MB):

- browse: 0.09 ms in-DB, index groups_pub_recent (Limit → Index Only Scan)
- country: 0.7 ms in-DB, index groups_pub_recent (Limit → Index Scan)
- name search: 2.16 ms in-DB, sequential scan (Limit → Seq Scan)
- typo: 0.17 ms in-DB, sequential scan (Limit → Seq Scan)
- language: 0.62 ms in-DB, sequential scan (Limit → Seq Scan)

Sequential scans appear only on the text-search and language paths, as expected without a selective predicate.

## Why no Redis / Elasticsearch / Algolia
Not needed at the measured scale (the brief forbids unnecessary paid services). Postgres full-text + `pg_trgm` + partial indexes were enough in every measured case except the synthetic worst-case text prefix.

## Bundle (clean production build without test hooks, measured; `docs/bundle-after.txt`)

| Asset | Before (Pass 02 + Theme Engine) | After (Pass 04–05) | Change |
|---|---|---|---|
| `index-*.js` | 542,846 B (gzip 159,074) | 605,248 B (gzip 176,835) | +62,402 B (+11.5 %), gzip +17,761 |
| `maplibre-gl-*.js` | 1,054,760 B (gzip 283,029) | 1,054,760 B (gzip 283,029) | 0 |
| `index-*.css` | 85,992 B (gzip 14,142) | 98,377 B (gzip 16,502) | +12,385 B, gzip +2,360 |
| Total `dist/` | 1,790,921 B | 1,974,703 B | +183,782 B (+10.3 %) |

The growth is the new pages (directory, artist, country, meetups, My Space), forms and the admin additions. The map library (the largest asset) is unchanged. Route-level code splitting of the admin/forms bundle was **not** done; it is the obvious next step if the first-load size matters.

## Production estimates (explicitly estimates)
- Each directory page = **one** RPC round trip; the database part is ≲ 25 ms for filter/browse/sort at 50k, so total time is dominated by network latency (≈ 100–300 ms on mobile).
- Community images are served through an Edge Function from a private bucket (needed so unpublished or suspended communities never leak an image). Each image request is a function invocation with a cache of 300 s; this is the main cost/latency trade-off to watch (see SECURITY-AUDIT-PASS04-05.md).
- Nothing here was measured against Supabase hosting.

## Ambient globe rotation
≈ one turn in 10 minutes (0.0006°/ms), starts only on the home route with no panel open, stops on any interaction, disabled with `prefers-reduced-motion`. Measured cost: no extra layer or source updates; it moves the camera only.
