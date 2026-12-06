// Tests for the Apps Script backend (Code.gs). Run: node entry-system/tests/unit-tests.js
const assert = require('assert');
const { createEnv } = require('./fake-google');

const OPEN = new Date('2027-06-01T10:00:00Z');
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.log('  ✗ ' + name + '\n    ' + e.message); process.exitCode = 1; }
}
const LABELS = { A1: '5 different veg', A2: '5 runner beans', B4: '6 plums', G2: 'Fruit scones',
  H2: 'Sloe gin', K2: 'My Pet', L8: 'Tallest sunflower (16 and under)' };
function entry(over = {}, codes = ['A1', 'G2']) {
  return Object.assign({
    submissionId: 'sub-' + Math.random().toString(36).slice(2),
    name: 'Jane Grower', address: '1 High St, Broadway', email: 'jane@example.com',
    phone: '01386 000000',
    entries: codes.map(c => ({ code: c, label: LABELS[c] || 'Class ' + c }))
  }, over);
}
// Results come from the script's own sandbox, so copy them into plain objects for comparing
const plain = x => JSON.parse(JSON.stringify(x));
function submit(env, over, codes, when = OPEN) { return plain(env.ctx.handleSubmission(entry(over, codes), when)); }
const matrix = env => env.sheets['Category Matrix'].rows;
const people = env => env.sheets['Entrants'].rows;
const log = env => env.sheets['Submissions'].rows;
// Read the matrix the way the admin page does: { rowNumber: {name, CODE: count} }
function asAdminImport(env) {
  const [header, ...rows] = matrix(env);
  const out = {};
  rows.forEach((r, i) => {
    const o = { name: r[0] };
    header.slice(1).forEach((code, c) => { const n = parseInt(r[c + 1], 10); if (n > 0) o[code] = n; });
    out[i + 2] = o;
  });
  return out;
}
function adminCsv(env) {
  const m = matrix(env), width = m[0].length;
  return m.map(r => Array.from({ length: width }, (_, i) => r[i] ?? '').join(',')).join('\n');
}

console.log('Backend (Code.gs) tests');

test('first entrant gets number 2 (row 2 of the Category Matrix, as the admin page expects)', () => {
  const env = createEnv();
  const r = submit(env);
  assert.deepStrictEqual([r.ok, r.entrantNumber, r.returning, r.emailSent], [true, 2, false, true]);
  assert.deepStrictEqual(asAdminImport(env), { 2: { name: 'Jane Grower', A1: 1, G2: 1 } });
  assert.strictEqual(people(env)[1][0], 2);
  assert.strictEqual(people(env)[1][5], 'A1, G2');
});

test('different people get 2, 3, 4…', () => {
  const env = createEnv();
  const nums = ['Ann', 'Bob', 'Cat'].map(n => submit(env, { name: n, email: n + '@x.com' }).entrantNumber);
  assert.deepStrictEqual(nums, [2, 3, 4]);
});

test('SAME PERSON entering 3 times keeps ONE number and ONE row with all classes', () => {
  const env = createEnv();
  submit(env, { name: 'Ann', email: 'ann@x.com' });              // 2
  const a = submit(env, {}, ['A1', 'G2']);                         // Jane → 3
  submit(env, { name: 'Bob', email: 'bob@x.com' });              // 4
  const b = submit(env, {}, ['B4']);                               // Jane again
  const c = submit(env, {}, ['K2', 'A2']);                         // Jane again
  assert.deepStrictEqual([a.entrantNumber, b.entrantNumber, c.entrantNumber], [3, 3, 3]);
  assert.deepStrictEqual([b.returning, c.returning], [true, true]);
  assert.strictEqual(matrix(env).length, 4, 'header + 3 people');
  assert.deepStrictEqual(asAdminImport(env)[3], { name: 'Jane Grower', A1: 1, A2: 1, B4: 1, G2: 1, K2: 1 });
  assert.strictEqual(people(env)[2][5], 'A1, A2, B4, G2, K2');
  assert.strictEqual(people(env)[2][6], 5);
  assert.strictEqual(people(env)[2][9], 3, 'times submitted');
  assert.strictEqual(log(env).length, 6, '5 submissions logged');
});

