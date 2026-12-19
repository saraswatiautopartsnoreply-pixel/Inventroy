"""Spareto OE lookup for Windows, using one persistent Playwright profile.

Run beside skus.txt and your current CSVs. No window opens by default.
Use --visible for a normal interactive session when the site needs your input.
Only use this with permission. No identity changes or retries on access denial.
Dependencies (as before): playwright, beautifulsoup4, Chrome or Playwright Chromium.
"""
import argparse
import csv
from datetime import timezone
from email.utils import parsedate_to_datetime
import json
import math
import os
from pathlib import Path
import re
import sys
import tempfile
import time
from urllib.parse import parse_qs, quote_plus, urljoin, urlparse, unquote

BASE = "https://spareto.com"
ROOT = Path(__file__).resolve().parent
INPUT = ROOT / "skus.txt"
PROFILE = ROOT / ".spareto_browser_profile"
COOLDOWN = ROOT / ".spareto_wait.json"
FIELDS = ["SKU", "Product Title", "OE Numbers", "URL"]
NAV_TIMEOUT_MS = 45_000
PAGE_GAP = 10  # Seconds between page navigations, including individual products.
MAX_RETRIES_429 = 2


class AccessStopped(Exception):
    """Stop the whole batch without recording the pending SKU as completed."""


class ProductNotFound(Exception):
    """This individual product is unavailable."""


def normalize(value: str) -> str:
    return re.sub(r"[^a-z0-9]", "", (value or "").lower())


def same_site(url):
    p = urlparse(url)
    return p.scheme == "https" and p.netloc.lower() in ("spareto.com", "www.spareto.com")


def atomic_write(path, write, encoding="utf-8"):
    """Keep the previous file intact if writing the replacement fails."""
    tmp = tempfile.NamedTemporaryFile(
        mode="w", encoding=encoding, newline="", dir=path.parent,
        prefix=path.name + ".", suffix=".tmp", delete=False
    )
    try:
        with tmp:
            write(tmp)
            tmp.flush()
            os.fsync(tmp.fileno())
        os.replace(tmp.name, path)
    finally:
        Path(tmp.name).unlink(missing_ok=True)


def http_date(value):
    try:
        dt = parsedate_to_datetime(value)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.timestamp()
    except (TypeError, ValueError, AttributeError, OverflowError, OSError):
        return None


def rate_delay(headers, attempt, now):
    """Honor seconds or an HTTP date. With no usable signal, back off 60/120/240s."""
    value = headers.get("retry-after", "").strip()
    if re.fullmatch(r"[0-9]+", value):
        delay = int(value)
    else:
        deadline = http_date(value)
        reference = http_date(headers.get("date", ""))
        delay = (60 * 2 ** attempt if deadline is None else
                 math.ceil(deadline - (now if reference is None else reference)))
    return max(PAGE_GAP, delay)


def wait_until(deadline, reason):
    seconds = math.ceil(deadline - time.time())
    if seconds <= 0:
        return
    print(f"  {reason}. Waiting {seconds} seconds. Ctrl+C saves your place.", flush=True)
    while True:
        remaining = deadline - time.time()
        if remaining <= 0:
            break
        time.sleep(min(remaining, 60))


def respect_previous_limit():
    """Wait before launching any browser, even for a different category."""
    if not COOLDOWN.exists():
        return
    try:
        deadline = float(json.loads(COOLDOWN.read_text(encoding="utf-8"))["until"])
        if not math.isfinite(deadline) or deadline < 0:
            raise ValueError()
    except (ValueError, KeyError, TypeError, OverflowError) as exc:
        raise AccessStopped(f"Cannot read the saved wait time in {COOLDOWN.name}. Check the file.") from exc
    wait_until(deadline, "Previous HTTP 429")
    COOLDOWN.unlink(missing_ok=True)


def remember_limit(headers, attempt):
    now = time.time()
    delay = rate_delay(headers, attempt, now)
    until = math.ceil(now + delay)
    atomic_write(COOLDOWN, lambda f: json.dump({"until": until}, f))
    return delay


# Classify a page by its main message, not a mention in a product description or footer.
CHALLENGE = re.compile(
    r"\b(?:just a moment|verify (?:that )?you(?:'re| are) (?:a )?human|"
    r"human verification|verification required|attention required|security check|"
    r"checking your browser|security verification|please complete (?:the )?captcha)\b"
    r"|^\s*(?:re)?captcha\s*[.!]?\s*$", re.I)
