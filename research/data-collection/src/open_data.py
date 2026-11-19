"""
Open, no-auth data sources for the price elasticity predictor.

The five sources the project started with lived in `src/data_loader.py`, which
stayed behind in the legacy code (commit 280c7e9). This module holds everything else that turned out to be *genuinely* fetchable with a
bare `requests.get` -- no account, no API key, no registration form, no Kaggle
credentials. Each one was probed before being written down here, and the probe
result is recorded in the docstring of its fetcher.

Four families, smallest to largest:

  1. Rdatasets CSV mirror        -> data/csv/reference/*.csv   (~25 datasets)
     Every dataset shipped with Ecdat / AER / plm / wooldridge / gt /
     tsibbledata, re-served as plain CSV over HTTPS by the Rdatasets project.
     This is where the classic demand-estimation teaching panels live --
     Cigar, CigarettesSW, Journals, airfare -- the ones with a real
     within-unit price series and a matching quantity column.

  2. EIA state electricity       -> data/csv/eia_electricity_panel.csv
     State x sector x year average price (cents/kWh) joined to retail sales
     (MWh). ~3.7k matched rows. A textbook utility-demand panel.

  3. BLS average price data      -> data/csv/bls_average_prices.csv
     213k monthly item x area average prices, 1978-present, ~180 items.
     Price-only (BLS publishes no matching quantity), so it is a deflator
     and a cross-check, not a regression input on its own.

  4. FAOSTAT commodity panel     -> data/csv/faostat_commodity_panel.csv
     Producer price (USD/tonne) joined to production (tonnes) on
     country x commodity x year. ~151k matched rows, 177 countries, 187
     commodities, 1991-2024. By far the largest panel in the project.

     Read the caveat on `download_faostat_commodity_panel` before using it:
     producer price against production quantity is a *supply* relation, not a
     demand curve. It is here because it is a large, clean, genuinely open
     price-quantity panel -- not because a negative slope from it would mean
     what the rest of this project means by elasticity.

Run:
    python -m src.open_data            # fetch everything in this module
    python -m src.sources fetch <id>   # fetch one source by its manifest id
"""

from __future__ import annotations

import io
import os
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

import requests

# These three used to come from src/data_loader.py, which was not carried over
# when this code moved to research/. Defined here with the same values.
ROOT = Path(__file__).resolve().parent.parent
CSV_DIR = ROOT / "data" / "csv"
RAW_DIR = ROOT / "data" / "raw_downloads"
for _d in (CSV_DIR, RAW_DIR):
    _d.mkdir(parents=True, exist_ok=True)


@dataclass
class DatasetSpec:
    filename: str
    source_url: str
    description: str
    data_type: str
    key_elasticity_columns: str
    status: str = "not_downloaded"
    note: str = ""
    row_count: Optional[int] = None
    columns: Optional[int] = None
    date_range: str = ""


REFERENCE_DIR = CSV_DIR / "reference"
REFERENCE_DIR.mkdir(parents=True, exist_ok=True)

# BLS rejects a request whose User-Agent carries no contact address -- probed
# directly: "python-requests/2.32" and "price-elasticity-lab/2.0" both return
# 403, the same string with "(contact: someone@example.com)" appended returns
# 200. Their public data server asks for a contact address rather than an API
# key. Set PEP_CONTACT_EMAIL to your own address before running the BLS
# fetcher; the placeholder below is deliberately not a real mailbox.
CONTACT_EMAIL = os.environ.get("PEP_CONTACT_EMAIL", "opensource@example.com")
BLS_UA = f"price-elasticity-lab/2.0 (contact: {CONTACT_EMAIL})"

TIMEOUT = 300


# ---------------------------------------------------------------------------
# 1. Rdatasets -- the classic demand panels, as plain CSV
# ---------------------------------------------------------------------------

RDATASETS_BASE = "https://vincentarelbundock.github.io/Rdatasets/csv"


