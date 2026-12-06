// Loads the real Code.gs inside Node with in-memory stand-ins for the Google
// services it uses (SpreadsheetApp, LockService, MailApp, ContentService).
// Used by unit-tests.js and mock-server.js.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function makeSheet(name) {
  const rows = [];
  const sheet = {
    name, rows, frozen: 0,
    appendRow(r) { rows.push(r.slice()); },
    getLastRow() { return rows.length; },
    getLastColumn() { return rows.reduce((m, r) => Math.max(m, r.length), 0); },
    setFrozenRows(n) { this.frozen = n; },
    getRange(row, col, numRows = 1, numCols = 1) {
      return {
        getValues() {
          const out = [];
          for (let r = 0; r < numRows; r++) {
            const line = [];
            for (let c = 0; c < numCols; c++) line.push((rows[row - 1 + r] || [])[col - 1 + c] ?? '');
            out.push(line);
          }
          return out;
        },
        getValue() { return (rows[row - 1] || [])[col - 1] ?? ''; },
        setValue(v) { while (rows.length < row) rows.push([]); rows[row - 1][col - 1] = v; },
        setValues(vals) {
          vals.forEach((line, r) => {
            while (rows.length < row + r) rows.push([]);
            line.forEach((v, c) => { rows[row - 1 + r][col - 1 + c] = v; });
          });
        }
      };
    }
  };
  return sheet;
}

function createEnv(opts = {}) {
  const sheets = {};
  const mail = [];
  const state = { mailFails: false, lockBusy: false, locked: false, mailQuota: 100 };
  const ss = {
    getSheetByName: n => sheets[n] || null,
    insertSheet: n => (sheets[n] = makeSheet(n))
  };
  const ctx = {
    SpreadsheetApp: { getActive: () => ss, flush() {} },
    LockService: {
      getScriptLock: () => ({
        tryLock() { if (state.lockBusy || state.locked) return false; state.locked = true; return true; },
        releaseLock() { state.locked = false; }
      })
    },
    MailApp: {
      getRemainingDailyQuota() { return state.mailQuota - mail.length; },
      sendEmail(to, subject, body, options) {
        if (state.mailFails) throw new Error('Mail quota exceeded');
        mail.push({ to, subject, body, options });
      }
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput(text) { return { text, setMimeType() { return this; } }; }
    },
    console
  };
  vm.createContext(ctx);
  const code = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');
  vm.runInContext(code, ctx, { filename: 'Code.gs' });
  if (opts.config) Object.assign(ctx.CONFIG, opts.config);
  return { ctx, sheets, mail, state };
}

module.exports = { createEnv };