BLOCK = re.compile(r"\b(?:access denied|request blocked|forbidden|too many requests|"
                   r"rate limit (?:exceeded|reached)|you have been blocked)\b", re.I)


def page_problem(page):
    """An ordinary 'protected by reCAPTCHA' notice is not an active challenge."""
    headline = " ".join([page.title(), *page.locator("h1:visible, [role=alert]:visible").all_inner_texts()])
    if page.locator('#challenge-form:visible, #cf-challenge-running:visible, '
                    'iframe[src*="challenges.cloudflare.com"]:visible, '
                    'iframe[title*="recaptcha challenge" i]:visible').count():
        return "verification"
    if CHALLENGE.search(headline.strip()):
        return "verification"
    if BLOCK.search(headline):
        return "denied"
    # A plain-text error or challenge may have no title or heading.
    text = page.locator("body").inner_text(timeout=5000)
    first = next((s.strip() for s in text.splitlines() if s.strip()), "")
    if CHALLENGE.search(first):
        return "verification"
    if BLOCK.search(first):
        return "denied"
    return None


def confirm_manual(page, target):
    """The user may finish the site's verification in the same visible tab."""
    print("Spareto has requested verification. Complete it in the open tab.")
    print("Press Enter only after the requested page opens, or type Q to stop.")
    if input("> ").strip() or page.is_closed():
        raise AccessStopped("Verification was not completed.")
    page.wait_for_load_state("domcontentloaded", timeout=NAV_TIMEOUT_MS)
    if not same_site(page.url) or page_problem(page):
        raise AccessStopped("Verification is still pending or access was denied.")
    wanted, current = urlparse(target), urlparse(page.url)
    if wanted.path.rstrip("/") != current.path.rstrip("/"):
        raise AccessStopped("The page changed during verification. This SKU remains pending.")
    if wanted.path.rstrip("/") == "/products":
        for key in ("keywords", "page"):
            if parse_qs(wanted.query).get(key) != parse_qs(current.query).get(key):
                raise AccessStopped("Different search results appeared. This SKU remains pending.")


class Catalog:
    def __init__(self, page, visible=False, verification_handler=None):
        self.page = page
        self.visible = visible
        self.verification_handler = verification_handler
        self.next_at = 0.0

    def go(self, url):
        """The sole navigation path for searches, products and pagination."""
        if not same_site(url):
            raise AccessStopped("Unexpected destination. No further lookups.")
        for attempt in range(MAX_RETRIES_429 + 1):
            respect_previous_limit()
            wait_until(self.next_at, "Spacing page requests")
            response = self.page.goto(url, wait_until="domcontentloaded", timeout=NAV_TIMEOUT_MS)
            self.next_at = time.time() + PAGE_GAP
            if response is None or not same_site(response.url) or not same_site(self.page.url):
                raise AccessStopped("Unconfirmed page or unexpected redirect.")
            code, headers = response.status, response.headers
            where = "search" if urlparse(url).path.rstrip("/") == "/products" else "product"
            challenge = headers.get("cf-mitigated", "").lower() == "challenge"
            if code == 429:
                delay = remember_limit(headers, attempt)
                print(f"  HTTP 429 on {where}. Saved a wait of at least {delay} seconds.")
                if challenge or page_problem(self.page) == "verification":
                    raise AccessStopped("Verification requested with HTTP 429. No automatic retry.")
                if attempt >= MAX_RETRIES_429:
                    raise AccessStopped("HTTP 429 persisted after two retries. The wait time is saved.")
                print(f"  Will retry the same {where} ({attempt + 1}/{MAX_RETRIES_429}).")
                continue
            if code in (401, 403) and not challenge:
                raise AccessStopped(f"HTTP {code} on {where}. Access refused. No automatic retry.")
            if code >= 400 and not challenge:
                if code in (404, 410):
                    raise ProductNotFound(f"HTTP {code} on {where}")
                raise AccessStopped(f"HTTP {code} on {where}. Stopping before saving incomplete data.")
            # Allow the displayed document to settle. Some challenges resolve on their own.
            self.page.wait_for_timeout(1200)
            if not same_site(self.page.url):
                raise AccessStopped("Unexpected redirect after loading.")
            issue = "verification" if challenge else page_problem(self.page)
            if issue == "verification":
                if not self.visible or code not in (200, 403):
                    raise AccessStopped(f"Spareto requested verification on {where}. "
                                        "Use --visible for manual verification if offered.")
                if self.verification_handler:
                    self.verification_handler(self.page, url)
                else:
                    confirm_manual(self.page, url)
            elif issue:
                raise AccessStopped(f"Spareto displayed a restriction on {where}. No automatic retry.")
            return


