"""Run the supplied Spareto catalogue reader for one product. JSON in/out."""
import contextlib
import io
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import time
from urllib.parse import parse_qs, quote_plus, unquote, urlparse

import spareto_catalog as catalog


def brand_matches(brand, title, url):
    key = catalog.normalize(brand)
    if not key:
        return False
    pattern = r"(?<![a-z0-9])" + r"[^a-z0-9]*".join(map(re.escape, key)) + r"(?![a-z0-9])"
    return any(re.search(pattern, text, re.I) for text in [title, *unquote(urlparse(url).path).split("/")])


def configure_state():
    # Keep the service profile separate from the user's personal browser profile.
    state = Path(os.environ.get("SPARETO_STATE_DIR", str(Path(tempfile.gettempdir()) / "inventory-spareto")))
    state.mkdir(parents=True, exist_ok=True)
    catalog.PROFILE = state / "browser-profile"
    catalog.COOLDOWN = state / "cooldown.json"


def wait_for_manual_verification(page, target, timeout=120):
    """Wait for the person to complete the site's normal verification."""
    deadline = time.monotonic() + timeout
    wanted = urlparse(target)
    while time.monotonic() < deadline:
        if page.is_closed():
            raise catalog.AccessStopped("The Spareto tab was closed before verification finished.")
        try:
            current = urlparse(page.url)
            same_target = (catalog.same_site(page.url)
                           and current.path.rstrip("/") == wanted.path.rstrip("/")
                           and (wanted.path.rstrip("/") != "/products"
                                or all(parse_qs(current.query).get(key) == parse_qs(wanted.query).get(key)
                                       for key in ("keywords", "page"))))
            if same_target:
                problem = catalog.page_problem(page)
                if not problem:
                    return
                if problem == "denied":
                    raise catalog.AccessStopped("Spareto denied access. No data was changed.")
        except catalog.AccessStopped:
            raise
        except Exception:
            # The document may be navigating while the user completes verification.
            pass
        page.wait_for_timeout(1000)
    raise catalog.AccessStopped("Spareto verification timed out. No data was changed.")


def lookup(sku, brand, visible=False):
    from playwright.sync_api import sync_playwright

    configure_state()
    catalog.respect_previous_limit()
    with sync_playwright() as playwright:
        browser = catalog.open_session(playwright, visible)
        page = None
        try:
            page = browser.new_page() if visible else (browser.pages[0] if browser.pages else browser.new_page())
            reader = catalog.Catalog(page, visible=visible,
                                     verification_handler=wait_for_manual_verification if visible else None)
            reader.go(f"{catalog.BASE}/products?utf8=%E2%9C%93&keywords={quote_plus(sku)}")
            urls = catalog.find_product_urls(page, sku, max_candidates=4)
            for url in urls:
                article = unquote(urlparse(url).path.rstrip("/").split("/")[-1])
                if catalog.normalize(article) != catalog.normalize(sku):
                    continue
                try:
                    reader.go(url)
                    info = catalog._inspect_product_page(page, sku)
                except catalog.ProductNotFound:
                    continue
                # Require brand evidence on the product heading or URL. Never use
                # the original script's different-article fallback for DB updates.
                final_article = unquote(urlparse(info["url"]).path.rstrip("/").split("/")[-1]) if info else ""
                if (not info or catalog.normalize(final_article) != catalog.normalize(sku)
                        or not brand_matches(brand, info["title"], info["url"])):
                    continue
                return {"status": "matched", "title": info["title"], "url": info["url"], "oe": info["oe_rows"]}
            return {"status": "not_found", "message": "No exact SKU and brand match was found on Spareto."}
        finally:
            if page and visible and not page.is_closed():
                page.close()
            browser.close()


def main():
    try:
        data = json.load(sys.stdin)
        sku, brand = str(data.get("sku", "")).strip(), str(data.get("brand", "")).strip()
        if not catalog.normalize(sku) or not catalog.normalize(brand) or len(sku) > 80 or len(brand) > 100:
            raise ValueError("A valid SKU and brand are required.")
        # The original reader prints progress. Reserve stdout for the JSON protocol.
        with contextlib.redirect_stdout(io.StringIO()):
            result = lookup(sku, brand, visible=data.get("visible") is True)
    except catalog.ProductNotFound:
        result = {"status": "not_found", "message": "No matching Spareto product was found."}
    except catalog.AccessStopped as exc:
        message = str(exc)
        verification = "Use --visible" in message
        if verification:
            message = "Spareto requested browser verification. Open the browser on the local server computer to complete it."
        result = {"status": "unavailable", "message": message, "verificationRequired": verification}
    except ImportError:
        result = {"status": "unavailable", "message": "Spareto lookup requires Python, Playwright and Beautiful Soup on the server."}
    except Exception:
        result = {"status": "unavailable", "message": "Spareto lookup could not start or finish. Check the server's Python and Playwright browser installation."}
    print(json.dumps(result), flush=True)


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--prepare":
        from playwright.sync_api import sync_playwright
        configure_state()
        catalog.respect_previous_limit()
        with sync_playwright() as playwright:
            browser = catalog.open_session(playwright, True)
            try:
                page = browser.pages[0] if browser.pages else browser.new_page()
                catalog.Catalog(page, visible=True).go(
                    f"{catalog.BASE}/products?utf8=%E2%9C%93&keywords={quote_plus(sys.argv[2])}"
                )
                input("When finished, press Enter to close the browser. ")
            finally:
                browser.close()
    else:
        main()