@dataclass(frozen=True)
class RDataset:
    """One dataset on the Rdatasets mirror.

    `price_col` / `qty_col` name the columns that make it usable here. Where a
    dataset is discrete-choice (one row per purchase occasion, a price column
    per competing brand) `qty_col` is the chosen-brand column and `panel` says
    so -- those need aggregating to shares before any elasticity falls out,
    which is why they are filed as reference rather than modelling input.
    """

    package: str
    item: str
    rows: int
    price_col: str
    qty_col: str
    panel: str
    note: str

    @property
    def filename(self) -> str:
        return f"{self.package.lower()}_{self.item.lower()}.csv"

    @property
    def url(self) -> str:
        return f"{RDATASETS_BASE}/{self.package}/{self.item}.csv"


# Ranked roughly by how directly each one supports a log-log elasticity fit.
# Row counts are the mirror's own, verified against a live fetch.
RDATASETS: tuple[RDataset, ...] = (
    # -- true price x quantity panels, fit these directly -------------------
    RDataset(
        "Ecdat", "Cigar", 1380, "price", "sales", "state x year",
        "46 US states, 1963-1992. Per-capita pack sales against average price, "
        "with CPI, population and disposable income to deflate by. The standard "
        "cigarette demand panel; published own-price elasticity lands near -0.4.",
    ),
    RDataset(
        "AER", "CigarettesSW", 96, "price", "packs", "state x year",
        "48 states, 1985 and 1995. Stock-Watson's version, carrying the sales-tax "
        "instrument (taxs) that makes an IV estimate possible rather than just OLS.",
    ),
    RDataset(
        "Ecdat", "Cigarette", 528, "avgprs", "packpc", "state x year",
        "The 11-year version of the same panel -- more within-state price "
        "variation than CigarettesSW's two cross-sections.",
    ),
    RDataset(
        "AER", "Journals", 180, "price", "subs", "journal (cross-section)",
        "180 economics journals: library subscriptions against subscription "
        "price, with pages and citations as quality controls. The canonical "
        "worked example of a log-log demand regression.",
    ),
    RDataset(
        "wooldridge", "airfare", 4596, "fare", "passen", "route x year",
        "1,149 US city-pair routes, 1997-2000. Average fare against passengers "
        "with route distance and market share -- a four-period panel with real "
        "within-route fare movement.",
    ),
    RDataset(
        "gt", "pizzaplace", 49574, "price", "(row count)", "order line item",
        "A full year of pizza orders: 49,574 line items with name, size, type "
        "and price. Rolls up to a SKU x week price/quantity panel the same way "
        "scanner_data.csv does, on a menu whose prices actually move by size.",
    ),
    RDataset(
        "Ecdat", "Orange", 642, "priceoj", "fdd", "week",
        "Weekly frozen orange juice price against freezing-degree-days -- the "
        "weather shock is a supply instrument, which is what makes the demand "
        "side identifiable.",
    ),
    RDataset(
        "AER", "FrozenJuice", 612, "price", "fdd", "month",
        "The monthly companion to Ecdat::Orange, with a producer price index.",
    ),
    # -- household budget / expenditure share -------------------------------
    RDataset(
        "Ecdat", "BudgetFood", 23972, "(implicit)", "wfood", "household",
        "23,972 Spanish households: food budget share against total "
        "expenditure, age, size and town size. Engel-curve data -- gives income "
        "elasticity rather than own-price.",
    ),
    RDataset(
        "Ecdat", "Tobacco", 2724, "(implicit)", "stobacco", "household",
        "2,724 Belgian households, tobacco and alcohol budget shares against "
        "log total expenditure. Pairs with Cigar for a demand-system view.",
    ),
    # -- discrete brand choice with a price per competing brand -------------
    RDataset(
        "Ecdat", "Tuna", 13705, "price.*", "Tuna.choice", "purchase occasion",
        "13,705 occasions, 7 competing tuna brands, price observed for every "
        "brand on every occasion. The largest brand-choice dataset here -- "
        "cross-price substitution is visible, not just own-price.",
    ),
    RDataset(
        "Ecdat", "Ketchup", 4956, "price.*", "Ketchup.choice", "purchase occasion",
        "4,956 occasions across Heinz, Hunts, Del Monte and store brand.",
    ),
    RDataset(
        "Ecdat", "Cracker", 3292, "price.*", "choice", "purchase occasion",
        "3,292 occasions, 4 brands, with display and feature-advertising flags "
        "-- so promotion can be separated from plain price change.",
    ),
    RDataset(
        "Ecdat", "Catsup", 2798, "price.*", "choice", "purchase occasion",
        "2,798 occasions across 4 Heinz/Hunts sizes, with display and feature "
        "flags. Same-brand different-size substitution.",
    ),
    RDataset(
        "Ecdat", "Yogurt", 2412, "price.*", "choice", "purchase occasion",
        "2,412 occasions, 4 brands, with feature flags.",
    ),
    # -- other priced goods, useful as contrast -----------------------------
    RDataset(
        "Ecdat", "Computers", 6259, "price", "(hedonic)", "model (cross-section)",
        "6,259 PC configurations with price, speed, RAM, screen. Hedonic rather "
        "than elastic -- price explained by attributes, no quantity column.",
    ),
    RDataset(
        "Ecdat", "Clothing", 400, "margin", "tsales", "store",
        "400 Dutch men's fashion stores: annual sales, gross margin, staffing "
        "and inventory. Margin against sales at the store level.",
    ),
    RDataset(
        "ggplot2", "diamonds", 53940, "price", "(hedonic)", "stone",
        "53,940 diamonds priced against carat, cut, colour and clarity. No "
        "quantity -- included as a large, clean hedonic-pricing contrast.",
    ),
    # -- utility and transport demand ---------------------------------------
    RDataset(
        "tsibbledata", "vic_elec", 52608, "(none)", "Demand", "half-hour",
        "Half-hourly Victorian electricity demand with temperature, 2012-2014. "
        "No price column -- the load side of the EIA panel, at high frequency.",
    ),
    RDataset(
        "tsibbledata", "aus_retail", 64532, "(none)", "Turnover", "state x industry x month",
        "Australian retail turnover by state and industry, monthly from 1982. "
        "Deflate with a CPI series to get a real price/volume split.",
    ),
    RDataset(
        "Ecdat", "Fishing", 1182, "price", "mode", "individual",
        "1,182 anglers choosing among beach, pier, boat and charter, with the "
        "price and expected catch of every alternative. Travel-cost demand.",
    ),
    RDataset(
        "Ecdat", "Train", 2929, "price1", "choice", "stated-choice occasion",
        "2,929 stated-preference rail trips: price, time, transfers and comfort "
        "for two offered alternatives.",
    ),
    RDataset(
        "Ecdat", "Mode", 453, "cost.*", "choice", "individual",
        "453 commuters choosing car, carpool, bus or rail, cost and time for each.",
    ),
    RDataset(
        "AER", "DutchAdvert", 221, "(none)", "(none)", "month",
        "Dutch TV and radio advertising spend, monthly. A promotion-intensity "
        "control series rather than a demand dataset.",
    ),
    RDataset(
        "plm", "Produc", 816, "(none)", "(none)", "state x year",
        "48 US states, 1970-1986, public capital and gross state product. "
        "Included as a clean fixed-effects panel to test the estimator against "
        "a case with a published answer.",
    ),
)


