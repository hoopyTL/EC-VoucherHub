# VoucherHub Offline Data ETL Pipeline (`crawl/`)

Standalone Python ETL scripts for scraping public Vietnamese voucher listings and normalizing them into relational CSV files compatible with the PostgreSQL schema.

> **Note:** This pipeline runs offline as a data-preparation utility and is **not** wired into the runtime Express API or React SPA. Generated `crawl/web*/` directories and `*.csv` dumps are gitignored to keep the repository lightweight.

## Pipeline Stages

1. **`voucher_crawler.py`** — Fetches listing and detail pages via `requests` + `BeautifulSoup4` into `dataCrawl.csv`.
2. **`normalizer.py`** — Cleans prices, validity dates, and category mappings into `vouchers.csv` and `categories.csv`.
3. **`generate_partners.py`** — Synthesizes normalized partner brands, owner user records (`users.csv`), `partners.csv`, and `branches.csv`, then backfills `partner_id` on `vouchers.csv`.
4. **`fill_missing_data.py`** — Populates sale windows, deterministic stock tiers, and `voucher_product_branches.csv`.
5. **`pipeline.py`** — End-to-end CLI orchestrator chaining stages 1–4.

## Prerequisites & Usage

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install requests beautifulsoup4 bcrypt

# Run the pipeline against a target directory
python3 crawl/pipeline.py --help
```