test('returning entrant recognised despite capitals, extra spaces and punctuation', () => {
  const env = createEnv();
  submit(env, { name: 'Mary-Jane O\'Neill', email: 'MJ@Example.com' });
  const r1 = submit(env, { name: 'MARY-JANE O\'NEILL', email: 'mj@example.com' }, ['K2']);
  const r2 = submit(env, { name: '  mary jane  o\'neill ', email: ' mj@example.COM ' }, ['A2']);
  assert.deepStrictEqual([r1.entrantNumber, r2.entrantNumber], [2, 2]);
  assert.strictEqual(matrix(env).length, 2);
});

test('a class already entered is not added twice; person is told', () => {
  const env = createEnv();
  submit(env, {}, ['A1', 'G2']);
  const r = submit(env, {}, ['A1', 'B4']);
  assert.deepStrictEqual(r.added, ['B4']);
  assert.deepStrictEqual(r.alreadyEntered, ['A1']);
  assert.strictEqual(asAdminImport(env)[2].A1, 1);
  assert.match(env.mail[1].body, /already entered these classes, so they were not added again:\n  A1/);
  assert.strictEqual(log(env)[2][5], 'A1');
});

test('Section H can be entered more than once, in one go or across entries', () => {
  const env = createEnv();
  submit(env, {}, ['H2', 'H2']);
  const r = submit(env, {}, ['H2']);
  assert.deepStrictEqual(r.alreadyEntered, []);
  assert.strictEqual(asAdminImport(env)[2].H2, 3);
  assert.strictEqual(people(env)[1][5], 'H2 x3');
});

test('family sharing one email: different names get different numbers, flagged', () => {
  const env = createEnv();
  const mum = submit(env, { name: 'Sarah Smith', email: 'smiths@x.com' });
  const kid = submit(env, { name: 'Tom Smith', email: 'smiths@x.com' }, ['L8']);
  assert.deepStrictEqual([mum.entrantNumber, kid.entrantNumber], [2, 3]);
  assert.match(people(env)[2][10], /Shares email with entrant 2/);
});

test('same name with a different email: new number, flagged to check', () => {
  const env = createEnv();
  submit(env, { email: 'jane@home.com' });
  const r = submit(env, { email: 'jane@work.com' }, ['B4']);
  assert.strictEqual(r.entrantNumber, 3);
  assert.match(people(env)[2][10], /Same name as entrant 2 \(different email\)/);
});

test('retry of the same submission changes nothing and returns the same number', () => {
  const env = createEnv();
  const e = entry();
  const a = env.ctx.handleSubmission(e, OPEN);
  const b = env.ctx.handleSubmission(e, OPEN);
  assert.strictEqual(b.entrantNumber, a.entrantNumber);
  assert.strictEqual(b.duplicate, true);
  assert.strictEqual(log(env).length, 2);
  assert.strictEqual(env.mail.length, 1, 'no second email');
  assert.strictEqual(asAdminImport(env)[2].A1, 1);
});

test('email gives the entrant number and lists ALL classes so far, with names', () => {
  const env = createEnv();
  submit(env, {}, ['A1', 'G2']);
  submit(env, {}, ['B4']);
  const body = env.mail[1].body;
  assert.match(env.mail[1].subject, /entrant 2/);
  assert.match(body, /Your entrant number is: 2/);
  assert.match(body, /added these classes to your existing entry:\n  B4 - 6 plums/);
  assert.match(body, /All the classes you have entered \(3 in total\):\n  A1 - 5 different veg\n  B4 - 6 plums\n  G2 - Fruit scones/);
});

test('returning entrant: phone and address updated to the latest', () => {
  const env = createEnv();
  submit(env);
  submit(env, { phone: '07700 900123', address: '2 New Road' }, ['B4']);
  assert.strictEqual(people(env)[1][3], '07700 900123');
  assert.strictEqual(people(env)[1][4], '2 New Road');
});

test('Category Matrix downloads as a CSV the admin page can import directly', () => {
  const env = createEnv();
  submit(env, { name: 'Ann', email: 'a@x.com' }, ['A1']);
  submit(env, { name: 'Bob', email: 'b@x.com' }, ['G2', 'H2', 'H2']);
  submit(env, { name: 'Ann', email: 'a@x.com' }, ['B4']);
  const lines = adminCsv(env).split('\n');
  assert.strictEqual(lines[0], 'Name,A1,G2,H2,B4');
  assert.strictEqual(lines[1], 'Ann,1,,,1');
  assert.strictEqual(lines[2], 'Bob,,1,2,');
});