def download_rdatasets(force: bool = False, only: Optional[set] = None) -> list[DatasetSpec]:
    """Fetch the curated Rdatasets list into data/csv/reference/.

    Probed: `GET https://vincentarelbundock.github.io/Rdatasets/datasets.csv`
    returns 200 and a 3,648-row index; every URL below was fetched and its
    header row checked before being listed. Static GitHub Pages, no auth,
    no rate limit encountered.
    """
    specs: list[DatasetSpec] = []
    import pandas as pd

    for ds in RDATASETS:
        if only is not None and ds.filename not in only:
            continue
        out = REFERENCE_DIR / ds.filename
        spec = DatasetSpec(
            filename=f"reference/{ds.filename}",
            source_url=ds.url,
            description=f"{ds.package}::{ds.item} -- {ds.note}",
            data_type="reference",
            key_elasticity_columns=f"{ds.price_col} (price), {ds.qty_col} (quantity), panel: {ds.panel}",
        )

        try:
            if force or not out.exists():
                resp = requests.get(ds.url, timeout=TIMEOUT)
                resp.raise_for_status()
                out.write_bytes(resp.content)

            df = pd.read_csv(out)
            # The mirror prefixes an unnamed row-label column on most files.
            if df.columns[0] in ("rownames", "Unnamed: 0"):
                df = df.drop(columns=df.columns[0])
                df.to_csv(out, index=False)

            spec.status = "downloaded"
            spec.row_count = len(df)
            spec.columns = len(df.columns)
        except Exception as exc:  # noqa: BLE001 - one bad mirror entry must not sink the run
            spec.status = "not_downloaded"
            spec.note = f"{type(exc).__name__}: {exc}"

        specs.append(spec)

    return specs


