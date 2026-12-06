/**
 * Broadway Horticultural & Craft Show: online entry receiver.
 *
 * Paste this file into a Google Apps Script project attached to the entries
 * spreadsheet (Extensions > Apps Script), then deploy it as a Web App.
 * See entry-system/SETUP.md for step-by-step instructions.
 *
 * EVERY PERSON GETS ONE ENTRANT NUMBER, however many times they enter.
 * A returning entrant is recognised by the same name AND the same email
 * (capitals, spaces and punctuation are ignored). New classes are added to
 * their existing row, and they keep their original number.
 *
 * The spreadsheet has three tabs, created automatically:
 *   "Category Matrix": one row per entrant: Name, then one column per class
 *        (1 = entered; Section H can be more than 1). The entrant number is
 *        the row number (first entrant = 2), exactly as the admin results
 *        page expects, so this tab can be downloaded as CSV and uploaded there.
 *   "Entrants": the same rows in the same order, with contact details,
 *        a full class list and notes about possible duplicate people.
 *   "Submissions": a log of every form submission, for checking.
 *   "Class names": each class code and its name (used in the emails).
 *
 * Do not sort these tabs or delete rows in the middle. The row number IS
 * the entrant number. To remove someone, clear their classes and write a
 * note instead.
 *
 * Each submission carries a unique ID created by the website. If the same
 * submission arrives twice (a retry after a dropped connection), it is only
 * applied once.
 */

// ---------- Settings: change these each year ----------
var CONFIG = {
  SHOW_YEAR: 2027,
  // Entries are refused after this moment (UK time). Use an ISO date-time.
  CLOSES_AT: '2027-09-04T12:00:00+01:00',
  // Set to false to close entries early, or before the schedule is out.
  ENTRIES_OPEN: true,
  // Optional: also send a copy of every confirmation email here.
  // Google allows a free Gmail account about 100 email recipients a day, and a
  // copy counts as a recipient, so a copy halves how many entrants can get an
  // email each day. Every entry is in the spreadsheet anyway, so this is off.
  COMMITTEE_EMAIL: '',
  SEND_CONFIRMATION_EMAIL: true,
  MAX_CLASSES: 150,
  // Classes that one person may enter more than once.
  MULTI_ENTRY_SECTIONS: ['H']
};

var MATRIX_SHEET = 'Category Matrix';
var ENTRANTS_SHEET = 'Entrants';
var LOG_SHEET = 'Submissions';
var CLASSES_SHEET = 'Class names';
var ENTRANTS_HEADERS = ['Entrant number', 'Name', 'Email', 'Phone', 'Address',
  'Classes entered', 'Number of entries', 'First entered', 'Last updated',
  'Times submitted', 'Notes'];
var LOG_HEADERS = ['Received', 'Entrant number', 'Name', 'Email', 'Classes added',
  'Already entered (not added again)', 'Returning entrant', 'Email sent', 'Submission ID'];
// Column positions (1-based) in the Entrants tab
var E = { NUM: 1, NAME: 2, EMAIL: 3, PHONE: 4, ADDRESS: 5, CLASSES: 6, COUNT: 7,
  FIRST: 8, UPDATED: 9, TIMES: 10, NOTES: 11 };
var L = { NUM: 2, EMAILSENT: 8, SUBID: 9 };

// ---------- Web app entry points ----------

function doPost(e) {
  var result;
  try {
    var body = (e && e.postData && e.postData.contents) || '';
    var data = JSON.parse(body);
    result = handleSubmission(data, new Date());
  } catch (err) {
    result = { ok: false, error: 'bad_request',
      message: 'We could not read your entry. Please try again.' };
  }
  return ContentService.createTextOutput(JSON.stringify(result))
    .setMimeType(ContentService.MimeType.JSON);
}

// Lets the website check whether entries are open before people start.
function doGet() {
  var status = { ok: true, open: entriesOpen(new Date()), year: CONFIG.SHOW_YEAR,
    closesAt: CONFIG.CLOSES_AT };
  return ContentService.createTextOutput(JSON.stringify(status))
    .setMimeType(ContentService.MimeType.JSON);
}

// ---------- Helpers ----------

function entriesOpen(now) {
  return CONFIG.ENTRIES_OPEN && now.getTime() < new Date(CONFIG.CLOSES_AT).getTime();
}