def find_product_urls(page, sku: str, max_candidates: int = 4):
    """Return likely product URLs, ranked by SKU match and then result order.

    Spareto can place the correct product on the second result row.  We therefore
    collect several visible product links instead of requiring the first link to
    contain the SKU in its URL/text.
    """
    current = page.url.split("#", 1)[0]
    parsed = urlparse(current)

    # A unique search can redirect directly to a product page.
    if parsed.path.startswith("/products/") and parsed.path.rstrip("/") != "/products":
        return [current]

    wanted = normalize(sku)
    collected = []
    locator = page.locator('a[href*="/products/"]')
    count = locator.count() if max_candidates is None else min(locator.count(), 500)

    for i in range(count):
        link = locator.nth(i)
        try:
            if not link.is_visible():
                continue
            href = link.get_attribute("href") or ""
            text = link.inner_text(timeout=1000) or ""
        except Exception:
            continue

        absolute = urljoin(BASE, href).split("#", 1)[0]
        p = urlparse(absolute)
        if not same_site(absolute):
            continue
        if not p.path.startswith("/products/") or p.path == "/products/":
            continue

        # Look at the surrounding result row/card too.  On some Spareto result
        # layouts the SKU is not inside the product anchor itself.
        nearby = ""
        try:
            card = link.locator(
                "xpath=ancestor::*[self::article or self::li or "
                "contains(concat(' ', normalize-space(@class), ' '), ' product ') or "
                "contains(concat(' ', normalize-space(@class), ' '), ' product-card ') or "
                "contains(concat(' ', normalize-space(@class), ' '), ' card ') or "
                "contains(concat(' ', normalize-space(@class), ' '), ' row ')][1]"
            )
            if card.count():
                nearby = card.first.inner_text(timeout=800) or ""
        except Exception:
            nearby = ""

        direct_haystack = normalize(unquote(p.path) + " " + text)
        nearby_haystack = normalize(nearby)

        score = 0
        if wanted and wanted in direct_haystack:
            score = 200
        elif wanted and wanted in nearby_haystack:
            score = 150

        collected.append((absolute, score, i))

    # Deduplicate, keeping the strongest score and earliest appearance.
    best = {}
    for url, score, order in collected:
        old = best.get(url)
        if old is None or score > old[0] or (score == old[0] and order < old[1]):
            best[url] = (score, order)

    if not best:
        raise ProductNotFound(f"No product result links were found for {sku}")

    ranked = sorted(best.items(), key=lambda item: (-item[1][0], item[1][1]))

    # Always keep strong SKU matches.  If there is no strong match, the first
    # few visible result rows are fallbacks, including the second result row.
    urls = [url for url, _meta in ranked[:max_candidates]]
    return urls


def _split_oe_values(text: str):
    """Split OE values on real separators, but preserve spaces inside an OE number."""
    values = []
    for part in re.split(r"[\n\r,;|]+", text or ""):
        value = re.sub(r"\s+", " ", part).strip(" :-\t")
        if value and any(ch.isdigit() for ch in value):
            values.append(value)
    return values


def _dedupe(values):
    seen = set()
    result = []
    for value in values:
        key = normalize(value)
        if key and key not in seen:
            seen.add(key)
            result.append(value)
    return result


def _parse_oe_lines(lines):
    """Fallback parser that returns OE numbers only, never vehicle/brand names."""
    clean = [re.sub(r"\s+", " ", x).strip() for x in lines if re.sub(r"\s+", " ", x).strip()]
    numbers = []

    for line in clean:
        lower = line.lower()
        if "cross-reference numbers" in lower:
            break
        if lower == "oe numbers":
            continue

        # Brand/manufacturer headings normally contain no digits. Keep only
        # lines that look like actual OE values.
        if any(ch.isdigit() for ch in line):
            numbers.extend(_split_oe_values(line))

    return _dedupe(numbers)