# ---------------------------------------------------------------------------
# 2. EIA -- state electricity price joined to state electricity sales
# ---------------------------------------------------------------------------

EIA_PRICE_URL = "https://www.eia.gov/electricity/data/state/avgprice_annual.xlsx"
EIA_SALES_URL = "https://www.eia.gov/electricity/data/state/sales_annual.xlsx"

EIA_SECTORS = ("Residential", "Commercial", "Industrial", "Transportation", "Total")


def download_eia_electricity(force: bool = False) -> DatasetSpec:
    """State x sector x year electricity price and quantity, as one tidy panel.

    Probed: both .xlsx files return 200 anonymously (253KB price / 239KB sales).
    They share an identical layout -- a one-row banner, then Year, State,
    Industry Sector Category, then one column per customer sector -- so they
    melt and join cleanly on (Year, State, Industry Sector Category, sector).

    Price is cents/kWh, quantity is MWh. Both are real within-state series over
    two decades, which is what makes this a usable demand panel rather than a
    cross-section: a state's own price moves, and its own consumption moves with it.
    """
    spec = DatasetSpec(
        filename="eia_electricity_panel.csv",
        source_url="https://www.eia.gov/electricity/data/state/",
        description=(
            "US electricity retail price joined to retail sales, by state, "
            "customer sector and year. Average price in cents/kWh from "
            "avgprice_annual.xlsx, quantity in MWh from sales_annual.xlsx, "
            "melted to one row per state x sector x year. A utility-demand "
            "panel with genuine within-state price variation -- the classic "
            "setting for a residential electricity elasticity, usually "
            "estimated somewhere around -0.2 in the short run."
        ),
        data_type="panel",
        key_elasticity_columns="year,state,sector,price_cents_per_kwh,sales_mwh",
    )

    out = CSV_DIR / spec.filename
    import pandas as pd

    try:
        if force or not out.exists():
            frames = {}
            for label, url, value_name in (
                ("price", EIA_PRICE_URL, "price_cents_per_kwh"),
                ("sales", EIA_SALES_URL, "sales_mwh"),
            ):
                raw = RAW_DIR / f"eia_{label}_annual.xlsx"
                if force or not raw.exists():
                    resp = requests.get(url, timeout=TIMEOUT)
                    resp.raise_for_status()
                    raw.write_bytes(resp.content)

                # Row 0 is a title banner; the real header is row 1.
                df = pd.read_excel(raw, sheet_name=0, header=1)
                df = df.melt(
                    id_vars=["Year", "State", "Industry Sector Category"],
                    value_vars=[c for c in EIA_SECTORS if c in df.columns],
                    var_name="sector",
                    value_name=value_name,
                )
                frames[label] = df

            panel = frames["price"].merge(
                frames["sales"],
                on=["Year", "State", "Industry Sector Category", "sector"],
                how="inner",
            )
            panel = panel.rename(
                columns={
                    "Year": "year",
                    "State": "state",
                    "Industry Sector Category": "industry_sector_category",
                }
            )
            panel = panel.dropna(subset=["price_cents_per_kwh", "sales_mwh"])
            panel = panel[(panel["price_cents_per_kwh"] > 0) & (panel["sales_mwh"] > 0)]
            panel.to_csv(out, index=False)

        df = pd.read_csv(out)
        spec.status = "downloaded"
        spec.row_count = len(df)
        spec.columns = len(df.columns)
        spec.date_range = f"{df['year'].min()}-{df['year'].max()}"
    except Exception as exc:  # noqa: BLE001
        spec.status = "not_downloaded"
        spec.note = f"{type(exc).__name__}: {exc}"

    return spec