function normName(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
function normEmail(s) {
  return String(s || '').toLowerCase().trim();
}
function isMulti(code) {
  return CONFIG.MULTI_ENTRY_SECTIONS.indexOf(code.charAt(0)) !== -1;
}
function codeSort(a, b) {
  var sa = a.charAt(0), sb = b.charAt(0);
  if (sa !== sb) return sa < sb ? -1 : 1;
  return parseInt(a.slice(1), 10) - parseInt(b.slice(1), 10);
}

// Stops spreadsheet formulas being injected through form fields.
function safe(v) {
  var s = String(v == null ? '' : v).trim();
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}
function unsafe(v) {
  var s = String(v == null ? '' : v);
  return s.charAt(0) === "'" ? s.slice(1) : s;
}

function validate(data) {
  var errors = [];
  function text(v, max) { return typeof v === 'string' && v.trim().length > 0 && v.length <= max; }
  if (!data || typeof data !== 'object') return ['Missing entry details.'];
  if (!text(data.submissionId, 100)) errors.push('Missing submission ID.');
  if (!text(data.name, 120) || !normName(data.name)) errors.push('Please enter your name.');
  if (!text(data.address, 300)) errors.push('Please enter your address.');
  if (!text(data.email, 200) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email.trim()))
    errors.push('Please enter a valid email address.');
  if (!text(data.phone, 40) || data.phone.replace(/\D/g, '').length < 7)
    errors.push('Please enter a valid phone number.');
  if (!Array.isArray(data.entries) || data.entries.length === 0) {
    errors.push('Please choose at least one class.');
  } else if (data.entries.length > CONFIG.MAX_CLASSES) {
    errors.push('Too many classes selected.');
  } else {
    for (var i = 0; i < data.entries.length; i++) {
      var en = data.entries[i];
      if (!en || !text(en.code, 10) || !/^[A-Z]\d{1,2}$/.test(en.code) || !text(en.label, 120)) {
        errors.push('One of the selected classes is not valid.');
        break;
      }
    }
  }
  return errors;
}

function getSheet(ss, name, headers) {
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(headers);
    sh.setFrozenRows(1);
  }
  return sh;
}

function allValues(sh) {
  var rows = sh.getLastRow(), cols = Math.max(sh.getLastColumn(), 1);
  return rows ? sh.getRange(1, 1, rows, cols).getValues() : [];
}

// Reads one entrant's classes from the matrix as [{code, count}], sorted.
function readClasses(header, row) {
  var out = [];
  for (var c = 1; c < header.length; c++) {
    var n = parseInt(row[c], 10);
    if (n > 0) out.push({ code: String(header[c]), count: n });
  }
  out.sort(function (a, b) { return codeSort(a.code, b.code); });
  return out;
}
function classesText(list) {
  return list.map(function (x) { return x.count > 1 ? x.code + ' x' + x.count : x.code; }).join(', ');
}
function classesTotal(list) {
  return list.reduce(function (t, x) { return t + x.count; }, 0);
}

// ---------- Core logic ----------