test('entry is still saved if the confirmation email fails', () => {
  const env = createEnv();
  env.state.mailFails = true;
  const r = submit(env);
  assert.deepStrictEqual([r.ok, r.emailSent], [true, false]);
  assert.strictEqual(log(env)[1][7], 'FAILED');
});

test('daily email limit: entries keep being saved, email marked FAILED', () => {
  const env = createEnv();
  env.state.mailQuota = 3;
  const res = [1, 2, 3, 4, 5].map(i => submit(env, { name: 'P' + i, email: i + '@x.com' }));
  assert.ok(res.every(r => r.ok));
  assert.deepStrictEqual(res.map(r => r.emailSent), [true, true, true, false, false]);
});

test('committee copy uses bcc only when switched on', () => {
  const env = createEnv();
  submit(env);
  assert.strictEqual(env.mail[0].options.bcc, undefined);
  const env2 = createEnv({ config: { COMMITTEE_EMAIL: 'broadwayhcs@gmail.com' } });
  submit(env2);
  assert.strictEqual(env2.mail[0].options.bcc, 'broadwayhcs@gmail.com');
});

test('entries after the closing time, or switched off, are refused', () => {
  const env = createEnv();
  assert.strictEqual(submit(env, {}, undefined, new Date('2027-09-04T12:00:01+01:00')).error, 'closed');
  env.ctx.CONFIG.ENTRIES_OPEN = false;
  assert.strictEqual(submit(env).error, 'closed');
  assert.ok(!env.sheets['Category Matrix']);
});

test('missing or bad details are refused with clear messages', () => {
  const env = createEnv();
  const cases = [
    [{ name: '' }, /name/], [{ name: '!!!' }, /name/], [{ address: '  ' }, /address/],
    [{ email: 'not-an-email' }, /email/], [{ phone: '12' }, /phone/], [{ entries: [] }, /at least one class/],
    [{ entries: [{ code: 'ZZ99x', label: 'x' }] }, /not valid/], [{ submissionId: '' }, /submission/]
  ];
  for (const [over, re] of cases) {
    const r = env.ctx.handleSubmission(entry(over), OPEN);
    assert.strictEqual(r.error, 'invalid', JSON.stringify(over));
    assert.match(r.message, re);
  }
  assert.ok(!env.sheets['Category Matrix'], 'nothing saved');
});

test('busy lock returns "busy" instead of saving', () => {
  const env = createEnv();
  env.state.lockBusy = true;
  assert.strictEqual(submit(env).error, 'busy');
});

test('formulas typed into fields are neutralised, and still match next time', () => {
  const env = createEnv();
  submit(env, { name: '=IMPORTXML("http://x")' });
  assert.strictEqual(matrix(env)[1][0], '\'=IMPORTXML("http://x")');
  assert.strictEqual(submit(env, { name: '=IMPORTXML("http://x")' }, ['B4']).entrantNumber, 2);
});

test('doPost handles garbage input safely; doGet reports open/closed', () => {
  const env = createEnv({ config: { CLOSES_AT: '2099-01-01T00:00:00Z' } });
  assert.strictEqual(JSON.parse(env.ctx.doPost({ postData: { contents: 'nope' } }).text).error, 'bad_request');
  assert.strictEqual(JSON.parse(env.ctx.doGet().text).open, true);
});

test('300 people, each entering 3 times: one row and number each, nothing lost', () => {
  const env = createEnv();
  const codes = Object.keys(LABELS).filter(c => c !== 'H2');
  const expected = {};
  for (let i = 0; i < 900; i++) {
    const p = i % 300;
    const code = codes[(i * 7 + p) % codes.length];
    const r = submit(env, { name: 'Person ' + p, email: `p${p}@x.com` }, [code]);
    assert.strictEqual(r.entrantNumber, p + 2);
    (expected[r.entrantNumber] = expected[r.entrantNumber] || new Set()).add(code);
  }
  assert.strictEqual(matrix(env).length, 301);
  const imp = asAdminImport(env);
  for (const [num, set] of Object.entries(expected)) {
    assert.deepStrictEqual(Object.keys(imp[num]).filter(k => k !== 'name').sort(), [...set].sort());
  }
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
