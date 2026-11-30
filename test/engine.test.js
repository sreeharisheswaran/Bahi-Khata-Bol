'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../lib/store');
const { handleCommand } = require('../lib/engine');

const today = new Date('2026-11-29T00:00:00Z');
const fresh = () => new Store(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bkb-')), 'ledger.json'));
const run = (store, text, extra = {}) => handleCommand(store, { text, lang: 'hi', ...extra }, { today, shop: 'Test Store' });

test('add -> read back -> pay -> balance -> undo, end to end', async () => {
  const s = fresh();
  let r = await run(s, 'Sharma ji ke 340 likh, Diwali tak');
  assert.match(r.say, /340/);
  assert.equal(r.created, true);
  r = await run(s, 'शर्मा जी के 60 लिख');                 // Devanagari spelling matches the same customer
  assert.equal(s.db.customers.length, 1);
  assert.match(r.say, /400/);
  r = await run(s, 'Sharma ji ne 100 diye');
  assert.match(r.say, /300/);
  assert.match((await run(s, 'Sharma ji ka kitna baaki hai')).say, /300/);
  assert.match((await run(s, 'aaj kitna baaki hai')).say, /300/);
  await run(s, 'galat ho gaya');
  assert.match((await run(s, 'Sharma ji ka kitna baaki hai')).say, /400/);
});

test('asks a follow-up question and accepts the answer', async () => {
  const s = fresh();
  let r = await run(s, 'Gupta ji ke likh');
  assert.ok(r.pending && r.pending.missing === 'amount');
  r = await run(s, '250', { pending: r.pending });
  assert.match(r.say, /250/);
  assert.equal(s.db.entries.length, 1);
});

test('reminder is written in the customer language, and overdue is computed FIFO', async () => {
  const s = fresh();
  const c = s.addCustomer({ name: 'Gurpreet paaji', lang: 'pa', phone: '9876543210' });
  s.addEntry({ customerId: c.id, type: 'udhaar', amount: 500, due: '2026-11-20' });
  s.addEntry({ customerId: c.id, type: 'udhaar', amount: 300, due: '2026-12-20' });
  s.addEntry({ customerId: c.id, type: 'payment', amount: 500 });   // clears the OLD one first
  const pos = s.position(c.id, today);
  assert.deepEqual([pos.balance, pos.overdue], [300, 0]);
  const r = await run(s, 'Gurpreet ji ko yaad dila de');
  assert.equal(r.reminder.lang, 'pa');
  assert.match(r.reminder.text, /ਬਾਕੀ/);
  assert.match(r.reminder.waLink, /^https:\/\/wa\.me\/919876543210\?text=/);
});

test('unknown input never crashes and never writes', async () => {
  const s = fresh();
  const r = await run(s, 'blah blah');
  assert.equal(r.intent, 'unknown');
  assert.equal(s.db.entries.length, 0);
});

test('Verma and Sharma are different customers (no silent mis-posting)', async () => {
  const s = fresh();
  await run(s, 'Sharma ji ke 340 likh');
  const r = await run(s, 'वर्मा जी के 150 लिख');
  assert.equal(r.created, true);
  assert.equal(s.db.customers.length, 2);
});

test('reminder shop-name default follows the customer language', async () => {
  const s = fresh();
  const c = s.addCustomer({ name: 'Patil kaka', lang: 'mr' });
  s.addEntry({ customerId: c.id, type: 'udhaar', amount: 600 });
  const r = await handleCommand(s, { text: 'Patil kaka yanna aathvan pathav', lang: 'mr' }, { today });
  assert.match(r.reminder.text, /आमचे दुकान/);
  assert.doesNotMatch(r.reminder.text, /हमारी/);
});