def extract_oe_numbers(html: str):
    """Extract only OE numbers from Spareto's OE Numbers section.

    Manufacturer/vehicle brand labels are intentionally discarded. The returned
    list contains individual OE values which are later written comma-separated.
    """
    from bs4 import BeautifulSoup
    soup = BeautifulSoup(html, "html.parser")
    heading = next(
        (
            h for h in soup.find_all(["h2", "h3", "h4"])
            if "oe numbers" in h.get_text(" ", strip=True).lower()
        ),
        None,
    )
    if not heading:
        return []

    numbers = []
    fallback_lines = []

    sibling = heading.find_next_sibling()
    while sibling is not None:
        if getattr(sibling, "name", None) in ("h2", "h3", "h4"):
            break

        if getattr(sibling, "get_text", None):
            block_text = sibling.get_text("\n", strip=True)
            if block_text:
                fallback_lines.extend(block_text.splitlines())

        # Bootstrap/grid-style OE rows: first column is the brand, second
        # column contains the OE number(s). We intentionally ignore col[0].
        candidates = []
        if getattr(sibling, "get", None) and "row" in (sibling.get("class") or []):
            candidates.append(sibling)
        if getattr(sibling, "select", None):
            candidates.extend(sibling.select(".row"))

        for row in candidates:
            cols = row.find_all(["div", "td"], recursive=False)
            if len(cols) >= 2:
                oe_text = cols[1].get_text("\n", strip=True)
                numbers.extend(_split_oe_values(oe_text))

        # Table layout: ignore the manufacturer/brand cell and read only the
        # OE-number cell(s).
        if getattr(sibling, "select", None):
            for tr in sibling.select("tr"):
                cells = tr.find_all(["th", "td"], recursive=False)
                if len(cells) >= 2:
                    oe_text = cells[1].get_text("\n", strip=True)
                    numbers.extend(_split_oe_values(oe_text))

        sibling = sibling.find_next_sibling()

    numbers = _dedupe(numbers)
    if numbers:
        return numbers
    return _parse_oe_lines(fallback_lines)


def _clean_existing_oe_cell(value: str):
    """Remove brand labels from CSV rows created by older versions."""
    value = (value or "").strip()
    if not value or value in ("N/A", "OE Numbers Not Found"):
        return value

    cleaned = []
    # Old format was: BRAND: numbers | BRAND: numbers
    for group in value.split("|"):
        group = group.strip()
        if not group:
            continue
        if ":" in group:
            _brand, group = group.split(":", 1)
        cleaned.extend(_split_oe_values(group))

    return ", ".join(_dedupe(cleaned))


def category_key(value: str):
    # Ignore punctuation, case and spacing; preserve word order and qualifiers.
    return normalize(value)


def product_category(title: str, url: str):
    """Spareto product headings typically contain the article number then category.
    Identify the number from the product URL, not from unrelated page content.
    Return an empty category if we cannot verify the heading structure.
    """
    parts = urlparse(url).path.strip("/").split("/")
    if len(parts) < 3 or parts[0] != "products":
        return ""
    article = normalize(unquote(parts[-1]))
    if not article:
        return ""
    # The title may have spaces, dots, slashes or hyphens inside its SKU.
    pattern = r"(?<![a-z0-9])" + r"[^a-z0-9]*".join(map(re.escape, article)) + r"(?![a-z0-9])"
    match = re.search(pattern, title, flags=re.IGNORECASE)
    if match:
        category = title[match.end():].strip(" -–—:|/\t\r\n")
        # Spareto sometimes renders the customer rating inside the H1:
        # "Air filter\n5.0 (2)" or "Air filter 4.5 (9)".
        # Remove only a trailing rating/review-count pair, not category
        # qualifiers such as "Air filter, passenger compartment".
        category = re.sub(
            r"\s+(?:[0-4][.,]\d+|5[.,]0+|[0-5])"
            r"\s*(?:[★☆]\s*)?\(\s*\d+(?:[ ,.]\d{3})*\s*\)\s*$",
            "",
            category,
        )
        return re.sub(r"\s+", " ", category).strip(" -–—:|/\t\r\n")
    return ""


