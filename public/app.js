'use strict';
/* Bahi-Khata Bol front end: mic -> browser speech-to-text -> /api/command -> spoken read-back. No frameworks, no build step. */

const LANGS = {
  hi: { rec: 'hi-IN', tap: 'बोलने के लिए दबाइए', listening: 'सुन रहा हूँ… बोलिए', thinking: 'समझ रहा हूँ…', total: 'कुल बाकी', people: 'ग्राहक', overdue: 'देर से',
    late: n => `${n} दिन की देर`, recent: 'आज की एंट्री', remind: 'याद दिलाएँ', send: 'WhatsApp पर भेजें', hear: '🔊 सुनें', type: 'या यहाँ लिखकर भेजिए',
    phone: 'ग्राहक का फ़ोन नंबर', pay: 'जमा', add: 'उधार', empty: 'अभी कोई एंट्री नहीं। माइक दबाकर बोलिए, या नीचे "Load demo shop" दबाइए।',
    ex: ['Sharma ji ke 340 likh, Diwali tak', 'Sharma ji ne 200 diye', 'Sharma ji ko yaad dila de', 'aaj kitna baaki hai?', 'galat ho gaya, hata de'] },
  pa: { rec: 'pa-IN', tap: 'ਬੋਲਣ ਲਈ ਦਬਾਓ', listening: 'ਸੁਣ ਰਿਹਾ ਹਾਂ… ਬੋਲੋ', thinking: 'ਸਮਝ ਰਿਹਾ ਹਾਂ…', total: 'ਕੁੱਲ ਬਾਕੀ', people: 'ਗਾਹਕ', overdue: 'ਦੇਰ ਨਾਲ',
    late: n => `${n} ਦਿਨ ਦੀ ਦੇਰ`, recent: 'ਅੱਜ ਦੀਆਂ ਐਂਟਰੀਆਂ', remind: 'ਯਾਦ ਕਰਾਓ', send: 'WhatsApp ਤੇ ਭੇਜੋ', hear: '🔊 ਸੁਣੋ', type: 'ਜਾਂ ਇੱਥੇ ਲਿਖੋ',
    phone: 'ਗਾਹਕ ਦਾ ਫ਼ੋਨ ਨੰਬਰ', pay: 'ਜਮ੍ਹਾ', add: 'ਉਧਾਰ', empty: 'ਹਾਲੇ ਕੋਈ ਐਂਟਰੀ ਨਹੀਂ। ਮਾਈਕ ਦਬਾ ਕੇ ਬੋਲੋ।',
    ex: ['Gurpreet paaji da 500 likh do, 5 din tak', 'Gurpreet paaji ne 200 ditte', 'Gurpreet paaji nu yaad karwa de', 'ajj kinna baaki hai?'] },
  mr: { rec: 'mr-IN', tap: 'बोलण्यासाठी दाबा', listening: 'ऐकत आहे… बोला', thinking: 'समजून घेत आहे…', total: 'एकूण बाकी', people: 'ग्राहक', overdue: 'उशिरा',
    late: n => `${n} दिवस उशीर`, recent: 'आजच्या नोंदी', remind: 'आठवण द्या', send: 'WhatsApp वर पाठवा', hear: '🔊 ऐका', type: 'किंवा इथे लिहा',
    phone: 'ग्राहकाचा फोन नंबर', pay: 'जमा', add: 'उधार', empty: 'अजून नोंद नाही. माइक दाबून बोला.',
    ex: ['Patil kaka yancha 300 liha, 15 tarikh paryant', 'Patil kaka kadun 200 aale', 'Patil kaka yanna aathvan pathav', 'aaj kiti baaki aahe?'] },
};
const MON = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const S = { lang: localStorage.getItem('lang') || 'hi', pending: null, data: null, rec: null };
const L = () => LANGS[S.lang];
const $ = s => document.querySelector(s);
const inr = n => '₹' + new Intl.NumberFormat('en-IN').format(Math.round(n));
const niceDate = d => { const [y, m, day] = d.split('-'); return `${+day} ${MON[m - 1]} ${y}`; };
const api = (path, body) => fetch('/api/' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : undefined).then(r => r.json());

