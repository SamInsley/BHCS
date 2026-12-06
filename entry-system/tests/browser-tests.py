"""Browser tests for the old and new entry forms.

Start the mock servers first:   node entry-system/tests/mock-server.js
Then run:                        python3 entry-system/tests/browser-tests.py
"""
import json, sys, urllib.request
from playwright.sync_api import sync_playwright

SITE = "http://localhost:8081"
API = "http://localhost:8082"
NEW = f"{SITE}/entries-test.html?endpoint={API}/exec"
SHOTS = sys.argv[1] if len(sys.argv) > 1 else None
results = []

def ctl(path):
    return json.loads(urllib.request.urlopen(API + path).read())

def check(name, cond, detail=""):
    results.append((name, bool(cond)))
    print(("  ✓ " if cond else "  ✗ ") + name + ("" if cond else f"  [{detail}]"))

def fill(page, classes=("A1", "G2"), email="jane@example.com"):
    for c in classes:
        page.click(f'.class-btn[data-entry="{c}"]')
    page.fill("#name", "Jane Grower")
    page.fill("#address", "1 High St, Broadway")
    page.fill("#email", email)
    page.fill("#phone", "01386 000000")

def fresh(browser, url=NEW, mobile=False):
    ctx = browser.new_context(**({"viewport": {"width": 390, "height": 844}, "is_mobile": True,
                                  "has_touch": True} if mobile else {}))
    page = ctx.new_page()
    page.goto(url)
    return ctx, page