def next_search_page(page):
    """Follow only an actual, same-site next-page link on the search results."""
    from bs4 import BeautifulSoup
    soup = BeautifulSoup(page.content(), "html.parser")
    candidates = soup.select('a[rel~="next"], .pagination a, nav[aria-label*="agination"] a')
    for anchor in candidates:
        label = " ".join([anchor.get_text(" ", strip=True), anchor.get("aria-label", ""), anchor.get("title", "")]).strip().lower()
        if "next" not in (anchor.get("rel") or []) and not re.search(r"\bnext\b|^[›»→>]+$", label):
            continue
        if anchor.get("aria-disabled") == "true" or "disabled" in (anchor.get("class") or []):
            continue
        if not anchor.get("href"):
            continue
        target = urljoin(page.url, anchor["href"]).split("#", 1)[0]
        parsed = urlparse(target)
        if parsed.scheme == "https" and parsed.netloc in ("spareto.com", "www.spareto.com") and parsed.path.rstrip("/") == "/products":
            return target
    return None


def category_navigation(catalog, url):
    page = catalog.page
    if page.url.split("#", 1)[0] != url:
        catalog.go(url)


def category_candidates(catalog, sku):
    """Yield all available results, including subsequent linked search pages."""
    page = catalog.page
    seen_products = set()
    seen_pages = set()
    while True:
        current = page.url.split("#", 1)[0]
        if current in seen_pages:
            return
        seen_pages.add(current)
        next_url = next_search_page(page) if urlparse(current).path.rstrip("/") == "/products" else None
        try:
            urls = find_product_urls(page, sku, max_candidates=None)
        except ProductNotFound:
            urls = []
        for url in urls:
            key = urlparse(url).path.rstrip("/")
            if key not in seen_products:
                seen_products.add(key)
                yield url
        if not next_url or next_url in seen_pages:
            return
        category_navigation(catalog, next_url)


def category_lookup(catalog, sku, category):
    """Accept the first ranked result in the requested category with OE data.

    Search results may be cross-references with a different article number.
    Preserve the input SKU and source product URL in the CSV; do not claim
    that category matching by itself establishes vehicle fitment.
    """
    page = catalog.page
    requested = category_key(category)
    first_without_oe = None
    checked = 0
    for product_url in category_candidates(catalog, sku):
        checked += 1
        print(f"  Checking result {checked}: {product_url}")
        try:
            category_navigation(catalog, product_url)
            info = _inspect_product_page(page, sku)
        except ProductNotFound as exc:
            print(f"    -> {exc}; trying next result.")
            continue
        if not info:
            print("    -> No product title; trying next result.")
            continue
        actual = product_category(info["title"], info["url"])
        if not actual or category_key(actual) != requested:
            print(f"    -> Category: {actual or 'Unknown'}; skipped (wanted {category}).")
            continue
        print(f"    -> Category matched: {actual}")
        if not info["oe_rows"]:
            first_without_oe = first_without_oe or info
            print("    -> No OE numbers found on this product; trying next result.")
            continue
        article = unquote(urlparse(info["url"]).path.rstrip("/").split("/")[-1])
        if normalize(article) != normalize(sku):
            print(f"    -> Using search-result article {article} (different from input SKU {sku}). Verify compatibility if needed.")
        print(f"    -> Found {len(info['oe_rows'])} OE number(s). Accepting result {checked}.")
        return [sku, info["title"], ", ".join(info["oe_rows"]), info["url"]], len(info["oe_rows"])
    if first_without_oe:
        info = first_without_oe
        print(f"  Matching category found, but no OE numbers after checking {checked} result(s).")
        return [sku, info["title"], "OE Numbers Not Found", info["url"]], 0
    print(f"  No matching category found after checking {checked} result(s).")
    return [sku, "Category Not Found", "OE Numbers Not Found", page.url], 0


def _inspect_product_page(page, sku: str):
    """Read the current product page and report whether it actually contains SKU."""
    from playwright.sync_api import TimeoutError as PlaywrightTimeoutError
    try:
        page.locator("h1").first.wait_for(state="visible", timeout=10_000)
    except PlaywrightTimeoutError:
        pass

    if not same_site(page.url) or page_problem(page):
        raise AccessStopped("Spareto returned an access/security page")

    try:
        title = page.locator("h1").first.inner_text(timeout=5000).strip()
    except Exception:
        return None

    try:
        body_text = page.locator("body").inner_text(timeout=5000) or ""
    except Exception:
        body_text = ""

    html = page.content()
    oe_rows = extract_oe_numbers(html)
    sku_matches_page = normalize(sku) in normalize(body_text + " " + page.url)

    return {
        "title": title,
        "oe_rows": oe_rows,
        "sku_matches": sku_matches_page,
        "url": page.url.split("#", 1)[0],
    }