function handleSubmission(data, now) {
  if (!entriesOpen(now)) {
    return { ok: false, error: 'closed',
      message: 'Online entries for the ' + CONFIG.SHOW_YEAR + ' show are closed.' };
  }
  var errors = validate(data);
  if (errors.length) {
    return { ok: false, error: 'invalid', message: errors.join(' '), errors: errors };
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    return { ok: false, error: 'busy',
      message: 'The entry system is busy. Please try again in a moment.' };
  }

  var result, logRow, labels = {};
  data.entries.forEach(function (en) { labels[en.code] = en.label; });  // sheet fills in the rest
  try {
    var ss = SpreadsheetApp.getActive();
    var matrix = getSheet(ss, MATRIX_SHEET, ['Name']);
    var people = getSheet(ss, ENTRANTS_SHEET, ENTRANTS_HEADERS);
    var log = getSheet(ss, LOG_SHEET, LOG_HEADERS);
    var classNames = getSheet(ss, CLASSES_SHEET, ['Class', 'Class name']);
    var cVals = allValues(classNames);
    for (var k = 1; k < cVals.length; k++) {
      if (!labels[cVals[k][0]]) labels[cVals[k][0]] = unsafe(cVals[k][1]);
    }

    var mVals = allValues(matrix);
    var header = mVals[0].map(String);

    // 1. Same submission received before (a retry)? Report it again, change nothing.
    var lVals = allValues(log);
    for (var i = 1; i < lVals.length; i++) {
      if (lVals[i][L.SUBID - 1] === data.submissionId) {
        var num = Number(lVals[i][L.NUM - 1]);
        var all = readClasses(header, mVals[num - 1]);
        return { ok: true, duplicate: true, entrantNumber: num,
          allEntries: all.map(function (x) { return { code: x.code, count: x.count }; }) };
      }
    }

    // 2. Is this person already entered? Same name AND same email.
    var pVals = allValues(people);
    var nm = normName(data.name), em = normEmail(data.email);
    var rowNum = -1, notes = [];
    for (var r = 1; r < pVals.length; r++) {
      var sameName = normName(unsafe(pVals[r][E.NAME - 1])) === nm;
      var sameEmail = normEmail(unsafe(pVals[r][E.EMAIL - 1])) === em;
      if (sameName && sameEmail) { rowNum = r + 1; break; }
      if (sameName) notes.push('Same name as entrant ' + (r + 1) + ' (different email). Same person?');
      else if (sameEmail) notes.push('Shares email with entrant ' + (r + 1) + '.');
    }
    var returning = rowNum !== -1;
    if (!returning) {
      // New person: the next row in both tabs. Keep the two tabs in step.
      rowNum = Math.max(matrix.getLastRow(), people.getLastRow()) + 1;
      matrix.getRange(rowNum, 1).setValue(safe(data.name));
      people.getRange(rowNum, 1, 1, ENTRANTS_HEADERS.length).setValues([[
        rowNum, safe(data.name), safe(data.email), safe(data.phone), safe(data.address),
        '', 0, now, now, 0, notes.join(' ')]]);
    }

    // 3. Add the classes to their row in the matrix.
    var current = {};
    readClasses(header, (mVals[rowNum - 1] || [])).forEach(function (x) { current[x.code] = x.count; });
    var added = [], already = [];
    data.entries.forEach(function (en) {
      var code = en.code;
      if (current[code] && !isMulti(code)) {
        if (already.indexOf(code) === -1) already.push(code);
        return;
      }
      if (!isMulti(code) && added.indexOf(code) !== -1) return; // listed twice in one go
      current[code] = (current[code] || 0) + 1;
      added.push(code);
    });
    Object.keys(current).forEach(function (code) {
      var col = header.indexOf(code) + 1;
      if (col === 0) {                          // first time anyone has entered this class
        header.push(code);
        col = header.length;
        matrix.getRange(1, col).setValue(code);
        classNames.appendRow([code, safe(labels[code] || '')]);
      }
      matrix.getRange(rowNum, col).setValue(current[code]);
    });

    // 4. Update the person's details row.
    var list = Object.keys(current).sort(codeSort).map(function (c) { return { code: c, count: current[c] }; });
    people.getRange(rowNum, E.CLASSES).setValue(classesText(list));
    people.getRange(rowNum, E.COUNT).setValue(classesTotal(list));
    people.getRange(rowNum, E.UPDATED).setValue(now);
    var times = Number(people.getRange(rowNum, E.TIMES).getValue()) || 0;
    people.getRange(rowNum, E.TIMES).setValue(times + 1);
    if (returning) {
      // Keep the most recent phone/address in case they changed.
      people.getRange(rowNum, E.PHONE).setValue(safe(data.phone));
      people.getRange(rowNum, E.ADDRESS).setValue(safe(data.address));
    }

    // 5. Log this submission.
    log.appendRow([now, rowNum, safe(data.name), safe(data.email), added.join(', '),
      already.join(', '), returning ? 'Yes' : 'No', 'Pending', data.submissionId]);
    logRow = log.getLastRow();
    SpreadsheetApp.flush();

    result = { ok: true, entrantNumber: rowNum, returning: returning,
      added: added, alreadyEntered: already, allEntries: list };
  } finally {
    lock.releaseLock();
  }

  // The entry is saved at this point. A failed email must not undo that.
  if (CONFIG.SEND_CONFIRMATION_EMAIL) {
    var sent = false;
    try { sendConfirmation(data, result, labels); sent = true; } catch (err) { sent = false; }
    result.emailSent = sent;
    SpreadsheetApp.getActive().getSheetByName(LOG_SHEET)
      .getRange(logRow, L.EMAILSENT).setValue(sent ? 'Yes' : 'FAILED');
  }
  return result;
}

function sendConfirmation(data, result, labels) {
  var needed = CONFIG.COMMITTEE_EMAIL ? 2 : 1;
  if (MailApp.getRemainingDailyQuota() < needed) {
    throw new Error('Daily email limit reached');
  }
  function line(x) {
    var label = labels[x.code] ? ' - ' + labels[x.code] : '';
    return '  ' + x.code + label + (x.count > 1 ? ' (x' + x.count + ')' : '');
  }
  var parts = [
    'Dear ' + data.name.trim() + ',',
    '',
    'Thank you for entering the ' + CONFIG.SHOW_YEAR + ' Broadway Horticultural & Craft Show.',
    '',
    'Your entrant number is: ' + result.entrantNumber,
    'Please use this number for all your entries at the show.',
    ''
  ];
  if (result.returning) {
    parts.push('We have added these classes to your existing entry:');
    parts.push(result.added.length ? result.added.map(function (c) { return line({ code: c, count: 1 }); }).join('\n') : '  (none)');
    parts.push('');
  }
  if (result.alreadyEntered.length) {
    parts.push('You had already entered these classes, so they were not added again:');
    parts.push('  ' + result.alreadyEntered.join(', '));
    parts.push('');
  }
  parts.push('All the classes you have entered (' + classesTotal(result.allEntries) + ' in total):');
  parts.push(result.allEntries.map(line).join('\n'));
  parts.push('');
  parts.push('Please bring your entry fees in cash when you bring your entries on the morning of the show.');
  parts.push('If anything here is wrong, reply to this email or contact broadwayhcs@gmail.com quoting your entrant number.');
  parts.push('');
  parts.push('Broadway Horticultural & Craft Show');

  var options = { name: 'Broadway Horticultural & Craft Show' };
  if (CONFIG.COMMITTEE_EMAIL) options.bcc = CONFIG.COMMITTEE_EMAIL;
  MailApp.sendEmail(data.email.trim(),
    'Your entry: Broadway Horticultural & Craft Show ' + CONFIG.SHOW_YEAR +
      ' (entrant ' + result.entrantNumber + ')',
    parts.join('\n'), options);
}
