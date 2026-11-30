'use strict';
/**
 * Tiny JSON-file ledger. One file, atomic writes, no database to install.
 * Entries are never deleted: "undo" marks them voided so there is always an audit trail.
 */
const fs = require('fs');
const path = require('path');
const { skeleton, iso, addDays } = require('./parser');

const uid = () => Math.random().toString(36).slice(2, 10);

function lev(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length];
}

class Store {
  constructor(file) {
    this.file = file;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try { this.db = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { this.db = { customers: [], entries: [] }; }
  }

  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.db, null, 1));
    fs.renameSync(tmp, this.file);
  }

  customer(id) { return this.db.customers.find(c => c.id === id) || null; }

  addCustomer({ name, lang = 'hi', phone = '' }) {
    const c = { id: uid(), name, lang, phone, lastTs: Date.now() };
    this.db.customers.push(c);
    this.save();
    return c;
  }

  updateCustomer(id, patch) {
    const c = this.customer(id);
    if (!c) return null;
    if (['hi', 'pa', 'mr'].includes(patch.lang)) c.lang = patch.lang;
    if (typeof patch.phone === 'string') c.phone = patch.phone.replace(/[^\d+]/g, '').slice(0, 15);
    this.save();
    return c;
  }

  /** Fuzzy match on a consonant skeleton: exact > first-word > one edit away. Ties go to the most recently used. */
  findCustomer(name) {
    const q = skeleton(name);
    if (!q) return null;
    const qFirst = skeleton(String(name).split(' ')[0]);
    let best = null, bestScore = 99;
    for (const c of this.db.customers) {
      const s = skeleton(c.name);
      let score = 99;
      if (s === q) score = 0;
      else if (qFirst && skeleton(c.name.split(' ')[0]) === qFirst) score = 1;
      else if (q.length >= 5 && s.length >= 5 && lev(q, s) <= 1) score = 2; // short surnames (Verma/Sharma) must never fuzzy-match
      if (score < bestScore || (score === bestScore && best && c.lastTs > best.lastTs)) { best = c; bestScore = score; }
    }
    return bestScore < 99 ? best : null;
  }

  addEntry({ customerId, type, amount, due = null, transcript = '' }) {
    const e = { id: uid(), customerId, type, amount, due, transcript, ts: Date.now(), voided: false };
    this.db.entries.push(e);
    this.customer(customerId).lastTs = e.ts;
    this.save();
    return e;
  }

  undoLast() {
    const e = [...this.db.entries].reverse().find(x => !x.voided);
    if (!e) return null;
    e.voided = true;
    this.save();
    return { ...e, name: this.customer(e.customerId).name };
  }

  /** What a customer owes. Payments settle the oldest udhaar first (FIFO), so "overdue" stays honest. */
  position(customerId, today) {
    const mine = this.db.entries.filter(e => e.customerId === customerId && !e.voided).sort((a, b) => a.ts - b.ts);
    const udhaar = mine.filter(e => e.type === 'udhaar').map(e => ({ ...e, left: e.amount }));
    let paid = mine.filter(e => e.type === 'payment').reduce((s, e) => s + e.amount, 0);
    const balance = udhaar.reduce((s, e) => s + e.amount, 0) - paid;
    for (const e of udhaar) { const t = Math.min(e.left, paid); e.left -= t; paid -= t; }
    const open = udhaar.filter(e => e.left > 0);
    const todayIso = iso(today);
    const late = open.filter(e => e.due && e.due < todayIso);
    const overdueSince = late.length ? late.map(e => e.due).sort()[0] : null;
    return {
      balance,
      overdue: late.reduce((s, e) => s + e.left, 0),
      overdueSince,
      overdueDays: overdueSince ? Math.round((today - new Date(overdueSince + 'T00:00:00Z')) / 864e5) : 0,
      nextDue: open.filter(e => e.due && e.due >= todayIso).map(e => e.due).sort()[0] || null,
    };
  }

  snapshot(today) {
    const customers = this.db.customers
      .map(c => ({ ...c, ...this.position(c.id, today) }))
      .sort((a, b) => b.balance - a.balance || b.lastTs - a.lastTs);
    const owing = customers.filter(c => c.balance > 0);
    const recent = this.db.entries.filter(e => !e.voided).slice(-8).reverse()
      .map(e => ({ ...e, name: (this.customer(e.customerId) || {}).name || '?' }));
    return {
      customers,
      total: owing.reduce((s, c) => s + c.balance, 0),
      owingCount: owing.length,
      overdueCount: customers.filter(c => c.overdue > 0).length,
      recent,
    };
  }

  reset() { this.db = { customers: [], entries: [] }; this.save(); }

  /** Sample shop so reviewers can try every command in the first minute. */
  seedDemo(today) {
    this.reset();
    const hour = 3600e3, day = 24 * hour;
    const plan = [
      ['Sharma ji', 'hi', [['udhaar', 340, -9], ['udhaar', 120, 10]]],
      ['Gurpreet paaji', 'pa', [['udhaar', 1250, -3], ['payment', 250, null]]],
      ['Patil kaka', 'mr', [['udhaar', 600, 5]]],
      ['Meena didi', 'hi', [['udhaar', 85, null]]],
      ['Raju bhai', 'hi', [['udhaar', 2100, -21]]],
    ];
    let k = 0;
    for (const [name, lang, items] of plan) {
      const c = this.addCustomer({ name, lang });
      for (const [type, amount, dueOffset] of items) {
        const e = this.addEntry({ customerId: c.id, type, amount, due: dueOffset == null ? null : iso(addDays(today, dueOffset)), transcript: 'demo' });
        e.ts = Date.now() - (plan.length * 3 - k++) * hour * 5 - (dueOffset < 0 ? -dueOffset * day : 0);
        c.lastTs = e.ts;
      }
    }
    this.save();
  }
}

module.exports = { Store };