// Tiny DOM helper. Text is always inserted as text nodes, so spoken names can never inject HTML.
const h = (tag, props = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v != null && v !== false) el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
};

// ---------- speech out ----------
function speak(text, lang = S.lang) {
  if (!('speechSynthesis' in window) || !text) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = LANGS[lang].rec;
  const voice = speechSynthesis.getVoices().find(v => v.lang.replace('_', '-').toLowerCase().startsWith(lang));
  if (voice) u.voice = voice;
  u.rate = 0.95;
  speechSynthesis.speak(u);
}

// ---------- speech in ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const MIC_ERRORS = {
  'not-allowed': 'Microphone is blocked. Allow the mic for this site in the browser, or type below.',
  'service-not-allowed': 'Microphone is blocked. Allow the mic for this site in the browser, or type below.',
  'no-speech': 'Nothing was heard. Tap the mic and try again.',
  'network': "The browser's speech service is unreachable. Type the command below instead.",
  'audio-capture': 'No microphone found. Type the command below instead.',
};

function setMic(on) {
  $('#mic').setAttribute('aria-pressed', String(on));
  $('#micLabel').textContent = on ? L().listening : L().tap;
}
function showReply(text, isError) { const r = $('#reply'); r.textContent = text; r.classList.toggle('err', !!isError); }

function toggleMic() {
  if (S.rec) { S.rec.stop(); return; }
  if (!SR) return showReply('This browser has no speech recognition. Use Chrome on Android or desktop, or type below.', true);
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  const rec = new SR();
  S.rec = rec;
  rec.lang = L().rec;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  let finalText = '';
  rec.onstart = () => { setMic(true); showReply(''); };
  rec.onresult = e => {
    const joined = [...e.results].map(r => r[0].transcript).join(' ');
    $('#heard').textContent = '“' + joined + '”';
    if (e.results[e.results.length - 1].isFinal) finalText = joined;
  };
  rec.onerror = e => showReply(MIC_ERRORS[e.error] || 'Mic error: ' + e.error, true);
  rec.onend = () => { S.rec = null; setMic(false); if (finalText) send(finalText); };
  try { rec.start(); } catch { S.rec = null; }
}

// ---------- talking to the server ----------
async function send(text) {
  text = text.trim();
  if (!text) return;
  $('#heard').textContent = '“' + text + '”';
  $('#micLabel').textContent = L().thinking;
  try {
    const r = await api('command', { text, lang: S.lang, pending: S.pending });
    S.pending = r.pending || null;
    showReply(r.say);
    speak(r.say);
    if (r.state) { S.data = r.state; render(); }
    showReminder(r.reminder, r.delivery);
  } catch {
    showReply('Could not reach the server. Is it running?', true);
  }
  $('#micLabel').textContent = L().tap;
}

const waHref = (phone, text) => {
  const d = String(phone || '').replace(/\D/g, '');
  return `https://wa.me/${d.length === 10 ? '91' + d : d}?text=${encodeURIComponent(text)}`;
};

function showReminder(r, delivery) {
  const box = $('#reminder');
  if (!r) { box.hidden = true; return; }
  const link = h('a', { class: 'btn wa', href: waHref(r.phone, r.text), target: '_blank', rel: 'noopener' }, L().send);
  const phone = h('input', { type: 'tel', inputmode: 'tel', placeholder: L().phone, value: r.phone || '', 'aria-label': L().phone, onchange: async e => {
    await api('customer', { id: r.customerId, phone: e.target.value });
    link.href = waHref(e.target.value, r.text);
  } });
  const note = delivery && delivery.sent ? 'Sent through the WhatsApp API.'
    : 'No WhatsApp API key is set, so this opens WhatsApp with the message ready to send.';
  box.replaceChildren(
    h('p', {}, r.text),
    h('div', { class: 'row' }, link, h('button', { class: 'btn ghost', type: 'button', onclick: () => speak(r.text, r.lang) }, L().hear), phone),
    h('p', { class: 'note' }, note),
  );
  box.hidden = false;
}