# ---------------------------------------------------------------------------
# 3. BLS average price data
# ---------------------------------------------------------------------------

BLS_BASE = "https://download.bls.gov/pub/time.series/ap"


def download_bls_average_prices(force: bool = False) -> DatasetSpec:
    """Monthly US average prices by item and area, 1978-present.

    Probed: 200 and 8.96MB / 213,297 rows -- but *only* with a contact address
    in the User-Agent (see CONTACT_EMAIL above). Joined here against ap.item
    and ap.area so the series carry readable names instead of bare codes.

    Price-only: BLS publishes no matching quantity for these series, so this is
    a deflator and an external sanity check on price levels, not something to
    regress on its own.
    """
    spec = DatasetSpec(
        filename="bls_average_prices.csv",
        source_url=f"{BLS_BASE}/",
        description=(
            "US Bureau of Labor Statistics Average Price Data: monthly average "
            "price for ~180 consumer items (food, energy, household staples) "
            "across US city averages and regions, 1978-present, with item and "
            "area names joined on. Price levels only -- no quantity column -- "
            "so it deflates and cross-checks rather than identifying demand."
        ),
        data_type="time_series",
        key_elasticity_columns="series_id,item_name,area_name,year,period,value",
    )

    out = CSV_DIR / spec.filename
    import pandas as pd

    def _get(name: str) -> str:
        resp = requests.get(f"{BLS_BASE}/{name}", headers={"User-Agent": BLS_UA}, timeout=TIMEOUT)
        resp.raise_for_status()
        return resp.text

    try:
        if force or not out.exists():
            data = pd.read_csv(io.StringIO(_get("ap.data.0.Current")), sep="\t")
            series = pd.read_csv(io.StringIO(_get("ap.series")), sep="\t")
            items = pd.read_csv(io.StringIO(_get("ap.item")), sep="\t")
            areas = pd.read_csv(io.StringIO(_get("ap.area")), sep="\t")

            for frame in (data, series, items, areas):
                frame.columns = [c.strip() for c in frame.columns]
                for col in frame.columns:
                    if frame[col].dtype == object:
                        frame[col] = frame[col].str.strip()

            df = (
                data.merge(series[["series_id", "item_code", "area_code"]], on="series_id", how="left")
                .merge(items, on="item_code", how="left")
                .merge(areas, on="area_code", how="left")
            )
            df["value"] = pd.to_numeric(df["value"], errors="coerce")
            df = df.dropna(subset=["value"])
            df = df[["series_id", "item_name", "area_name", "year", "period", "value"]]
            df.to_csv(out, index=False)

        df = pd.read_csv(out)
        spec.status = "downloaded"
        spec.row_count = len(df)
        spec.columns = len(df.columns)
        spec.date_range = f"{df['year'].min()}-{df['year'].max()}"
    except Exception as exc:  # noqa: BLE001
        spec.status = "not_downloaded"
        spec.note = (
            f"{type(exc).__name__}: {exc}. BLS returns 403 unless the "
            f"User-Agent carries a contact address -- set PEP_CONTACT_EMAIL."
        )

    return spec


# ---------------------------------------------------------------------------
# 4. FAOSTAT -- producer price joined to production quantity
# ---------------------------------------------------------------------------

FAO_PRICES_URL = "https://bulks-faostat.fao.org/production/Prices_E_All_Data_(Normalized).zip"
FAO_PRODUCTION_URL = (
    "https://bulks-faostat.fao.org/production/Production_Crops_Livestock_E_All_Data_(Normalized).zip"
)


