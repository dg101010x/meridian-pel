# Adding a scraped or downloaded source

From `research/data-collection/`, with the venv set up (`pip install -r requirements.txt`):

```sh
export PEP_CONTACT_EMAIL=you@example.org       # goes in the User-Agent; some hosts require it
python -m src.sources new iowa_liquor_sales --title "Iowa Liquor Sales" --url https://data.iowa.gov/d/m3tr-qhgy
```

That creates `src/sources/<id>.py` from `_template.py`, adds it to `REGISTRY`, and appends a manifest stub to
`manifest/sources.yaml`. The tests pass right away because the stub is as strict as it gets: class C, commercial
use unclear, a blocking `licence_unreviewed` issue, not prior-eligible.

## Then

1. **Read the licence.** Fill `licence_spdx`, `licence_url`, `attribution`, `commercial_use` and
   `redistribution_class` (A/B/C, see `../data-expansion/04-audit-and-integration.md` section 5.2). Remove the
   `licence_unreviewed` issue only when you've done that. Don't scrape a site whose terms forbid it.
2. **Write `fetch_raw`.** Do all network access through `Fetcher` (`src/sources/_fetch.py`):
   - `download(url)` for a published file
   - `socrata(domain, dataset, where=...)` for Socrata APIs (Iowa, Chicago, NYC open data). Filter on the
     server; don't pull a full dump.
   - `get_json(url, params=...)` for other JSON APIs
   - `get_text(url)` for HTML pages. robots.txt is checked automatically.

   Every response is cached under `data/raw_downloads/<id>/`, so you can rerun without hitting the host again.
   The fetcher allows one request per second per host by default and retries 429 and 5xx responses.
3. **Write `to_panel`.** Map onto `src/panel.py`: price per unit in the source's own currency, units >= 0,
   `period_days` 1 or 7, ISO country and currency codes. Fill the optional columns you have (`store_id`,
   `promo_flag`, `list_price`, `unit_cost` and so on); they're what make a fit worth anything. Flag odd rows;
   don't drop them. Keep `to_panel` free of network access and add a small synthetic test for it.
4. **Run it and record it.**
   ```sh
   python -m src.sources fetch <id>
   python -m src.manifest refresh && python -m src.manifest check
   python -m pytest tests
   ```
5. **Fill in the rest of the manifest entry** (`unit_of_observation`, `granularity`, `date_range`, `geography`,
   `currency`, `promo_observed`, `cost_observed`, `known_issues`). To use it in fits, add a plan in `src/fits.py`.

## Environment

| Variable | Used for |
| --- | --- |
| `PEP_CONTACT_EMAIL` | Contact address in the User-Agent (BLS returns 403 without one) |
| `SOCRATA_APP_TOKEN` | Optional; raises Socrata's anonymous rate limit |

Data never gets committed: everything under `data/` is git-ignored.
