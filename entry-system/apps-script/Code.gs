/**
 * Broadway Horticultural & Craft Show: online entry receiver.
 *
 * Paste this file into a Google Apps Script project attached to the entries
 * spreadsheet (Extensions > Apps Script), then deploy it as a Web App.
 * See entry-system/SETUP.md for step-by-step instructions.
 *
 * What it does, for every entry submitted from the website:
 *   1. Checks the entry is complete and that entries are open.
 *   2. Saves it to the "Entries" sheet (one row per entrant) and the
 *      "Class entries" sheet (one row per class entered).
 *   3. Gives it a reference number (e.g. BHCS27-0042).
 *   4. Emails the entrant a confirmation listing their classes.
 *   5. Tells the website it worked, so the website only shows
 *      "Entry received" once the entry is definitely saved.
 *
 * Each submission carries a unique ID created by the website. If the same
 * submission arrives twice (for example someone's connection drops and
 * the page retries), it is only saved once and the original reference is
 * returned.
 */

// ---------- Settings: change these each year ----------
var CONFIG = {
  SHOW_YEAR: 2027,
  REF_PREFIX: 'BHCS27-',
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
  MAX_CLASSES: 150
};

var ENTRIES_SHEET = 'Entries';
var CLASS_SHEET = 'Class entries';
var ENTRIES_HEADERS = ['Received', 'Reference', 'Name', 'Address', 'Email', 'Phone',
  'Classes entered', 'Number of entries', 'Email sent', 'Submission ID'];
var CLASS_HEADERS = ['Reference', 'Name', 'Class', 'Class name'];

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

// ---------- Core logic ----------

function entriesOpen(now) {
  return CONFIG.ENTRIES_OPEN && now.getTime() < new Date(CONFIG.CLOSES_AT).getTime();
}

function validate(data) {
  var errors = [];
  function text(v, max) { return typeof v === 'string' && v.trim().length > 0 && v.length <= max; }
  if (!data || typeof data !== 'object') return ['Missing entry details.'];
  if (!text(data.submissionId, 100)) errors.push('Missing submission ID.');
  if (!text(data.name, 120)) errors.push('Please enter your name.');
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

// Stops spreadsheet formulas being injected through form fields.
function safe(v) {
  var s = String(v == null ? '' : v).trim();
  return /^[=+\-@]/.test(s) ? "'" + s : s;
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
  var ref, emailWasSent = false, duplicate = false, sheet, row;
  try {
    var ss = SpreadsheetApp.getActive();
    sheet = getSheet(ss, ENTRIES_SHEET, ENTRIES_HEADERS);
    var classSheet = getSheet(ss, CLASS_SHEET, CLASS_HEADERS);

    // Same submission received before? Return the original reference.
    var idCol = ENTRIES_HEADERS.indexOf('Submission ID') + 1;
    var last = sheet.getLastRow();
    if (last > 1) {
      var ids = sheet.getRange(2, idCol, last - 1, 1).getValues();
      for (var i = 0; i < ids.length; i++) {
        if (ids[i][0] === data.submissionId) {
          ref = sheet.getRange(i + 2, 2).getValue();
          duplicate = true;
          break;
        }
      }
    }

    if (!duplicate) {
      ref = CONFIG.REF_PREFIX + ('000' + last).slice(-4); // header row makes this 1-based
      var codes = data.entries.map(function (en) { return en.code; });
      sheet.appendRow([now, ref, safe(data.name), safe(data.address), safe(data.email),
        safe(data.phone), codes.join(', '), data.entries.length, 'Pending', data.submissionId]);
      row = sheet.getLastRow();
      var classRows = data.entries.map(function (en) {
        return [ref, safe(data.name), en.code, safe(en.label)];
      });
      classSheet.getRange(classSheet.getLastRow() + 1, 1, classRows.length, 4).setValues(classRows);
      SpreadsheetApp.flush();
    }
  } finally {
    lock.releaseLock();
  }

  if (duplicate) {
    return { ok: true, reference: ref, duplicate: true };
  }

  // The entry is saved at this point. A failed email must not undo that.
  if (CONFIG.SEND_CONFIRMATION_EMAIL) {
    try {
      sendConfirmation(data, ref);
      emailWasSent = true;
    } catch (err) {
      emailWasSent = false;
    }
    sheet.getRange(row, ENTRIES_HEADERS.indexOf('Email sent') + 1)
      .setValue(emailWasSent ? 'Yes' : 'FAILED');
  }
  return { ok: true, reference: ref, emailSent: emailWasSent };
}

function sendConfirmation(data, ref) {
  var needed = CONFIG.COMMITTEE_EMAIL ? 2 : 1;
  if (MailApp.getRemainingDailyQuota() < needed) {
    throw new Error('Daily email limit reached');
  }
  var lines = data.entries.map(function (en) { return '  ' + en.code + ' - ' + en.label; });
  var body =
    'Dear ' + data.name.trim() + ',\n\n' +
    'Thank you for entering the ' + CONFIG.SHOW_YEAR + ' Broadway Horticultural & Craft Show.\n\n' +
    'Your entry reference is: ' + ref + '\n\n' +
    'You have entered ' + data.entries.length + ' class' + (data.entries.length === 1 ? '' : 'es') + ':\n' +
    lines.join('\n') + '\n\n' +
    'Please bring your entry fees in cash when you bring your entries on the morning of the show.\n' +
    'If anything here is wrong, reply to this email or contact broadwayhcs@gmail.com quoting your reference.\n\n' +
    'Broadway Horticultural & Craft Show';
  var options = { name: 'Broadway Horticultural & Craft Show' };
  if (CONFIG.COMMITTEE_EMAIL) options.bcc = CONFIG.COMMITTEE_EMAIL;
  MailApp.sendEmail(data.email.trim(),
    'Your entry: Broadway Horticultural & Craft Show ' + CONFIG.SHOW_YEAR + ' (' + ref + ')',
    body, options);
}