with sync_playwright() as p:
    b = p.chromium.launch()

    print("OLD form (Google Form via hidden iframe, as used in 2026)")
    for label, handler in [
        ("Google unreachable", lambda r: r.abort()),
        ("Google rejects the submission", lambda r: r.fulfill(status=400, body="Error")),
    ]:
        ctx, page = fresh(b, f"{SITE}/entry-system/tests/old-entries.html")
        hit = []
        def make_route(h):
            def on_route(route):
                hit.append(1)
                h(route)
            return on_route
        page.route("**/docs.google.com/**", make_route(handler))
        page.on("dialog", lambda d: d.accept())
        fill(page)
        page.click(".submit-btn")
        page.wait_for_timeout(1500)
        shown = page.is_visible("#confirmation")
        check(f"old form says 'Thank you, submitted' even when {label.lower()} (this is the bug)", shown and hit,
              f"shown={shown}")
        if SHOTS and label.startswith("Google unreachable"):
            page.locator("#confirmation").scroll_into_view_if_needed()
            page.screenshot(path=f"{SHOTS}/old-false-success.png")
        ctx.close()

    print("\nNEW form")
    # 1. Happy path
    ctl("/__reset")
    ctx, page = fresh(b)
    fill(page)
    page.click("#submitBtn")
    page.wait_for_selector("#success:not(.hidden)", timeout=10000)
    st = ctl("/__state")
    check("normal entry: confirmation shows entrant number 2",
          page.inner_text("#refNumber") == "2", page.inner_text("#refNumber"))
    check("normal entry: saved in sheet with both classes + email sent",
          len(st["entries"]) == 2 and st["entries"][1][5] == "A1, G2" and st["mail"] == 1, st)
    if SHOTS:
        page.screenshot(path=f"{SHOTS}/new-success.png")
    ctx.close()

    # 2. Server completely unreachable
    ctl("/__reset"); ctl("/__mode?m=down")
    ctx, page = fresh(b)
    fill(page)
    page.click("#submitBtn")
    page.wait_for_selector("#sendError:not(.hidden)", timeout=20000)
    check("system down: clear 'NOT been received' error, no false success",
          page.is_visible("#sendError") and not page.is_visible("#success"))
    check("system down: page retried automatically (at least 3 attempts)", ctl("/__state")["posts"] >= 3, ctl("/__state"))
    check("system down: email fallback link contains the classes",
          "A1" in page.get_attribute("#mailFallback", "href"))
    check("system down: selections and details kept",
          page.input_value("#name") == "Jane Grower" and page.locator("#entryList li").count() == 2)
    if SHOTS:
        page.locator("#sendError").scroll_into_view_if_needed()
        page.screenshot(path=f"{SHOTS}/new-error.png")
    # ...then it comes back and the person presses Try again
    ctl("/__mode?m=normal")
    page.click("#retryBtn")
    page.wait_for_selector("#success:not(.hidden)", timeout=10000)
    check("system back up: 'Try again' succeeds, saved exactly once", len(ctl("/__state")["entries"]) == 2)
    ctx.close()

    # 3. Flaky connection: first 2 attempts fail, 3rd works automatically
    ctl("/__reset"); ctl("/__mode?m=flaky&n=2")
    ctx, page = fresh(b)
    fill(page)
    page.click("#submitBtn")
    page.wait_for_selector("#success:not(.hidden)", timeout=20000)
    check("flaky connection: succeeds automatically without the person doing anything",
          len(ctl("/__state")["entries"]) == 2)
    ctx.close()

    # 4. Saved, but the reply is lost on the way back (the nastiest case)
    ctl("/__reset"); ctl("/__mode?m=save-then-drop&n=1")
    ctx, page = fresh(b)
    fill(page)
    page.click("#submitBtn")
    page.wait_for_selector("#success:not(.hidden)", timeout=20000)
    st = ctl("/__state")
    check("reply lost after saving: retry gets the same reference, NO duplicate entry",
          st["posts"] == 2 and len(st["entries"]) == 2 and st["mail"] == 1, st)
    ctx.close()

    # 5. Double / triple click while sending
    ctl("/__reset"); ctl("/__mode?m=slow&n=2500")
    ctx, page = fresh(b)
    fill(page)
    page.click("#submitBtn")
    disabled = page.is_disabled("#submitBtn")
    page.evaluate("document.getElementById('entryForm').requestSubmit()")
    page.evaluate("document.getElementById('entryForm').requestSubmit()")
    page.wait_for_selector("#success:not(.hidden)", timeout=10000)
    st = ctl("/__state")
    check("button locks while sending; repeated clicks send only once",
          disabled and st["posts"] == 1 and len(st["entries"]) == 2, st)
    ctx.close()

    # 6. Timeout (server takes too long)
    ctl("/__reset"); ctl("/__mode?m=slow&n=6000")
    ctx, page = fresh(b, NEW + "&timeout=1500")
    fill(page)
    page.click("#submitBtn")
    page.wait_for_selector("#sendError:not(.hidden)", timeout=30000)
    check("very slow server: shows 'timed out' error rather than hanging",
          "timed out" in page.inner_text("#sendErrorText"), page.inner_text("#sendErrorText"))
    ctx.close()

    # 7. Google returns an error page
    ctl("/__reset"); ctl("/__mode?m=http500")
    ctx, page = fresh(b)
    fill(page)
    page.click("#submitBtn")
    page.wait_for_selector("#sendError:not(.hidden)", timeout=20000)
    check("server error page: shown as failure, not success", not page.is_visible("#success"))
    ctx.close()

    # 8. Email fails but entry saved
    ctl("/__reset"); ctl("/__mode?m=mail-fail")
    ctx, page = fresh(b)
    fill(page)
    page.click("#submitBtn")
    page.wait_for_selector("#success:not(.hidden)", timeout=10000)
    check("email failure: entry still confirmed, with a note that the email didn't send",
          page.is_visible("#emailWarning") and ctl("/__state")["log"][1][7] == "FAILED")
    ctx.close()

    # 9. Validation
    ctl("/__reset")
    ctx, page = fresh(b)
    page.click("#submitBtn")
    errs = page.inner_text("#formErrors")
    check("empty form: lists what's missing, nothing sent",
          "class" in errs and "email" in errs and ctl("/__state")["posts"] == 0, errs)
    fill(page, email="jane@example")
    page.click("#submitBtn")
    check("bad email address is caught", "valid email" in page.inner_text("#formErrors"))
    ctx.close()

    # 10. Refresh mid-way keeps everything
    ctl("/__reset")
    ctx, page = fresh(b)
    fill(page, classes=("A1", "H2", "H2", "K2"))
    page.reload()
    check("page refresh: classes (incl. Section H twice) and details restored",
          page.locator("#entryList li").count() == 4 and page.input_value("#email") == "jane@example.com")
    page.click("#submitBtn")
    page.wait_for_selector("#success:not(.hidden)", timeout=10000)
    page.reload()
    check("after a successful entry, the saved draft is cleared",
          page.input_value("#name") == "" and page.locator(".class-btn.selected").count() == 0)
    ctx.close()

    # 11. Entries closed
    ctl("/__reset"); ctl("/__mode?m=closed")
    ctx, page = fresh(b)
    page.wait_for_selector("#statusNotice:not(.hidden)", timeout=5000)
    check("entries closed: page says so and hides the form", not page.is_visible("#entryArea"))
    ctx.close()

    # 12. Mobile
    ctl("/__reset")
    ctx, page = fresh(b, mobile=True)
    fill(page)
    page.tap("#submitBtn")
    page.wait_for_selector("#success:not(.hidden)", timeout=10000)
    check("mobile-sized screen: entry works end to end", len(ctl("/__state")["entries"]) == 2)
    if SHOTS:
        page.screenshot(path=f"{SHOTS}/new-mobile-success.png")
    ctx.close()

    # 12b. Same person enters twice, on different days
    ctl("/__reset")
    ctx, page = fresh(b)
    fill(page, classes=("A1", "G2"))
    page.click("#submitBtn")
    page.wait_for_selector("#success:not(.hidden)", timeout=10000)
    first = page.inner_text("#refNumber")
    ctx.close()
    ctx, page = fresh(b)
    fill(page, classes=("K1", "G2", "C5"))
    page.fill("#name", "jane grower")          # typed differently the second time
    page.fill("#email", "Jane@Example.com")
    page.click("#submitBtn")
    page.wait_for_selector("#success:not(.hidden)", timeout=10000)
    st = ctl("/__state")
    items = page.locator("#successList li").all_inner_texts()
    check("same person entering again: SAME entrant number, one row in the sheet",
          page.inner_text("#refNumber") == first == "2" and len(st["matrix"]) == 2, (first, st["matrix"]))
    check("second entry: told they were recognised, and G2 not added twice",
          page.is_visible("#returningNote") and "G2" in page.inner_text("#alreadyNote"))
    check("second entry: success screen lists all 4 classes from both entries",
          len(items) == 4 and items[0].startswith("A1"), items)
    if SHOTS:
        page.screenshot(path=f"{SHOTS}/new-returning.png", full_page=True)
    ctx.close()

    # 13. Two people submitting at the same moment
    ctl("/__reset"); ctl("/__mode?m=slow&n=300")
    pages = []
    for i in range(5):
        ctx, page = fresh(b)
        fill(page, email=f"person{i}@example.com")
        pages.append((ctx, page))
    for _, page in pages:
        page.click("#submitBtn")
    refs = set()
    for ctx, page in pages:
        page.wait_for_selector("#success:not(.hidden)", timeout=20000)
        refs.add(page.inner_text("#refNumber"))
        ctx.close()
    check("5 people at once: all saved, all different references",
          len(refs) == 5 and len(ctl("/__state")["entries"]) == 6, refs)

    b.close()

failed = [n for n, ok in results if not ok]
print(f"\n{len(results) - len(failed)} passed, {len(failed)} failed")
sys.exit(1 if failed else 0)
