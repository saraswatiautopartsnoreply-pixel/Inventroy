"""Local integration test using fake inventory and Spareto pages."""
from pathlib import Path
import tempfile
from playwright.sync_api import sync_playwright

HELPER = Path(__file__).resolve().parent


def main():
    with tempfile.TemporaryDirectory() as profile, sync_playwright() as playwright:
        context = playwright.chromium.launch_persistent_context(
            profile, channel="chromium", headless=True,
            ignore_default_args=["--disable-extensions"],
            args=[f"--disable-extensions-except={HELPER}", f"--load-extension={HELPER}"],
        )
        def serve(route):
            url = route.request.url
            if "localhost:5173" in url:
                route.fulfill(content_type="text/html", body="<html><title>Inventory test</title></html>")
            elif "/products?" in url:
                route.fulfill(content_type="text/html", body='<html><article><a href="/products/mahle-lx-61/lx-61">MAHLE LX-61</a></article></html>')
            else:
                route.fulfill(content_type="text/html", body='<html><h1>MAHLE LX-61</h1><h2>OE Numbers</h2><div class="row"><div>BMW</div><div>123 456</div></div><h2>Cross-reference numbers</h2></html>')
        context.route("**/*", serve)
        page = context.new_page()
        page.goto("http://localhost:5173/")
        page.evaluate("""() => {
          window.messages = [];
          window.addEventListener('message', (event) => {
            if (event.source !== window || event.data?.channel !== 'saraswati-oe-helper') return;
            window.messages.push(event.data);
            if (event.data.type === 'ready') window.postMessage({
              channel: 'saraswati-oe-app', type: 'start', requestId: 'test-1', sku: 'LX-61', brand: 'MAHLE'
            }, location.origin);
          });
          window.postMessage({channel: 'saraswati-oe-app', type: 'hello'}, location.origin);
        }""")
        try:
            page.wait_for_function("window.messages.some(m => m.type === 'result' || m.type === 'error')", timeout=18000)
        except Exception:
            print("Messages", page.evaluate("window.messages"), "Pages", [p.url for p in context.pages],
                  "Workers", [w.url for w in context.service_workers], flush=True)
            for other in context.pages:
                try: print("Page", other.url, other.title(), other.locator("body").inner_text(timeout=1000)[:180], flush=True)
                except Exception: pass
            for worker in context.service_workers:
                try: print("Jobs", worker.evaluate("chrome.storage.session.get(null)"), flush=True)
                except Exception as exc: print("Worker", exc, flush=True)
            raise
        messages = page.evaluate("window.messages")
        result = next((message for message in messages if message["type"] == "result"), None)
        assert result and result["numbers"] == ["123 456"], messages
        assert len(context.pages) <= 2, "The helper did not close its Spareto tab"
        context.close()
        print("Browser helper integration passed.")


if __name__ == "__main__":
    main()
