"""
Fits real log-log price-elasticity estimates from data/csv/scanner_data.csv
(UCI Online Retail II) and writes the artifacts src/api.py loads at startup:

  - data/processed/elasticity_results.json  (overall + by_category + excluded)
  - data/processed/products.json            (per-SKU directory for /products)

Methodology
-----------
The UCI dataset has no category field, only a free-text Description, so
categories are assigned with keyword rules (see CATEGORY_RULES) -- a
heuristic, not ground truth. That's disclosed in the output's `methodology`
block and in /methodology.

Elasticity is estimated with a within (fixed-effects) log-log regression:
for each SKU, transactions are aggregated to weekly (quantity, quantity-
weighted average price), then both log(quantity) and log(price) are
demeaned within SKU. This removes each product's baseline popularity/price
level so the pooled slope reflects how *changes* in a SKU's own price
relate to changes in its own quantity, not just "expensive SKUs sell less"
cross-sectional variation. It's still descriptive/observational, not causal
-- price isn't randomly assigned here -- which is why every API response
carries that caveat.

Run: python -m src.build_elasticity_model
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
CSV_PATH = ROOT / "data" / "csv" / "scanner_data.csv"
OUT_DIR = ROOT / "data" / "processed"
OUT_DIR.mkdir(parents=True, exist_ok=True)

NON_PRODUCT_CODES = {
    "POST", "DOT", "M", "C2", "D", "S", "B", "BANK CHARGES", "ADJUST",
    "ADJUST2", "AMAZONFEE", "CRUK", "TEST001", "PADS",
}

JUNK_DESCRIPTION_RE = re.compile(
    r"\b(ebay|update|amazon|damag|fault|missing|crushed|thrown away|"
    r"wrong code|lost|check\??|sold as set|smashed|\?\?|adjustment|"
    r"barcode|mixed up|found|showroom|sample|display|manual)\b",
    re.IGNORECASE,
)

# Checked in order; first match wins. Heuristic keyword categorization --
# the UCI dataset ships no official category field.
CATEGORY_RULES: list[tuple[str, re.Pattern]] = [
    ("Christmas & Seasonal", re.compile(r"CHRISTMAS|XMAS|ADVENT|EASTER|HALLOWE'?EN|VALENTINE", re.I)),
    ("Home Decor & Lighting", re.compile(r"LIGHT|LANTERN|CANDLE|T-?LIGHT|ORNAMENT|HANGING|DECORATION|MIRROR|\bCLOCK\b|FRAME", re.I)),
    ("Kitchen & Dining", re.compile(r"CAKE|\bMUG\b|PLATE|\bBOWL\b|\bJAR\b|\bTIN\b|TEAPOT|CUTLERY|KITCHEN|LUNCH BAG|BAKING|\bSPOON\b|\bFORK\b|\bKNIFE\b|APRON", re.I)),
    ("Stationery & Cards", re.compile(r"\bCARD\b|\bPAPER\b|\bPEN\b|PENCIL|NOTEBOOK|ENVELOPE|STICKER|GIFT ?WRAP|RIBBON|\bTAPE\b", re.I)),
    ("Toys & Games", re.compile(r"\bTOY\b|\bGAME\b|PUZZLE|\bDOLL\b|TEDDY|BALLOON", re.I)),
    ("Jewelry & Accessories", re.compile(r"NECKLACE|BRACELET|\bRING\b|EARRING|BROOCH|HAIR ?CLIP|HAIR ?BAND", re.I)),
    ("Bath & Body", re.compile(r"\bSOAP\b|\bTOWEL\b|\bBATH\b|SPONGE", re.I)),
    ("Garden & Outdoor", re.compile(r"GARDEN|PLANT POT|OUTDOOR|WATERING", re.I)),
    ("Textiles & Bedding", re.compile(r"CUSHION|BLANKET|\bTHROW\b|CURTAIN|DOORMAT|\bRUG\b", re.I)),
    ("Signs & Wall Art", re.compile(r"\bSIGN\b|WALL ART|PLAQUE|POSTER", re.I)),
    ("Bags & Storage", re.compile(r"\bBAG\b|BASKET|\bBOX\b|STORAGE|POUCH", re.I)),
]

# Second pass: only consulted when CATEGORY_RULES above found nothing, so every product
# that was already categorized keeps its category. Covers homeware/gift SKUs the first
# pass missed (lampshades, drawer knobs, glassware, incense, artificial flowers ...) and
# adds Fragrance & Candles, Artificial Flowers & Plants, Party & Celebration,
# Hardware & Furniture, Electronics & Gadgets. First match wins.
SECOND_PASS_RULES: list[tuple[str, re.Pattern]] = [
 ("Artificial Flowers & Plants", re.compile(r"ARTIFICIAL|ARTIIFCIAL|ART FLOWER|DELPHINIUM|ALLIUM|FOXGLOVE|ANEMONE|HYDRANG|CHRYSANTHEM|PEONY|PEONIES|WREATH|BOUQUET|ORCHID|FOLIAGE", re.I)),
 ("Fragrance & Candles", re.compile(r"INCENSE|FRAGRANCE|\bSCENT\b|SCENTED|POTPOURRI|OIL BURNER|AROMA|DIFFUSER|\bWAX\b", re.I)),
 ("Christmas & Seasonal", re.compile(r"GOOSE FEATHER TREE|REINDEER|BAUBLE|SNOWMAN|SANTA|ROBIN|SNOWY|SNOWFLAKE|STOCKING|\bELF\b|TINSEL|PANETTONE|PANNETONE|NATIVITY|\bNOEL\b", re.I)),
 ("Toys & Games", re.compile(r"PLAYING CARDS|JIGSAW|SKITTLES|TOP TRUMPS|SPINNING TOPS?|DINOSAUR|STENCIL|SPACE (CADET|FROG|OWL|BOY)|MONSTER|ROBOT|INFLATABLE|SOLDIER|FARMYARD|DRAWING SLATE|BLOCK WORD|BUILDING|SQUISH|STRESS BALL|KALEIDOSCOPE|WHISTLE|SKIPPING|SEWING KIT|REPAIR KIT|NINJA|CRAFT|TATTOO|HOPSCOTCH|\bDOMINO|\bDICE\b|DISCO BALL|PUPPET|ROCKING HORSE|GLIDER|CRAWLIE|PLAYHOUSE|CEATURE|PATCHES|RUBBER DUCK|\bMASK\b", re.I)),
 ("Bath & Body", re.compile(r"HOT WATER BOTTLE|WASHBAG|WASH BAG|TOILET|TOOTHBRUSH|SLIPPER|\bBALM\b|LOTION|HAND WARMER|POCKET WARMER|HAND CREAM|NAIL|MANICURE|\bLIP\b|COSMETIC|MAKE ?UP|PERFUME|BATHROOM", re.I)),
 ("Party & Celebration", re.compile(r"PARTY|INVITE|BUNTING|CONFETTI|BANNER|WEDDING|BIRTHDAY|STREAMER|TOAST ITS|CAKE CASE|PIÑATA|PINATA|BALLOON|STRAWS|GREETING|\bCRACKER", re.I)),
 ("Textiles & Bedding", re.compile(r"TABLECLOTH|TABLE RUNNER|DOOR ?MAT|\bMAT\b|POUFFE|PONCHO|FLANNEL|FILLER PAD|FABRIC|PILLOW|QUILT|\bTOWELS?\b|TEATOWEL|TEA TOWEL|OVEN GLOVE|APRON|HAMMOCK|C/COVER|OVERALL|CUSHION COVER", re.I)),
 ("Garden & Outdoor", re.compile(r"HERB MARKER|\bSEEDS?\b|BIRD ?FEEDER|DOVECOTE|\bPAIL\b|GROW YOUR OWN|SOW 'N' GROW|BUCKET|WELLINGTON|TROWEL|WATERING|POTTING|PLANT", re.I)),
 ("Bags & Storage", re.compile(r"HANDBAG|BACKPACK|PURSE|WALLET|PASSPORT COVER|LUGGAGE TAG|SHOPPING BAG|SATCHEL|HOLDALL|TOTE|HAMPER|\bPOUCH|CASES\b|TRUNK|CRATE|STORAGE|CANNISTER|CANISTER|SCHOOL BAG|\bCHEST\b|\bBOX(ES)?\b", re.I)),
 ("Stationery & Cards", re.compile(r"\bWRAP\b|WRAPPING|\bCARDS?\b|CALENDAR|ALBUM|NOTEPAD|NOTEBOOK|ADDRESS BOOK|POCKET BOOK|EXERCISE BOOK|SKETCHBOOK|STATIONERY|WRITING SET|ERASER|(?<!\w)RUBBER|SCISSOR|HOLE PUNCH|TAPES?\b|RULER|STICKY|STICKERS?|PENCIL|\bPENS?\b|BOOK ?MARK|MEMO|JOURNAL|DIARY|LABEL|STAMP|CRAYON|CHALK|COLOURING|TICKET|PLANNER|BADGES|\bPAPER\b|GIFT TAG|\bTAGS?\b|TISSUES|SCRAP BOOK|MAGNETIC MEMO", re.I)),
 ("Electronics & Gadgets", re.compile(r"BOOMBOX|IPOD|\bUSB\b|SPEAKER|CALCULATOR|CAMERA|ELECTRONIC|\bMETER\b|RADIO|SILICON CUBE|\bLED\b|BATTERY", re.I)),
 ("Jewelry & Accessories", re.compile(r"BANGLE|BRACLET|BRACELET|NECKL|CHOKER|PENDANT|PHONE CHARM|\bCHARM\b|HAIR ?(GRIP|SLIDE|COMB|CLIP|BAND)|HAIRSLIDE|HAIR\b|TIARA|PARASOL|UMBRELLA|\bFAN\b|SCARF|SHAWL|SUNGLASS|SUNHAT|\bHAT\b|BROOCH|KEY ?RING|KEY FOB|EARRING|\bPONY\b|PONYTAIL|DIAMANTE CHAIN|\bLEIS\b|\bGRIP\b|SLIDE", re.I)),
 ("Home Decor & Lighting", re.compile(r"LAMPSHADE|\bLAMP\b|CHANDELIER|WINDSOCK|BIRD ?HOUSE|BIRD ?CAGE|BIRD ?TABLE|HEN HOUSE|DOORSTOP|NUMBER TILE|\bTILE\b|WINDMILL|GNOME|CAMPHOR|FIGURINE|BLACKBOARD|CHALKBOARD|SNOW ?GLOBE|MAGNETS?\b|MAGNETIC|FRIDGE|SWINGING|STANDING|HEART|VASE|STATUE|MOBILE\b|CHIME|DECOR|DECS\b|BOOKEND|PLANTER|TERRARIUM|FOLKART|BUDDHA|ANGEL|FAIRY|BUTTERFLY|CHERUB|\bOWL\b|\bGLOBE\b|CACTUS|MUSHROOM|\bSHELL\b|FELT|TRINKET|\bWALL\b|\bSIGN\b|LETTERS?\b|DOIL(Y|EY|IES)|PICTURE|CANVAS|\bSTAR\b|ROSETTE|CANOPY|MONEY BANK|PIGGY BANK|SPIRAL|GARLAND|GARLD|\bROSE\b|WICKER", re.I)),
 ("Kitchen & Dining", re.compile(r"GLASS|GOBLET|CHAMPAGNE|COCKTAIL|BOTTLE|\bCUPS?\b|SAUCER|\bTEA\b|COFFEE|COASTER|PLACEMAT|PANTRY|ROLLING PIN|SPOONS?\b|EGG|BISCUIT|\bJAM\b|\bDISH\b|PLATTER|\bJUGS?\b|BEAKER|TUMBLER|KETTLE|CHOPSTICK|CHOPPING|SALAD|FRYING|CHEESE|\bBUTTER\b|CONDIMENT|BREAD|BREAKFAST|POPCORN|PICNIC|SPICE|\bFOOD\b|NAPKIN|\bTRAYS?\b|MUFFIN|COOKIE|\bPIE\b|LUNCH|FLASK|SERVING|MEASURING|DECANTER|CARAFE|CUTLERY|SUGAR|TEACUP|WINE|BEER|CORK|STRAINER|WHISK|OVEN|BARREL|\bTINS?\b|SALT|PEPPER|GRATER|SHAKER|LADLE|\bSERVERS?\b|WASHING UP|ESPRESSO|EXPRESSO|COOK|DINER|BOWL|MATCHES|LOLLY|SNACK|\bPOT\b", re.I)),
 ("Hardware & Furniture", re.compile(r"KNOBS?\b|DRAWERKNOB|\bHOOKS?\b|HANGER|COAT ?RACK|\bRACK\b|SHELF|SHELVES|CABINET|DRAWER|SIDEBOARD|DRESSER|\bSTOOL|\bCHAIR|\bDESK\b|\bBENCH|\bTABLE\b|BRACKET|\bLOCK\b|LADDER|TOOL|SCREW|LAUNDRY|CLOTHES|\bPEGS?\b|IRONING|\bBROOM|\bBRUSH|DUSTER|\bBIN\b|STAND\b|HOLDER|ORGANI[SZ]ER|TIDY|TORCH|\bDOOR\b|\bBELL\b|HANDLE|CAMPING|FOLDING|UNIT\b", re.I)),
 ("Artificial Flowers & Plants", re.compile(r"FLOWERS?\b|SUNFLOWER|DAISY|DAISIES|BLOSSOM|LAVENDER|\bROSES?\b|\bFERN|LEIS", re.I)),
 ("Toys & Games", re.compile(r"\bANIMAL|\bKIT\b|PLAY\b|\bBALL\b|RABBIT|BUNNY|BUNNIES|BEAR\b|MONKEY|GECKO|\bFROG|\bDOG\b|\bCAT\b|DUCK|\bPIG\b|SHEEP|\bTOY|SPACE|GAME|PUZZLE|SLINKY|\bTOP\b|\bTOPS\b|\bDOLLY?\b|GIRL|BOY\b|DISNEY|CHARLIE AND LOLA|SQUEEZ|BABY", re.I)),
 # --- final pass: leftovers ---
 ("Electronics & Gadgets", re.compile(r"HEADPHONES", re.I)),
 ("Fragrance & Candles", re.compile(r"CAR FRESHENER", re.I)),
 ("Bath & Body", re.compile(r"SHOWER CAP", re.I)),
 ("Toys & Games", re.compile(r"SNAKE\s+SET|HELICOPTER|RACING CAR|FLYING DISC|LUDO|BINGO|NAUGHTS|KNITTING NANCY|MODELLING CLAY|WHEELBARROW|SPORTING FUN|CANARY|POODLE|\bLAMB\b|SNAKE SET|DOLPHIN|SOMBRERO|SANDCASTLE|SPADE|BUBBLES|NEEDLE SET|PAINT SET|CROCHET STRAWB|KNITTED HEN|CUDDLES", re.I)),
 ("Kitchen & Dining", re.compile(r"TOASTRACK|MILK PAN|COLANDER|\bMUGS?\b|CONTAINER|PASTA|BASIN", re.I)),
 ("Bags & Storage", re.compile(r"SHOPPER|RUCKSACK|TREASURE CHEST|CHESTS|RUCKSACK", re.I)),
 ("Stationery & Cards", re.compile(r"NOTE ?BOOKS|PAPERWEIGHT|POSTCARD|PHOTO A\b|TISSUE|GIFT VOUCHER", re.I)),
 ("Jewelry & Accessories", re.compile(r"RAIN MAC|GRASS SKIRT|DOGS?\s+(NIGHT\s+)?COLLAR|KEY-?CHAIN|BOW TIE|LARIAT|BEAD CHAIN|EAR MUFF|PHONE CHAR|MUFF|JUMPER", re.I)),
 ("Hardware & Furniture", re.compile(r"COATHOOK|FLY SWAT|SPIRIT LEVEL|SECATEURS|LOVE SEAT|PARTITION", re.I)),
 ("Home Decor & Lighting", re.compile(r"PHOTO CUBE|PENNANT|HAND OPEN SHAPE|ICICLE|CANDELABRA|DOORSIGN|\bSTRING\b|\bFLAG\b|PAINTED METAL|FROSTED|\bSHADE\b|BLACK ?BOARD|ARBORETUM|SHELLS PRINT|FEATHER|CLIP|BEACH|STACKING|PEARS|DEC\b", re.I)),
]

MIN_OBS_PER_CATEGORY = 500  # SKU-weeks, after fixed-effects transform
MIN_SKUS_PER_CATEGORY = 15


def categorize(description: str) -> str:
    if not isinstance(description, str):
        return "Other/Uncategorized"
    for name, pattern in CATEGORY_RULES:
        if pattern.search(description):
            return name
    for name, pattern in SECOND_PASS_RULES:
        if pattern.search(description):
            return name
    return "Other/Uncategorized"


def load_clean() -> pd.DataFrame:
    df = pd.read_csv(CSV_PATH, parse_dates=["InvoiceDate"])
    df = df[~df["Invoice"].astype(str).str.startswith("C")]  # cancellations
    df = df[~df["StockCode"].astype(str).str.upper().isin(NON_PRODUCT_CODES)]
    df = df[~df["StockCode"].astype(str).str.startswith("gift_", na=False)]
    df = df[df["Quantity"] > 0]
    df = df[(df["Price"] > 0.01) & (df["Price"] < 500)]
    df = df.dropna(subset=["Description"])
    df = df[~df["Description"].str.match(JUNK_DESCRIPTION_RE)]
    df["Category"] = df["Description"].map(categorize)
    return df


def weekly_sku_panel(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    df["Week"] = df["InvoiceDate"].dt.to_period("W").dt.start_time
    grouped = df.groupby(["StockCode", "Category", "Week"], observed=True).apply(
        lambda g: pd.Series({
            "qty": g["Quantity"].sum(),
            "price": np.average(g["Price"], weights=g["Quantity"]),
        }),
        include_groups=False,
    ).reset_index()
    return grouped[(grouped["qty"] > 0) & (grouped["price"] > 0)]


def within_sku_regression(panel: pd.DataFrame) -> dict | None:
    """Log-log fixed-effects (within-SKU demeaned) OLS, single regressor,
    no intercept needed post-demeaning. Requires >=2 distinct weeks and
    price variation within at least some SKUs to identify beta."""
    p = panel.copy()
    p["log_q"] = np.log(p["qty"])
    p["log_p"] = np.log(p["price"])

    sku_counts = p.groupby("StockCode")["log_p"].transform("count")
    p = p[sku_counts >= 2]
    if p.empty:
        return None

    p["log_q_dm"] = p["log_q"] - p.groupby("StockCode")["log_q"].transform("mean")
    p["log_p_dm"] = p["log_p"] - p.groupby("StockCode")["log_p"].transform("mean")

    # Drop SKUs with zero within-SKU price variance -- they can't identify beta.
    price_var = p.groupby("StockCode")["log_p_dm"].transform(lambda s: s.abs().sum())
    p = p[price_var > 1e-9]
    if len(p) < 30:
        return None

    x = p["log_p_dm"].to_numpy()
    y = p["log_q_dm"].to_numpy()
    n = len(x)
    n_skus = p["StockCode"].nunique()

    sxx = float(np.dot(x, x))
    if sxx < 1e-12:
        return None
    beta = float(np.dot(x, y) / sxx)
    resid = y - beta * x
    # k=1 slope param; SKU fixed effects already removed by demeaning, so
    # dof correction uses n - n_skus - 1 (SKU means + the slope).
    dof = max(n - n_skus - 1, 1)
    sigma2 = float(np.dot(resid, resid) / dof)
    se = float(np.sqrt(sigma2 / sxx))
    ci_low, ci_high = beta - 1.96 * se, beta + 1.96 * se

    ss_tot = float(np.dot(y, y))
    r_squared = 1 - float(np.dot(resid, resid)) / ss_tot if ss_tot > 1e-12 else 0.0

    pct_change = round(((1.10 ** beta) - 1) * 100, 1)
    interpretation = (
        "elastic (quantity responds more than proportionally to price)"
        if beta <= -1 else
        "inelastic (quantity responds less than proportionally to price)"
        if beta < 0 else
        "positive association (likely confounded -- not a real demand response)"
    )

    return dict(
        elasticity=round(beta, 3),
        std_error=round(se, 3),
        ci_low=round(ci_low, 3),
        ci_high=round(ci_high, 3),
        r_squared=round(r_squared, 3),
        n_observations=n,
        n_skus=n_skus,
        interpretation=interpretation,
        pct_quantity_change_for_10pct_price_increase=pct_change,
    )


def build_products_directory(df: pd.DataFrame) -> list[dict]:
    agg = df.groupby("StockCode").agg(
        product_name=("Description", lambda s: s.mode().iat[0] if not s.mode().empty else s.iloc[0]),
        category=("Category", lambda s: s.mode().iat[0] if not s.mode().empty else s.iloc[0]),
        typical_price=("Price", "median"),
    ).reset_index().rename(columns={"StockCode": "product_id"})
    agg["currency"] = "GBP"
    agg["typical_price"] = agg["typical_price"].round(2)
    return agg.to_dict(orient="records")


def main() -> None:
    print(f"Loading {CSV_PATH} ...")
    df = load_clean()
    print(f"  {len(df):,} clean transaction rows after filtering")

    panel = weekly_sku_panel(df)
    print(f"  {len(panel):,} SKU-week observations across {panel['StockCode'].nunique():,} SKUs")

    overall = within_sku_regression(panel)
    if overall is None:
        raise SystemExit("Overall regression failed to identify beta -- insufficient price variation.")

    by_category = []
    excluded_categories = []
    for category, group in panel.groupby("Category", observed=True):
        n_skus = group["StockCode"].nunique()
        if category == "Other/Uncategorized":
            excluded_categories.append({
                "category": category,
                "reason": "catch-all bucket for descriptions that matched none of the keyword "
                          "rules -- too heterogeneous to report as a single category",
            })
            continue
        if len(group) < MIN_OBS_PER_CATEGORY or n_skus < MIN_SKUS_PER_CATEGORY:
            excluded_categories.append({
                "category": category,
                "reason": f"insufficient data ({len(group)} obs across {n_skus} SKUs; "
                          f"need >={MIN_OBS_PER_CATEGORY} obs and >={MIN_SKUS_PER_CATEGORY} SKUs)",
            })
            continue
        result = within_sku_regression(group)
        if result is None:
            excluded_categories.append({
                "category": category,
                "reason": "regression could not identify beta (no within-SKU price variation)",
            })
            continue
        result["category"] = category
        by_category.append(result)

    by_category.sort(key=lambda r: r["elasticity"])

    results = {
        "overall": overall,
        "by_category": by_category,
        "excluded_categories": excluded_categories,
        "methodology": {
            "method": "within-SKU (fixed-effects) log-log panel regression, weekly aggregation",
            "source_dataset": "UCI Online Retail II (archive.ics.uci.edu/dataset/502)",
            "category_assignment": "keyword rules on free-text Description (dataset has no official category field) -- see CATEGORY_RULES in src/build_elasticity_model.py",
            "cleaning": "dropped cancelled invoices (Invoice starting 'C'), non-product StockCodes (postage/fees/adjustments/gift vouchers), Quantity<=0, Price outside (0.01, 500), and junk/damage-note Descriptions",
            "exclusion_thresholds": f">= {MIN_OBS_PER_CATEGORY} SKU-week observations and >= {MIN_SKUS_PER_CATEGORY} distinct SKUs required to report a category",
            "note": "Descriptive association from observational data, not a causal effect -- price is not randomly assigned in the underlying dataset.",
        },
    }

    (OUT_DIR / "elasticity_results.json").write_text(json.dumps(results, indent=2))
    print(f"Wrote {OUT_DIR / 'elasticity_results.json'} "
          f"({len(by_category)} reported categories, {len(excluded_categories)} excluded)")

    products = build_products_directory(df)
    (OUT_DIR / "products.json").write_text(json.dumps(products, indent=2))
    print(f"Wrote {OUT_DIR / 'products.json'} ({len(products)} SKUs)")


if __name__ == "__main__":
    main()
