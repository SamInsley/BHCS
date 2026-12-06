# Entry system tests

Needs Node.js, and Python with Playwright (Chromium) for the browser tests.

```bash
# Backend: runs the real Code.gs against an in-memory pretend spreadsheet
node entry-system/tests/unit-tests.js

# Browser: start the pretend website + entry system, then run the tests
node entry-system/tests/mock-server.js &
python3 entry-system/tests/browser-tests.py
```

`old-entries.html` is a copy of the 2026 entry page, kept so the tests can show the
original problem. It is not linked from the website.

The browser tests cover: a normal entry, the system being down, a flaky connection,
a reply lost after saving (checks that no duplicate is made), double-clicks, timeouts,
Google error pages, email failures, form validation, page refresh, closed entries,
a phone-sized screen, the same person entering twice (same entrant number), and 5 people
submitting at the same moment.