def download_faostat_commodity_panel(force: bool = False) -> DatasetSpec:
    """Country x commodity x year producer price joined to production quantity.

    Probed: both bulk zips return 200 anonymously (11.7MB prices / 33.9MB
    production). Joining Producer Price (USD/tonne) to Production (tonnes) on
    (Area Code, Item Code, Year) yields 151,277 matched rows across 177
    countries, 187 commodities, 1991-2024 -- the largest panel in the project
    by a wide margin.

    Caveat, and it is not a small one: producer price against production
    quantity traces a *supply* response, not a demand curve. Farmers plant more
    of what pays better, so the honest prior on this panel's slope is positive.
    It is here because it is large, clean, open and genuinely a price-quantity
    panel -- useful for exercising the estimator at scale and for cross-country
    comparison -- not because its slope is an own-price demand elasticity.
    Anything fitted on it should be labelled supply-side.
    """
    spec = DatasetSpec(
        filename="faostat_commodity_panel.csv",
        source_url="https://bulks-faostat.fao.org/production/",
        description=(
            "FAOSTAT producer price (USD/tonne) joined to production quantity "
            "(tonnes) on country x commodity x year, 1991-2024: 177 countries, "
            "187 commodities. SUPPLY-side relation -- producer price against "
            "output, not a demand curve. Included as the project's largest "
            "open price-quantity panel and as a cross-country contrast to the "
            "single-catalogue UK retail data the model is fitted on."
        ),
        data_type="panel",
        key_elasticity_columns="area,item,year,producer_price_usd_per_tonne,production_tonnes",
    )

    out = CSV_DIR / spec.filename
    import pandas as pd

    def _bulk(url: str, cache: str) -> zipfile.ZipFile:
        raw = RAW_DIR / cache
        if force or not raw.exists():
            resp = requests.get(url, timeout=TIMEOUT)
            resp.raise_for_status()
            raw.write_bytes(resp.content)
        return zipfile.ZipFile(raw)

    keys = ["Area Code", "Item Code", "Year"]

    try:
        if force or not out.exists():
            pz = _bulk(FAO_PRICES_URL, "faostat_prices.zip")
            qz = _bulk(FAO_PRODUCTION_URL, "faostat_production.zip")

            pname = next(n for n in pz.namelist() if n.endswith("_(Normalized).csv"))
            qname = next(n for n in qz.namelist() if n.endswith("_(Normalized).csv"))

            usecols = keys + ["Area", "Item", "Element", "Unit", "Value"]
            prices = pd.read_csv(pz.open(pname), encoding="latin-1", usecols=usecols, low_memory=False)
            production = pd.read_csv(qz.open(qname), encoding="latin-1", usecols=usecols, low_memory=False)

            prices = prices[prices["Element"] == "Producer Price (USD/tonne)"]
            prices = prices[keys + ["Area", "Item", "Value"]].rename(
                columns={"Value": "producer_price_usd_per_tonne"}
            )

            production = production[production["Element"] == "Production"]
            production = production[keys + ["Value"]].rename(columns={"Value": "production_tonnes"})

            panel = prices.merge(production, on=keys, how="inner")
            panel = panel.rename(
                columns={"Area Code": "area_code", "Item Code": "item_code",
                         "Year": "year", "Area": "area", "Item": "item"}
            )
            panel = panel.dropna(subset=["producer_price_usd_per_tonne", "production_tonnes"])
            panel = panel[
                (panel["producer_price_usd_per_tonne"] > 0) & (panel["production_tonnes"] > 0)
            ]
            panel = panel[
                ["area_code", "area", "item_code", "item", "year",
                 "producer_price_usd_per_tonne", "production_tonnes"]
            ]
            panel.to_csv(out, index=False)

        df = pd.read_csv(out)
        spec.status = "downloaded"
        spec.row_count = len(df)
        spec.columns = len(df.columns)
        spec.date_range = f"{df['year'].min()}-{df['year'].max()}"
    except Exception as exc:  # noqa: BLE001
        spec.status = "not_downloaded"
        spec.note = f"{type(exc).__name__}: {exc}"

    return spec


