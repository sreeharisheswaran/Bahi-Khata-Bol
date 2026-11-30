'use strict';
/** Turns one spoken (or typed) command into a ledger action plus a short reply to be read aloud. */
const { parse, istToday } = require('./parser');
const { LANGS, say, fmtDate, SHOP } = require('./phrases');
const { waLink } = require('./integrations');

function buildReminder(store, c, today, shop) {
  const pos = store.position(c.id, today);
  const dueIso = pos.overdueSince || pos.nextDue;
  const text = say(c.lang, 'reminder', { name: c.name, shop: shop || SHOP[c.lang], amount: pos.balance, due: dueIso ? fmtDate(dueIso, c.lang) : null });
  return { customerId: c.id, name: c.name, lang: c.lang, phone: c.phone, amount: pos.balance, text, waLink: waLink(c.phone, text) };
}

/**
 * @param body  { text, lang, pending }  pending = the unanswered question from the previous turn, if any
 * @param deps  { llm?: fn, shop?: string, today?: Date }
 */
async function handleCommand(store, body, deps = {}) {
  const lang = LANGS.includes(body.lang) ? body.lang : 'hi';
  const today = deps.today || istToday();
  const shop = deps.shop;
  let p = parse(body.text, today);

  // The shopkeeper is answering "Kitne rupaye?" or "Kiske naam par?"
  if (body.pending && body.pending.parsed && p.intent === 'unknown') {
    const base = body.pending.parsed;
    if (body.pending.missing === 'amount' && p.amount != null) p = { ...base, amount: p.amount };
    else if (body.pending.missing === 'name' && p.name) p = { ...base, name: p.name };
  }
  // Optional LLM rescue for sentences the rules could not place (no-op without a key).
  if (p.intent === 'unknown' && deps.llm) {
    const l = await deps.llm(body.text, lang);
    if (l) p = { ...p, ...l, heard: p.heard };
  }

  const reply = (key, vars, extra = {}) => ({ ok: true, intent: p.intent, heard: p.heard, say: say(lang, key, vars), ...extra });
  const ask = missing => reply(missing === 'name' ? 'needName' : 'needAmount', {}, { pending: { parsed: p, missing } });

  switch (p.intent) {
    case 'add':
    case 'pay': {
      if (!p.name) return ask('name');
      let c = store.findCustomer(p.name);
      if (p.intent === 'pay' && p.settle && p.amount == null && c) p.amount = Math.max(0, store.position(c.id, today).balance);
      if (p.amount == null || p.amount <= 0) return ask('amount');
      let created = false;
      if (!c) {
        if (p.intent === 'pay') return reply('notFound', { name: p.name });
        c = store.addCustomer({ name: p.name, lang });
        created = true;
      }
      const entry = store.addEntry({ customerId: c.id, type: p.intent === 'add' ? 'udhaar' : 'payment', amount: p.amount, due: p.due ? p.due.iso : null, transcript: body.text });
      const total = store.position(c.id, today).balance;
      return reply(p.intent === 'add' ? 'added' : 'paid', { name: c.name, amount: p.amount, total, due: p.due ? fmtDate(p.due.iso, lang) : null }, { entry, created });
    }
    case 'remind': {
      if (!p.name) return ask('name');
      const c = store.findCustomer(p.name);
      if (!c) return reply('notFound', { name: p.name });
      const r = buildReminder(store, c, today, shop);
      if (r.amount <= 0) return reply('balanceZero', { name: c.name });
      return reply('remindReady', { name: c.name }, { reminder: r });
    }
    case 'balance': {
      const c = store.findCustomer(p.name);
      if (!c) return reply('notFound', { name: p.name });
      const total = store.position(c.id, today).balance;
      return reply(total > 0 ? 'balance' : 'balanceZero', { name: c.name, total });
    }
    case 'summary': {
      const s = store.snapshot(today);
      if (!s.owingCount) return reply('summaryZero');
      return reply('summary', { count: s.owingCount, total: s.total, topName: s.customers[0].name, topAmt: s.customers[0].balance });
    }
    case 'undo': {
      const e = store.undoLast();
      return e ? reply('undone', { name: e.name, amount: e.amount }) : reply('nothingToUndo');
    }
    default:
      return reply('unknown');
  }
}

module.exports = { handleCommand, buildReminder };
