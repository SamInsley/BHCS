# Online entry system (prototype)

This replaces the 2026 Google Form entry method. It still saves entries to a
Google Sheet, but it fixes the reason some entries went missing.

## Why entries went missing in 2026

The old page sent each entry to Google Forms "blind", first with `fetch(... no-cors)`
and from 3 September with a hidden iframe. In both cases the browser does not let the
page see whether Google accepted the entry. The page showed "Thank you, your entry has
been submitted" straight away, **whether or not the entry arrived**.

Entries could be lost if:

- the person's connection dropped or was slow (common on phones)
- Safari's privacy features, an ad blocker or a work/school network blocked the request to Google
- Google rejected the submission (for example, after a change to the form's questions or settings)
- the person closed the page before the request finished

The automated tests show the old page displaying its "Thank you" message even when Google
can't be reached at all, and when Google rejects the entry.

## What's different now

| | Old (2026) | New |
|---|---|---|
| Confirmation shown | Immediately, always | Only after the entry is saved in the sheet |
| Entry reference | None | e.g. `BHCS27-0042`, shown on screen and in the email |
| If sending fails | Person thinks it worked | Red "NOT received" message, automatic retries, **Try again** button and an email fallback |
| Double-clicks / retries | Could create duplicates | Each entry has a unique ID, so it's saved once |
| Refresh or lost connection | Choices lost | Choices and details are kept on the device |
| Closing date | Manual | Automatic at the closing time you set |
| Sheet layout | One row per entrant | **Entries** (one row per entrant) plus **Class entries** (one row per class, easy to filter or count) |
| Email delivery | Not tracked | "Email sent" column shows Yes / FAILED |

## Setting it up (about 15 minutes, done once a year)

1. **Create the sheet.** Make a new Google Sheet named, for example, "BHCS 2027 Entries",
   in the show's Google account (broadwayhcs@gmail.com).
2. **Add the script.** In the sheet, go to **Extensions → Apps Script**. Delete what's there,
   paste in the contents of `apps-script/Code.gs`, and click **Save**.
3. **Check the settings** at the top of the script: `SHOW_YEAR`, `REF_PREFIX`, `CLOSES_AT`
   (the closing date and time) and `ENTRIES_OPEN`.
4. **Deploy.** Click **Deploy → New deployment → Select type: Web app**. Set
   **Execute as: Me** and **Who has access: Anyone**. Click **Deploy** and approve the
   permissions Google asks for. It will warn that the app isn't verified, because it's your own script: choose **Advanced → Go to project**.
5. **Copy the Web app URL** (it ends in `/exec`).
6. **Connect the website.** In `entries-test.html`, replace `PASTE_WEB_APP_URL_HERE` with that URL.
7. **Test it** with a couple of pretend entries, check they appear in the sheet and that
   the confirmation email arrives, then delete those test rows.

Each year: make a fresh sheet (or clear the old one), update the settings, and choose
**Deploy → Manage deployments → Edit → New version** after any change to the script.
The URL stays the same when you edit an existing deployment.

## Limits to know about

- A free Gmail account can send emails to about **100 recipients per day** from a script.
  If more people than that enter on one day, their entries are still saved and confirmed
  on screen with a reference. The **Email sent** column shows `FAILED` for those, so you can
  follow up if needed. Copying the committee on every email is switched off because each copy
  uses up one of the 100 (see `COMMITTEE_EMAIL`).
- Google Apps Script can occasionally be slow (a few seconds). The page waits up to 25 seconds
  and retries automatically before showing an error.

## Tests

See `tests/README.md`. The tests run the real `Code.gs` against an in-memory pretend
spreadsheet. They have **not** yet been run against a live Google account, so step 7 above matters.
