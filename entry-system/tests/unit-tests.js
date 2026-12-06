// Tests for the Apps Script backend (Code.gs). Run: node entry-system/tests/unit-tests.js
const assert = require('assert');
const { createEnv } = require('./fake-google');

const OPEN = new Date('2027-06-01T10:00:00Z');
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.log('  ✗ ' + name + '\n    ' + e.message); process.exitCode = 1; }
}
function entry(over = {}) {
  return Object.assign({
    submissionId: 'sub-' + Math.random().toString(36).slice(2),
    name: 'Jane Grower', address: '1 High St, Broadway', email: 'jane@example.com',
    phone: '01386 000000',
    entries: [{ code: 'A1', label: '5 different veg' }, { code: 'G2', label: 'Fruit scones' }]
  }, over);
}
function post(env, body) {
  const out = env.ctx.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } });
  return JSON.parse(out.text);
}

console.log('Backend (Code.gs) tests');

test('valid entry is saved, gets reference BHCS27-0001, and email is sent', () => {
  const env = createEnv();
  const r = env.ctx.handleSubmission(entry(), OPEN);
  assert.deepStrictEqual([r.ok, r.reference, r.emailSent], [true, 'BHCS27-0001', true]);
  const rows = env.sheets['Entries'].rows;
  assert.strictEqual(rows.length, 2);
  assert.strictEqual(rows[1][2], 'Jane Grower');
  assert.strictEqual(rows[1][6], 'A1, G2');
  assert.strictEqual(rows[1][8], 'Yes');
  assert.strictEqual(env.sheets['Class entries'].rows.length, 3);
  assert.strictEqual(env.mail.length, 1);
  assert.match(env.mail[0].body, /BHCS27-0001/);
  assert.match(env.mail[0].body, /A1 - 5 different veg/);
  assert.strictEqual(env.mail[0].options.bcc, undefined, 'no copy by default');
});

test('references count up for each new entrant', () => {
  const env = createEnv();
  const refs = [1, 2, 3].map(() => env.ctx.handleSubmission(entry(), OPEN).reference);
  assert.deepStrictEqual(refs, ['BHCS27-0001', 'BHCS27-0002', 'BHCS27-0003']);
});

test('same submission sent twice is saved once and returns the same reference', () => {
  const env = createEnv();
  const e = entry();
  const a = env.ctx.handleSubmission(e, OPEN);
  const b = env.ctx.handleSubmission(e, OPEN);
  assert.strictEqual(b.reference, a.reference);
  assert.strictEqual(b.duplicate, true);
  assert.strictEqual(env.sheets['Entries'].rows.length, 2);
  assert.strictEqual(env.sheets['Class entries'].rows.length, 3);
  assert.strictEqual(env.mail.length, 1, 'no second email');
});

test('entry is still saved if the confirmation email fails', () => {
  const env = createEnv();
  env.state.mailFails = true;
  const r = env.ctx.handleSubmission(entry(), OPEN);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.emailSent, false);
  assert.strictEqual(env.sheets['Entries'].rows[1][8], 'FAILED');
});

test('daily email limit: entries keep being saved, email marked FAILED', () => {
  const env = createEnv();
  env.state.mailQuota = 3;
  const res = [1, 2, 3, 4, 5].map(() => env.ctx.handleSubmission(entry(), OPEN));
  assert.ok(res.every(r => r.ok));
  assert.deepStrictEqual(res.map(r => r.emailSent), [true, true, true, false, false]);
  assert.strictEqual(env.sheets['Entries'].rows.length, 6);
});

test('committee copy uses bcc when switched on', () => {
  const env = createEnv({ config: { COMMITTEE_EMAIL: 'broadwayhcs@gmail.com' } });
  env.ctx.handleSubmission(entry(), OPEN);
  assert.strictEqual(env.mail[0].options.bcc, 'broadwayhcs@gmail.com');
});

test('entries after the closing time are refused', () => {
  const env = createEnv();
  const r = env.ctx.handleSubmission(entry(), new Date('2027-09-04T12:00:01+01:00'));
  assert.strictEqual(r.error, 'closed');
  assert.ok(!env.sheets['Entries']);
});

test('ENTRIES_OPEN=false closes entries', () => {
  const env = createEnv({ config: { ENTRIES_OPEN: false } });
  assert.strictEqual(env.ctx.handleSubmission(entry(), OPEN).error, 'closed');
});

test('missing or bad details are refused with clear messages', () => {
  const env = createEnv();
  const cases = [
    [{ name: '' }, /name/], [{ address: '  ' }, /address/], [{ email: 'not-an-email' }, /email/],
    [{ phone: '12' }, /phone/], [{ entries: [] }, /at least one class/],
    [{ entries: [{ code: 'ZZ99x', label: 'x' }] }, /not valid/], [{ submissionId: '' }, /submission/]
  ];
  for (const [over, re] of cases) {
    const r = env.ctx.handleSubmission(entry(over), OPEN);
    assert.strictEqual(r.error, 'invalid', JSON.stringify(over));
    assert.match(r.message, re);
  }
  assert.ok(!env.sheets['Entries'], 'nothing saved');
});

test('busy lock returns "busy" instead of saving', () => {
  const env = createEnv();
  env.state.lockBusy = true;
  assert.strictEqual(env.ctx.handleSubmission(entry(), OPEN).error, 'busy');
});

test('spreadsheet formulas typed into fields are neutralised', () => {
  const env = createEnv();
  env.ctx.handleSubmission(entry({ name: '=IMPORTXML("http://x")', address: '+44 Road' }), OPEN);
  const row = env.sheets['Entries'].rows[1];
  assert.strictEqual(row[2], '\'=IMPORTXML("http://x")');
  assert.strictEqual(row[3], "'+44 Road");
});

test('section H can be entered more than once', () => {
  const env = createEnv();
  const r = env.ctx.handleSubmission(entry({ entries: [
    { code: 'H2', label: 'Sloe gin' }, { code: 'H2', label: 'Sloe gin' }] }), OPEN);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(env.sheets['Entries'].rows[1][7], 2);
});

test('doPost handles garbage input safely', () => {
  const env = createEnv({ config: { CLOSES_AT: '2099-01-01T00:00:00Z' } });
  assert.strictEqual(post(env, 'not json').error, 'bad_request');
  assert.strictEqual(post(env, entry()).ok, true);
});

test('doGet reports whether entries are open', () => {
  const env = createEnv({ config: { CLOSES_AT: '2099-01-01T00:00:00Z' } });
  assert.strictEqual(JSON.parse(env.ctx.doGet().text).open, true);
  env.ctx.CONFIG.ENTRIES_OPEN = false;
  assert.strictEqual(JSON.parse(env.ctx.doGet().text).open, false);
});

test('200 entrants in a row all get unique references', () => {
  const env = createEnv();
  const refs = new Set();
  for (let i = 0; i < 200; i++) refs.add(env.ctx.handleSubmission(entry(), OPEN).reference);
  assert.strictEqual(refs.size, 200);
  assert.strictEqual(env.sheets['Entries'].rows.length, 201);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
