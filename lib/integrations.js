'use strict';
/**
 * Optional integrations. Every one of them is OFF unless its key is set, and the app never needs them to start.
 * Placeholder values copied from .env.example (e.g. "your_key_here") count as "not set".
 */
const envSet = name => {
  const v = process.env[name];
  return !!v && !/^(your_|changeme|xxx|<)/i.test(v.trim());
};

const status = () => ({
  llm: envSet('ANTHROPIC_API_KEY') ? 'enabled' : 'key not set',
  whatsapp: envSet('WHATSAPP_TOKEN') && envSet('WHATSAPP_PHONE_NUMBER_ID') ? 'enabled' : 'key not set',
});

const SYSTEM = `You convert one spoken command from an Indian kirana shopkeeper (Hindi/Punjabi/Marathi/English mix) into JSON.
Reply with ONLY a JSON object: {"intent":"add|pay|remind|balance|summary|undo|unknown","name":string|null,"amount":number|null,"due_in_days":number|null}.
add = shopkeeper gives goods on credit (udhaar). pay = customer paid money back. remind = send payment reminder. balance = one customer's due. summary = total due of everyone. undo = delete last entry.`;

/** Rescues utterances the rule parser could not understand. Returns a partial parse or null. Never throws. */
async function llmParse(text) {
  if (!envSet('ANTHROPIC_API_KEY')) return null;
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: process.env.LLM_MODEL || 'claude-haiku-5-5', max_tokens: 150, system: SYSTEM, messages: [{ role: 'user', content: String(text).slice(0, 300) }] }),
      signal: AbortSignal.timeout(6000),
    });
    const body = await res.json();
    const m = (body.content && body.content[0] && body.content[0].text || '').match(/\{[\s\S]*\}/);
    if (!m) return null;
    const j = JSON.parse(m[0]);
    if (!['add', 'pay', 'remind', 'balance', 'summary', 'undo'].includes(j.intent)) return null;
    const { istToday, iso, addDays } = require('./parser');
    return {
      intent: j.intent,
      name: typeof j.name === 'string' && j.name.length < 40 ? j.name.trim() : null,
      amount: Number.isFinite(j.amount) && j.amount > 0 ? Math.round(j.amount) : null,
      due: Number.isFinite(j.due_in_days) ? { iso: iso(addDays(istToday(), j.due_in_days)), label: 'llm' } : null,
      confidence: 0.7,
    };
  } catch { return null; }
}

const waLink = (phone, text) => {
  const d = String(phone || '').replace(/\D/g, '');
  const num = d.length === 10 ? '91' + d : d;
  return `https://wa.me/${num}?text=${encodeURIComponent(text)}`;
};

/** Sends via WhatsApp Cloud API when configured; otherwise tells the caller to use the click-to-send link. */
async function sendWhatsApp(phone, text) {
  if (!envSet('WHATSAPP_TOKEN') || !envSet('WHATSAPP_PHONE_NUMBER_ID')) return { sent: false, reason: 'WHATSAPP_TOKEN not set' };
  if (!phone) return { sent: false, reason: 'no phone number saved for this customer' };
  try {
    const d = String(phone).replace(/\D/g, '');
    const res = await fetch(`https://graph.facebook.com/v20.0/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.WHATSAPP_TOKEN}` },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: d.length === 10 ? '91' + d : d, type: 'text', text: { body: text } }),
      signal: AbortSignal.timeout(8000),
    });
    return res.ok ? { sent: true } : { sent: false, reason: `WhatsApp API returned ${res.status}` };
  } catch (e) { return { sent: false, reason: 'WhatsApp API unreachable' }; }
}

module.exports = { envSet, status, llmParse, sendWhatsApp, waLink };