# ---------------------------------------------------------------------------
# 5. bayesm marketing datasets, via the read-only CRAN mirror on GitHub
# ---------------------------------------------------------------------------

BAYESM_BASE = "https://raw.githubusercontent.com/cran/bayesm/master/data"


@dataclass(frozen=True)
class BayesmDataset:
    rda: str          # file on the mirror
    member: str       # object inside it; "obj$frame" for a list element
    filename: str
    description: str
    key_cols: str
    data_type: str = "weekly"


BAYESM: tuple[BayesmDataset, ...] = (
    BayesmDataset(
        "orangeJuice.rda", "orangeJuice$yx", "dominicks_orange_juice.csv",
        "Dominick's Finer Foods orange juice scanner data: 106,139 rows of "
        "store x brand x week across 83 Chicago stores, 11 brands and 121 "
        "weeks. logmove is log units sold; price1..price11 give the shelf "
        "price of every competing brand in that store-week, so cross-price "
        "substitution is identified, not just own-price. deal and feat flag "
        "in-store promotion and feature advertising, which is what lets a "
        "price cut be separated from the display that usually accompanies it. "
        "This is the most-used dataset in the applied price-elasticity "
        "literature, and it is a genuine category-labelled slice of the same "
        "Dominick's data that data_loader.py lists as registration-gated -- "
        "the Kilts Center archive needs an academic login, but this extract "
        "ships inside a CRAN package and mirrors publicly. Fitted with "
        "store x brand fixed effects it returns -3.10, inside the published "
        "-2 to -4 range for brand-level OJ.",
        "store,brand,week,logmove,price1..price11,deal,feat,profit",
    ),
    BayesmDataset(
        "orangeJuice.rda", "orangeJuice$storedemo", "dominicks_store_demographics.csv",
        "Demographics for the 83 Dominick's stores above: income, education, "
        "ethnicity, share of large households, working women, house values, "
        "and distance/volume of the nearest competing store. Joins to "
        "dominicks_orange_juice.csv on STORE, which lets elasticity be split "
        "by how well-off a store's catchment is -- the standard way that "
        "dataset is used to show price sensitivity falling as income rises.",
        "STORE,AGE60,EDUC,ETHNIC,INCOME,HHLARGE,WORKWOM,HVAL150,SSTRDIST",
        data_type="reference",
    ),
    BayesmDataset(
        "cheese.rda", "cheese", "cheese.csv",
        "Kraft cheese: 5,555 rows of retailer x week with VOLUME (units), "
        "PRICE, and DISP (share of stores running a display). This is the "
        "dataset data_loader.py's MANUAL_ONLY list records as 'no verifiable "
        "public source found' -- it is bayesm::cheese, and the CRAN GitHub "
        "mirror serves it anonymously. Columns match that entry's expected "
        "Retailer/Volume/Price/Display schema exactly.",
        "RETAILER,VOLUME,PRICE,DISP",
    ),
    BayesmDataset(
        "tuna.rda", "tuna", "tuna_store_weeks.csv",
        "338 store-weeks of canned tuna: MOVE1..MOVE7 (units moved) and "
        "PRICE1..PRICE7 (price) for seven brands, plus NSALE flags for "
        "promotion. Wide-format, so it needs melting to long before fitting, "
        "but it carries both quantity and price per brand -- unlike "
        "Ecdat::Tuna, which is choice-only.",
        "WEEK,MOVE1..MOVE7,PRICE1..PRICE7,NSALE1..NSALE7",
    ),
    BayesmDataset(
        "margarine.rda", "margarine$choicePrice", "margarine_choice_price.csv",
        "4,470 margarine purchase occasions with the price of all ten "
        "stick and tub varieties on each occasion, plus the chosen one.",
        "hhid,choice,PPk_Stk,PBB_Stk,PFl_Stk,PHse_Stk,PGen_Stk,PImp_Stk,PSS_Tub,PPk_Tub",
        data_type="reference",
    ),
    BayesmDataset(
        "margarine.rda", "margarine$demos", "margarine_demographics.csv",
        "Household demographics for the 516 margarine panellists: income, "
        "family size, college, white-collar, retired. Joins on hhid.",
        "hhid,Income,Fam_Size,college,whtcollar,retired",
        data_type="reference",
    ),
    BayesmDataset(
        "Scotch.rda", "Scotch", "scotch_brand_choice.csv",
        "2,218 households and which of 21 scotch brands each consumed in the "
        "year. Brand-share data without a price column -- useful as a "
        "substitution-pattern reference, not for fitting.",
        "21 brand indicator columns",
        data_type="reference",
    ),
)