async function remind(id) {
  const r = await api('remind', { id });
  if (r.ok) { showReminder(r.reminder, r.delivery); showReply(''); $('#reminder').scrollIntoView({ behavior: 'smooth', block: 'center' }); }
}

// ---------- rendering ----------
function render() {
  const d = S.data, ui = L();
  if (!d) return;
  $('#sumLine').replaceChildren(
    h('span', { class: 'sum-label' }, ui.total),
    h('strong', { class: 'sum-amt' }, inr(d.total)),
    h('span', { class: 'sum-meta' }, `${d.owingCount} ${ui.people} · ${d.overdueCount} ${ui.overdue}`),
  );
  $('#people').replaceChildren(...(d.customers.length ? d.customers.map(c => h('li', {},
    h('span', { class: 'who' }, c.name),
    h('span', { class: 'amt' + (c.balance > 0 ? '' : ' clear') }, c.balance > 0 ? inr(c.balance) : '✓'),
    h('div', { class: 'meta' },
      c.overdue > 0 && h('span', { class: 'late' }, ui.late(c.overdueDays)),
      c.nextDue && h('span', {}, '📅 ' + niceDate(c.nextDue)),
      h('select', { 'aria-label': 'Reminder language', onchange: async e => { S.data = (await api('customer', { id: c.id, lang: e.target.value })).state; } },
        ...['hi', 'pa', 'mr'].map(k => h('option', { value: k, selected: c.lang === k }, { hi: 'हिन्दी', pa: 'ਪੰਜਾਬੀ', mr: 'मराठी' }[k]))),
      c.balance > 0 && h('button', { class: 'btn ghost', type: 'button', onclick: () => remind(c.id) }, ui.remind),
    ))) : [h('li', { class: 'empty' }, ui.empty)]));
  $('#recentTitle').textContent = ui.recent;
  $('#recent').replaceChildren(...d.recent.map(e => h('li', {},
    h('span', {}, `${e.name} · ${e.type === 'payment' ? ui.pay : ui.add}`),
    h('span', { class: e.type === 'payment' ? 'pay' : 'add' }, (e.type === 'payment' ? '+ ' : '') + inr(e.amount)))));
}

function applyLang() {
  const ui = L();
  localStorage.setItem('lang', S.lang);
  document.documentElement.lang = S.lang;
  $('#lang').value = S.lang;
  $('#typeLabel').textContent = ui.type;
  $('#typedText').placeholder = ui.ex[0];
  $('#micLabel').textContent = S.rec ? ui.listening : ui.tap;
  $('#examples').replaceChildren(...ui.ex.map(t => h('button', { type: 'button', onclick: () => send(t) }, t)));
  render();
}

// ---------- start ----------
$('#mic').addEventListener('click', toggleMic);
$('#lang').addEventListener('change', e => { S.lang = e.target.value; S.pending = null; applyLang(); });
$('#typed').addEventListener('submit', e => { e.preventDefault(); const i = $('#typedText'); send(i.value); i.value = ''; });
$('#seed').addEventListener('click', async () => { S.data = (await api('demo/seed', {})).state; render(); });
$('#wipe').addEventListener('click', async () => { if (confirm('Delete every customer and entry?')) { S.data = (await api('demo/reset', {})).state; render(); showReminder(null); } });
if ('speechSynthesis' in window) speechSynthesis.getVoices();

(async function init() {
  applyLang();
  try {
    const r = await api('state');
    S.data = r.state;
    $('#status').replaceChildren(...[
      h('span', {}, 'AI fallback: ' + r.config.llm),
      h('span', {}, 'WhatsApp API: ' + r.config.whatsapp),
      SR ? null : h('span', {}, 'Mic: use Chrome')].filter(Boolean));
    render();
  } catch { showReply('Could not reach the server.', true); }
})();
