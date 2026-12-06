# Entry system: agreed changes still to make (decided 6 December 2026)

**Status:** on hold until the 2027 show schedule is ready (around May 2027).
**Read this first** before doing any more work on the entry system. These decisions replace
parts of the current prototype on this branch.

## 1. The public never sees entrant numbers

- The entrant number/ID is for the committee only.
- The success screen and confirmation email say "Entry received, thank you" and list the
  classes in *that* submission. No entrant number, no reference.
- No "Welcome back / we recognised you" message, and no "you'd already entered this class"
  message to the public. Every submission is simply accepted as sent.
- The intro text about "use the same name and email to add to your entry" should go.

## 2. Nothing is combined automatically. The committee decides

The current prototype auto-merges people with the same name and email and assigns entrant
numbers at submission time. **Replace that with:**

- **Submissions tab:** every submission saved as its own row, exactly as sent
  (time, name, address, email, phone, classes, email sent, submission ID).
  Keep the duplicate-protection for retries (same submission ID is saved once).
- **Possible-match highlighting:** when a submission arrives, compare it with earlier rows.
  If it shares an **email** or **phone number**, or has a **very similar name** or
  **address**, highlight the row (yellow) and fill a **"Looks like"** note saying which
  row(s) and why, e.g. "Same email and similar name to row 12".
- **"Combine with" column** (dropdown) on each row, where the committee chooses the earlier row to merge into,
  or "Keep separate" (families sharing an email, two different people with the same name).
- **Still to decide:** should exact matches (same name AND same email) have "Combine" filled in
  automatically (still changeable), or should every decision be left to the committee?
  Ask before building.

## 3. Entrant numbers are assigned at the end, by the committee

- Add a spreadsheet menu: **Entries → Build entrant list**.
- It reads Submissions and the committee's Combine decisions, groups each person's
  submissions, and builds:
  - **Category Matrix:** Name, then one column per class (1 = entered; Section H can be >1).
    Row number = entrant number (first entrant = row 2), which is the format
    `admin-results.html` imports (File → Download → CSV, then upload on the results page).
  - **Entrants:** same rows/order with contact details and full class list.
- It can be re-run if decisions change. Warn that numbers may shift if re-run after they've
  been handed out (e.g. after labels are printed).
- If a combined person entered the same non-H class twice, flag it in the Entrants notes
  for the committee rather than silently dropping it.

## Unchanged from the prototype (keep)

Only confirm after a real save; automatic retries; "NOT received" error with Try again and
an email fallback; double-click protection; drafts kept on refresh; closing date;
formula-injection protection; Gmail limit of ~100 emails/day (entry still saved, email marked FAILED).

## Also to do before going live

- Update the class list to the 2027 schedule.
- Check the closing date (currently 12pm Saturday 4 September 2027).
- Use a fresh spreadsheet; deploy as described in SETUP.md and connect the URL.
- Update the tests (entry-system/tests) for the new behaviour.
- Replace entries.html with the new page and push to main only when the committee says so.