def lookup(catalog, sku: str, category: str = ""):
    page = catalog.page
    search_url = f"{BASE}/products?utf8=%E2%9C%93&keywords={quote_plus(sku)}"
    catalog.go(search_url)

    if category:
        return category_lookup(catalog, sku, category)

    product_urls = find_product_urls(page, sku, max_candidates=4)
    print(f"  Found {len(product_urls)} candidate product result(s).")

    verified_without_oe = None
    unverified_with_oe = None
    first_valid_product = None

    for candidate_index, product_url in enumerate(product_urls, start=1):
        print(f"  Checking result {candidate_index}: {product_url}")
        try:
            category_navigation(catalog, product_url)
            info = _inspect_product_page(page, sku)
        except ProductNotFound as exc:
            print(f"    -> {exc}. Trying the next result.")
            continue
        if not info:
            print("    -> No product title on this result; trying next result.")
            continue

        if first_valid_product is None:
            first_valid_product = info

        if info["sku_matches"]:
            if info["oe_rows"]:
                print(f"    -> SKU matched this product; found {len(info['oe_rows'])} OE number(s).")
                return [
                    sku,
                    info["title"],
                    ", ".join(info["oe_rows"]),
                    info["url"],
                ], len(info["oe_rows"])

            # Correct product, but OE parsing found nothing.  Keep it as a
            # fallback and continue to the second/next result as requested.
            verified_without_oe = verified_without_oe or info
            print("    -> SKU matched, but OE numbers were not found; trying next result.")
            continue

        if info["oe_rows"] and unverified_with_oe is None:
            unverified_with_oe = info
        print("    -> This product page did not contain the requested SKU; trying next result.")

    # If Spareto showed the exact SKU product but it genuinely has no parsed OE
    # section, preserve that product rather than silently substituting a wrong one.
    if verified_without_oe:
        info = verified_without_oe
        return [sku, info["title"], "OE Numbers Not Found", info["url"]], 0

    # As a last resort, use a result containing OE data only when none of the
    # candidate pages exposed the SKU text.  This keeps second-row fallback useful
    # while still preferring verified SKU matches whenever possible.
    if unverified_with_oe:
        info = unverified_with_oe
        print("  WARNING: Using best fallback result because no candidate page displayed the SKU text.")
        return [
            sku,
            info["title"],
            ", ".join(info["oe_rows"]),
            info["url"],
        ], len(info["oe_rows"])

    if first_valid_product:
        info = first_valid_product
        return [sku, info["title"], "OE Numbers Not Found", info["url"]], 0

    raise ProductNotFound(f"No usable product page was found in the first {len(product_urls)} results for {sku}")


class Results:
    """Read the previous CSV without truncating it. Only replace records we processed."""
    def __init__(self, path, category):
        self.path = path
        self.done = set()
        self.rows = []
        if not path.exists() or not path.stat().st_size:
            return
        with path.open("r", encoding="utf-8-sig", newline="") as handle:
            reader = csv.reader(handle, strict=True)
            if next(reader, []) != FIELDS:
                raise ValueError(f"{path.name} has an unexpected header. File left untouched.")
            for row in reader:
                if not row:
                    continue
                if len(row) != len(FIELDS):
                    raise ValueError(f"Check {path.name} near line {reader.line_num}. File left untouched.")
                sku, title, oe, url = (x.strip() for x in row)
                self.rows.append(row)
                if not sku or not title or title.lower().startswith(("blocked", "error")):
                    continue
                if not oe or oe.lower() in ("n/a", "oe numbers not found", "not found"):
                    continue
                if category and category_key(product_category(title, url)) != category_key(category):
                    continue
                clean = _clean_existing_oe_cell(oe)
                if clean:
                    row[2] = clean
                    self.done.add(sku)

    def save(self, row, count):
        sku = row[0]
        rows = [r for r in self.rows if r[0].strip() != sku]
        rows.append(row)

        def write(handle):
            writer = csv.writer(handle)
            writer.writerow(FIELDS)
            writer.writerows(rows)

        atomic_write(self.path, write, encoding="utf-8-sig")
        self.rows = rows
        if count:
            self.done.add(sku)