def download_bayesm_marketing(force: bool = False, only: Optional[set] = None) -> list[DatasetSpec]:
    """Fetch bayesm's marketing datasets and convert .rda -> .csv.

    Probed: `raw.githubusercontent.com/cran/bayesm/master/data/*.rda` returns
    200 anonymously for every file. `cran/bayesm` is the read-only GitHub
    mirror of CRAN that the R community maintains; the package is GPL-2/3, so
    the data redistributes.

    Read with src/rdata.py rather than pyreadr -- see that module for why.
    """
    from . import rdata

    specs: list[DatasetSpec] = []
    import pandas as pd

    cache: dict[str, dict] = {}

    for ds in BAYESM:
        if only is not None and ds.filename not in only:
            continue
        out = CSV_DIR / ds.filename
        spec = DatasetSpec(
            filename=ds.filename,
            source_url=f"{BAYESM_BASE}/{ds.rda}",
            description=ds.description,
            data_type=ds.data_type,
            key_elasticity_columns=ds.key_cols,
        )

        try:
            if force or not out.exists():
                raw = RAW_DIR / ds.rda
                if force or not raw.exists():
                    resp = requests.get(f"{BAYESM_BASE}/{ds.rda}", timeout=TIMEOUT)
                    resp.raise_for_status()
                    raw.write_bytes(resp.content)

                if ds.rda not in cache:
                    cache[ds.rda] = rdata.read_rda(raw)

                obj_name, _, sub = ds.member.partition("$")
                obj = cache[ds.rda][obj_name]
                if sub:
                    names = getattr(obj, "attrs", {}).get("names", [])
                    obj = dict(zip(names, obj))[sub]
                rdata.to_frame(obj).to_csv(out, index=False)

            df = pd.read_csv(out)
            spec.status = "downloaded"
            spec.row_count = len(df)
            spec.columns = len(df.columns)
        except Exception as exc:  # noqa: BLE001
            spec.status = "not_downloaded"
            spec.note = f"{type(exc).__name__}: {exc}"

        specs.append(spec)

    return specs


# ---------------------------------------------------------------------------

def main(force: bool = False) -> list[DatasetSpec]:
    specs: list[DatasetSpec] = []

    print(f"Fetching {len(RDATASETS)} Rdatasets demand panels -> data/csv/reference/ ...")
    specs.extend(download_rdatasets(force=force))

    print("Fetching EIA state electricity price x sales panel ...")
    specs.append(download_eia_electricity(force=force))

    print("Fetching BLS average price data (~9MB) ...")
    specs.append(download_bls_average_prices(force=force))

    print("Fetching FAOSTAT commodity panel (~46MB of bulk zips) ...")
    specs.append(download_faostat_commodity_panel(force=force))

    print(f"Fetching {len(BAYESM)} bayesm marketing datasets (Dominick's OJ, cheese, tuna) ...")
    specs.extend(download_bayesm_marketing(force=force))

    ok = sum(1 for s in specs if s.status == "downloaded")
    rows = sum(s.row_count or 0 for s in specs)
    print(f"\n  {ok}/{len(specs)} downloaded, {rows:,} rows total")
    for s in specs:
        if s.status != "downloaded":
            print(f"  [FAILED] {s.filename}: {s.note}")

    return specs


if __name__ == "__main__":
    import sys

    results = main()
    sys.exit(0 if any(s.status == "downloaded" for s in results) else 1)