def open_session(playwright, visible):
    """Fallback is only for missing browser installations, before a site request."""
    from playwright.sync_api import Error
    options = dict(user_data_dir=str(PROFILE), headless=not visible,
                   viewport={"width": 1400, "height": 900})
    try:
        return playwright.chromium.launch_persistent_context(channel="chrome", **options)
    except Error as exc:
        # Do not open a second browser on profile locks or after an access denial.
        cause = str(exc).lower()
        if not any(s in cause for s in ("not found", "not installed", "executable doesn't exist",
                                         "no such file or directory")):
            raise AccessStopped("Chrome failed to start. Close other Spareto scripts using this profile.") from exc
    try:
        return playwright.chromium.launch_persistent_context(**options)
    except Error as exc:
        raise AccessStopped("Chrome not found and Chromium failed to start. "
                            "Run python -m playwright install chromium and close other copies.") from exc


def process(catalog, results, pending, category):
    missing = 0
    for index, sku in enumerate(pending, 1):
        print(f"[{index}/{len(pending)}] {sku}", flush=True)
        try:
            row, count = lookup(catalog, sku, category)
        except ProductNotFound as exc:
            print(f"  No result saved. {exc}")
            missing += 1
            continue
        results.save(row, count)
        if count:
            print(f"  Saved {count} OE number(s).", flush=True)
        else:
            missing += 1
            print("  No OE numbers. This SKU will be eligible on the next run.")
    print(f"Finished. {len(pending)-missing} successful, {missing} unresolved.")
    return 0


def run(args):
    skus = list(dict.fromkeys(
        line.strip() for line in INPUT.read_text(encoding="utf-8-sig").splitlines()
        if line.strip()
    ))
    if not skus:
        print("Add one SKU per line to skus.txt beside this script.")
        return 1
    category = args.category
    if category is None:
        category = input("Enter product category (Enter for normal search): ")
    category = category.strip()
    key = category_key(category)
    if category and not key:
        raise ValueError("Enter a category containing letters or numbers.")
    path = ROOT / ("spareto_oe_numbers" + ("_" + key if key else "") + ".csv")
    results = Results(path, category)
    pending = [sku for sku in skus if sku not in results.done]
    print(f"Output file: {path.name}")
    print(f"Category: {category or 'normal search'}. {len(skus)-len(pending)} complete, {len(pending)} pending.")
    if not pending:
        print("All SKUs already have OE data. No browser launched.")
        return 0

    try:
        import bs4  # Check both dependencies before starting a browser.
        from playwright.sync_api import sync_playwright, Error, TimeoutError as PWTimeout
    except ImportError:
        print("Install dependencies once with python -m pip install playwright beautifulsoup4")
        return 1

    respect_previous_limit()
    print("Starting one visible session." if args.visible else "Starting one background session. No window will open.")
    with sync_playwright() as playwright:
        context = open_session(playwright, args.visible)
        try:
            page = context.pages[0] if context.pages else context.new_page()
            page.set_default_timeout(15_000)
            page.set_default_navigation_timeout(NAV_TIMEOUT_MS)
            # Navigate directly to the first unfinished search, avoiding an extra homepage request.
            return process(Catalog(page, args.visible), results, pending, category)
        except PWTimeout as exc:
            raise AccessStopped("Page timed out. The current SKU remains pending.") from exc
        except Error as exc:
            raise AccessStopped("Browser or connection error. The current SKU remains pending.") from exc
        finally:
            try:
                context.close()
            except Error:
                pass


def main():
    parser = argparse.ArgumentParser(description="Spareto OE lookup. One background browser session by default.")
    parser.add_argument("--visible", action="store_true", help="Show the browser for normal manual verification.")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--category", help='Use a category such as "Air Filter" without prompting.')
    modes.add_argument("--normal", dest="category", action="store_const", const="",
                       help="Skip the prompt and search without a category.")
    args = parser.parse_args()
    try:
        return run(args)
    except AccessStopped as exc:
        print(f"\nStopped. {exc}\nSaved rows are safe. The current SKU was not marked complete.")
        return 2
    except (KeyboardInterrupt, EOFError):
        print("\nStopped. Rerun with the same category to continue.")
        return 130
    except PermissionError:
        print("Cannot access the files. Close the CSV in Excel and check folder permissions.")
        return 1
    except (OSError, ValueError, csv.Error) as exc:
        print(f"File or input error: {exc}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
