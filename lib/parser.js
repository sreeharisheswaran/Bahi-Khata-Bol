'use strict';
/**
 * Rule-based parser for spoken kirana-ledger commands.
 * Understands Hindi / Punjabi / Marathi (Devanagari, Gurmukhi or Roman "Hinglish")
 * with English code-switching. Pure functions: no network, no API keys.
 *
 *   "Sharma ji ke 340 likh, Diwali tak"  -> { intent:'add', name:'Sharma ji', amount:340, due:{iso:'2027-10-29'} }
 *   "Sharma ji ko yaad dila de"          -> { intent:'remind', name:'Sharma ji' }
 *   "aaj kitna baaki hai"                -> { intent:'summary' }
 */

const N = s => String(s).normalize('NFC');
const set = a => new Set(a.map(N));
// kw(['likh*','mila']): entries ending in * match by prefix, others exactly
const kw = list => {
  const ex = new Set(), pre = [];
  for (const w of list.map(N)) { if (w.endsWith('*')) pre.push(w.slice(0, -1)); else ex.add(w); }
  return t => ex.has(t) || pre.some(p => t.startsWith(p));
};

// ---------- dates (all math is on IST calendar days, stored as UTC midnight) ----------
const istToday = (ms = Date.now()) => {
  const d = new Date(ms + 19800000);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
};
const iso = d => d.toISOString().slice(0, 10);
const addDays = (d, n) => new Date(d.getTime() + n * 864e5);
const addMonths = (d, n) => { const r = new Date(d); r.setUTCMonth(r.getUTCMonth() + n); return r; };

// Festival dates are approximate and must be refreshed yearly (or swapped for a panchang API).
const FEST_DATES = { diwali: ['2026-11-08', '2027-10-29'], holi: ['2027-03-22'], rakhi: ['2027-08-19'] };
const FEST_WORDS = {
  diwali: set(['diwali', 'divali', 'deepavali', 'दिवाली', 'दीवाली', 'दीपावली', 'दिवाळी', 'ਦੀਵਾਲੀ', 'ਦਿਵਾਲੀ']),
  holi: set(['holi', 'होली', 'होळी', 'ਹੋਲੀ']),
  rakhi: set(['rakhi', 'rakshabandhan', 'राखी', 'रक्षाबंधन', 'ਰੱਖੜੀ']),
};

// ---------- number words ----------
const ROMAN = ('ek do teen char paanch chhe saat aath nau das gyarah barah terah chaudah pandrah solah satrah atharah unnis bees ' +
  'ikkis baais teis chaubis pachchis chhabbis sattais atthais untis tis iktis battis taintis chauntis paintis chhattis saintis adtis untalis chalis ' +
  'iktalis bayalis taintalis chauvalis paintalis chhiyalis saintalis adtalis unchas pachas ikyavan bavan tirpan chauvan pachpan chhappan sattavan atthavan unsath saath ' +
  'iksath basath tirsath chausath painsath chhiyasath sadsath adsath unhattar sattar ikhattar bahattar tihattar chauhattar pachhattar chhihattar satattar athattar unnasi assi ' +
  'ikyasi bayasi tirasi chaurasi pachasi chhiyasi sattasi atthasi navasi nabbe ikyanve banve tiranve chauranve panchanve chhiyanve sattanve atthanve ninyanve').split(' ');
const DEVA = ('एक दो तीन चार पांच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस बीस ' +
  'इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस चालीस ' +
  'इकतालीस बयालीस तैंतालीस चौवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ साठ ' +
  'इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उन्यासी अस्सी ' +
  'इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी नब्बे इक्यानवे बानवे तिरानवे चौरानवे पचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे').split(' ');
const NUMWORDS = new Map();
ROMAN.forEach((w, i) => NUMWORDS.set(N(w), i + 1));
DEVA.forEach((w, i) => NUMWORDS.set(N(w), i + 1));
for (const [w, v] of Object.entries({
  panch: 5, paach: 5, chaar: 4, tin: 3, chhah: 6, chah: 6, aat: 8, nao: 9, dus: 10, bis: 20, pachis: 25, pachees: 25, tees: 30, chalees: 40, pachaas: 50, pandra: 15,
  'पाँच': 5, 'छः': 6, 'छे': 6, 'पन्द्रह': 15, 'अठाईस': 28, 'तेंतीस': 33, 'पैतीस': 35, 'पचीस': 25,
  'दोन': 2, 'पाच': 5, 'सहा': 6, 'नऊ': 9, 'दहा': 10, 'वीस': 20, 'चाळीस': 40, 'पन्नास': 50, 'ऐंशी': 80, 'नव्वद': 90,
  'ਇੱਕ': 1, 'ਦੋ': 2, 'ਤਿੰਨ': 3, 'ਚਾਰ': 4, 'ਪੰਜ': 5, 'ਛੇ': 6, 'ਸੱਤ': 7, 'ਅੱਠ': 8, 'ਨੌਂ': 9, 'ਦਸ': 10, 'ਵੀਹ': 20, 'ਤੀਹ': 30, 'ਚਾਲੀ': 40, 'ਪੰਜਾਹ': 50, 'ਸੱਠ': 60, 'ਸੱਤਰ': 70, 'ਅੱਸੀ': 80, 'ਨੱਬੇ': 90,
})) NUMWORDS.set(N(w), v);
const SAU = set(['sau', 'सौ', 'ਸੌ', 'शंभर', 'shambhar']);
const THOUSAND = set(['hazaar', 'hazar', 'hajar', 'हज़ार', 'हजार', 'ਹਜ਼ਾਰ', 'ਹਜਾਰ']);
const LAKH = set(['lakh', 'lac', 'लाख', 'ਲੱਖ']);
const FRAC = new Map([['dhai', 2.5], ['ढाई', 2.5], ['ਢਾਈ', 2.5], ['derh', 1.5], ['डेढ़', 1.5], ['डेढ', 1.5], ['ਡੇਢ', 1.5], ['sawa', 1.25], ['सवा', 1.25], ['ਸਵਾ', 1.25]].map(([k, v]) => [N(k), v]));
const HALF = set(['saade', 'sade', 'साढ़े', 'साढे', 'ਸਾਢੇ']); // "saade teen sau" = 350
const LONE_SKIP = set(['do', 'दो', 'ਦੋ', 'ek', 'एक', 'ਇੱਕ', 'दोन']); // "likh do" means "write", not 2

function numValue(t) {
  if (!t) return null;
  if (/^\d+$/.test(t)) return { k: 'n', v: +t };
  if (NUMWORDS.has(t)) return { k: 'n', v: NUMWORDS.get(t) };
  if (SAU.has(t)) return { k: 'sau' };
  if (THOUSAND.has(t)) return { k: 'th' };
  if (LAKH.has(t)) return { k: 'lk' };
  if (FRAC.has(t)) return { k: 'f', v: FRAC.get(t) };
  if (HALF.has(t)) return { k: 'half' };
  return null;
}

/** Finds every number in a token list: digits or words ("teen sau chalis", "dhai sau", "do hazaar paanch sau"). */
function scanNumbers(tokens) {
  const out = [];
  for (let i = 0; i < tokens.length;) {
    if (!numValue(tokens[i])) { i++; continue; }
    const start = i;
    let total = 0, cur = 0, prev = null, t;
    while (i < tokens.length && (t = numValue(tokens[i]))) {
      if (t.k === 'n' || t.k === 'f') { if (prev === 'n' || prev === 'f') break; cur += t.v; }
      else if (t.k === 'half') { if (prev) break; cur += 0.5; }
      else if (t.k === 'sau') cur = (cur || 1) * 100;
      else if (t.k === 'th') { total += (cur || 1) * 1000; cur = 0; }
      else { total += (cur || 1) * 100000; cur = 0; }
      prev = t.k; i++;
    }
    const lone = i - start === 1 && LONE_SKIP.has(tokens[start]);
    if (i > start && !lone) out.push({ value: Math.round(total + cur), start, end: i });
    if (i === start) i++;
  }
  return out;
}

// ---------- vocabulary ----------
const HONORIFICS = set(['ji', 'जी', 'ਜੀ', 'bhai', 'भाई', 'bhaiya', 'भैया', 'sahab', 'साहब', 'saheb', 'साहेब', 'paaji', 'paji', 'पाजी', 'ਪਾਜੀ', 'kaka', 'काका',
  'tai', 'ताई', 'didi', 'दीदी', 'aunty', 'आंटी', 'uncle', 'अंकल', 'mama', 'मामा', 'chacha', 'चाचा', 'seth', 'सेठ', 'bhau', 'भाऊ', 'dada', 'दादा', 'amma', 'अम्मा']);
const FILLERS = set(['aaj', 'ajj', 'aj', 'आज', 'ਅੱਜ', 'abhi', 'अभी', 'arre', 'are', 'अरे', 'suno', 'sun', 'सुनो', 'सुन', 'ਸੁਣ', 'please', 'plz', 'hello', 'haan', 'हाँ', 'हां', 'ਹਾਂ', 'bahi', 'khata', 'बही', 'खाता']);
const PARTICLES = set(['ke', 'ka', 'ki', 'ko', 'ne', 'se', 'da', 'di', 'nu', 'cha', 'chi', 'che', 'yancha', 'yanchi', 'yanche', 'yanna', 'kadun', 'kadoon',
  'के', 'का', 'की', 'को', 'ने', 'से', 'नू', 'चा', 'ची', 'चे', 'यांचा', 'यांची', 'यांचे', 'यांना', 'कडून', 'ਦੇ', 'ਦਾ', 'ਦੀ', 'ਨੂੰ', 'ਨੇ', 'ਤੋਂ']);
const PAY_PARTICLES = set(['ne', 'ने', 'ਨੇ', 'se', 'से', 'ਤੋਂ', 'kadun', 'kadoon', 'कडून']);

const isWrite = kw(['likh*', 'लिख*', 'ਲਿਖ*', 'liha*', 'लिह*', 'lihi', 'लिही', 'daal*', 'डाल*', 'chadha*', 'चढ़ा*', 'चढा*', 'jod*', 'जोड़*', 'जोड*', 'add', 'udhaar', 'udhar', 'उधार', 'ਉਧਾਰ']);
const isPayStrong = kw(['jama', 'जमा', 'ਜਮ੍ਹਾ', 'mila', 'मिला', 'mile', 'मिले', 'wapas*', 'वापस*', 'ਵਾਪਸ*', 'chukta*', 'चुकता*', 'paid', 'received', 'aaye', 'आए', 'aaya', 'आया', 'ਆਏ', 'aale', 'आले', 'bhar*', 'भर*']);
const isPayWeak = kw(['diye', 'दिए', 'दिये', 'diya', 'दिया', 'ditte', 'ਦਿੱਤੇ', 'ਦਿੱਤਾ', 'dile', 'दिले']);
const isUndo = kw(['undo', 'galat*', 'गलत*', 'ਗਲਤ*', 'ਗ਼ਲਤ*', 'hata*', 'हटा*', 'ਹਟਾ*', 'cancel', 'radd*', 'रद्द*', 'delete', 'kadh*', 'काढ*', 'चूक', 'ulta', 'उल्टा']);
const isRemind = kw(['yaad*', 'याद*', 'ਯਾਦ*', 'remind*', 'tagad*', 'तगाद*', 'aathvan*', 'आठवण*', 'message', 'msg', 'whatsapp', 'bhej*', 'भेज*', 'ਭੇਜ*', 'pathav*', 'पाठव*']);
const isQuery = kw(['kitna', 'kitne', 'kitni', 'कितना', 'कितने', 'कितनी', 'ਕਿੰਨਾ', 'ਕਿੰਨੇ', 'kinna', 'kinne', 'kiti', 'किती', 'total', 'kul', 'कुल', 'ਕੁੱਲ', 'ekun', 'एकूण',
  'bata*', 'बता*', 'ਦੱਸ*', 'sang*', 'सांग*', 'dikha*', 'दिखा*', 'balance', 'hisab', 'हिसाब', 'ਹਿਸਾਬ', 'baaki', 'baki', 'बाकी', 'ਬਾਕੀ']);
const isSettle = kw(['pura', 'poora', 'पूरा', 'पुरा', 'sara', 'saara', 'सारा', 'ਪੂਰਾ', 'ਸਾਰਾ', 'full', 'sagle', 'सगळे', 'सर्व']);

const TAK = set(['tak', 'तक', 'ਤੱਕ', 'ਤਕ', 'paryant', 'पर्यंत']);
const TOMORROW = set(['kal', 'कल', 'ਕੱਲ੍ਹ', 'ਕੱਲ', 'udya', 'उद्या']);
const DAY_AFTER = set(['parso', 'parson', 'परसों', 'परसो', 'ਪਰਸੋਂ', 'parva', 'परवा']);
const NEXT = set(['agle', 'agla', 'अगले', 'अगला', 'ਅਗਲੇ', 'ਅਗਲਾ', 'next', 'pudhil', 'पुढील', 'पुढच्या']);
const U_DAY = set(['din', 'दिन', 'ਦਿਨ', 'divas', 'दिवस', 'dino', 'दिनों']);
const U_WEEK = set(['hafte', 'hafta', 'हफ्ते', 'हफ़्ते', 'हफ्ता', 'ਹਫ਼ਤੇ', 'ਹਫ਼ਤਾ', 'ਹਫਤੇ', 'aathvade', 'आठवडे', 'आठवडा', 'week']);
const U_MONTH = set(['mahine', 'mahina', 'महीने', 'महीना', 'ਮਹੀਨੇ', 'ਮਹੀਨਾ', 'महिन्यात', 'महिना', 'month']);
const U_DATE = set(['tarikh', 'tareekh', 'तारीख', 'तारीख़', 'ਤਰੀਕ', 'ਤਾਰੀਖ਼', 'तारखेला']);
const M_END = set(['end', 'aakhir', 'akhir', 'आखिर', 'ਅੰਤ', 'shevat', 'शेवट']);

// ---------- text helpers ----------
const DEVA_DIGITS = '०१२३४५६७८९', GURM_DIGITS = '੦੧੨੩੪੫੬੭੮੯';
function normalize(text) {
  return N(text).toLowerCase()
    .replace(/[०-९]/g, d => DEVA_DIGITS.indexOf(d))
    .replace(/[੦-੯]/g, d => GURM_DIGITS.indexOf(d))
    .replace(/(\d),(?=\d{2,3}(\D|$))/g, '$1')
    .replace(/₹|\brs\.?(?=\s|\d|$)|\brup[aei]\w*|रुपये|रुपए|रुपया|रुपिया|ਰੁਪਏ/g, ' ')
    .replace(/[^\p{L}\p{N}\p{M}\s]/gu, ' ')
    .replace(/\s+/g, ' ').trim();
}

const displayName = toks => toks.map(t => (/^[a-z]/.test(t) && !HONORIFICS.has(t) ? t[0].toUpperCase() + t.slice(1) : t)).join(' ');

// Consonant skeleton so "Sharma", "Sarma" and "शर्मा" all match the same customer.
const CONS = {};
[...'कखगघङचछजझञटठडढणतथदधनपफबभमयरलळवशषसह'].forEach((c, i) => { CONS[c] = 'kkggnccjjnttddnttddnppbbmyrllvsssh'[i]; });
[...'ਕਖਗਘਙਚਛਜਝਞਟਠਡਢਣਤਥਦਧਨਪਫਬਭਮਯਰਲਵਸਹ'].forEach((c, i) => { CONS[c] = 'kkggnccjjnttddnttddnppbbmyrlvsh'[i]; });
function skeleton(name) {
  let s = String(name).normalize('NFD').toLowerCase().split(' ').filter(w => !HONORIFICS.has(N(w))).join('');
  s = s.replace(/ch/g, '1').replace(/sh/g, 's').replace(/([kgtdbpj])h/g, '$1').replace(/c/g, 'k')
    .replace(/q/g, 'k').replace(/z/g, 'j').replace(/f/g, 'p').replace(/w/g, 'v').replace(/x/g, 'ks');
  let out = '';
  for (const ch of s) out += ch === '1' ? 'c' : CONS[ch] || (/[a-z]/.test(ch) ? ch : '');
  return out.replace(/[aeiouyh]/g, '').replace(/(.)\1+/g, '$1');
}

// ---------- due dates ----------
function parseDue(tokens, today) {
  const used = new Set();
  const done = (date, label) => ({ date, iso: iso(date), label, used });
  for (const [fest, dates] of Object.entries(FEST_DATES)) {
    const i = tokens.findIndex(t => FEST_WORDS[fest].has(t));
    if (i < 0) continue;
    const d = dates.map(s => new Date(s + 'T00:00:00Z')).find(x => x >= today);
    if (d) { used.add(i); return done(d, fest); }
  }
  const hasTak = tokens.some(t => TAK.has(t));
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i], prev = numValue(tokens[i - 1]);
    const n = prev && prev.k === 'n' ? prev.v : NEXT.has(tokens[i - 1] || '') ? 1 : null;
    const eat = () => { used.add(i); if (n != null) used.add(i - 1); };
    if (U_DAY.has(t) && n != null) { eat(); return done(addDays(today, n), 'days'); }
    if (U_WEEK.has(t) && n != null) { eat(); return done(addDays(today, 7 * n), 'weeks'); }
    if (U_MONTH.has(t)) {
      if (tokens.some(x => M_END.has(x))) { used.add(i); return done(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0)), 'month-end'); }
      if (n != null) { eat(); return done(addMonths(today, n), 'months'); }
    }
    if (U_DATE.has(t) && prev && prev.k === 'n' && prev.v >= 1 && prev.v <= 31) {
      eat();
      let d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), prev.v));
      if (d < today) d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, prev.v));
      return done(d, 'date');
    }
    if (DAY_AFTER.has(t)) { used.add(i); return done(addDays(today, 2), 'parso'); }
    if (TOMORROW.has(t) && hasTak) { used.add(i); return done(addDays(today, 1), 'kal'); }
  }
  return null;
}

// ---------- main entry ----------
function parse(text, today = istToday()) {
  let tokens = normalize(text).split(' ').filter(Boolean);
  while (tokens.length > 1 && FILLERS.has(tokens[0])) tokens.shift();
  const out = { intent: 'unknown', name: null, amount: null, due: null, settle: false, heard: tokens.join(' '), confidence: 0 };
  if (!tokens.length) return out;

  const isKey = t => isWrite(t) || isPayStrong(t) || isPayWeak(t) || isUndo(t) || isRemind(t) || isQuery(t) || numValue(t);
  const p = tokens.findIndex((t, i) => i > 0 && PARTICLES.has(t));
  let nameEnd = p >= 0 ? p : tokens.findIndex(isKey);
  if (nameEnd < 0) nameEnd = tokens.length;
  let nameTokens = tokens.slice(0, nameEnd);
  let rest = tokens.slice(p >= 0 ? p + 1 : nameEnd);
  let particle = p >= 0 ? tokens[p] : null;
  if (nameTokens.some(isKey)) { nameTokens = []; rest = tokens; particle = null; }
  out.name = nameTokens.length ? displayName(nameTokens) : null;

  const any = fn => rest.some(fn);
  const payParticle = particle != null && PAY_PARTICLES.has(particle);
  const undo = any(isUndo), remind = any(isRemind), query = any(isQuery);
  const pay = any(isPayStrong) || (any(isPayWeak) && payParticle);
  const write = any(isWrite) || (any(isPayWeak) && !payParticle);

  const due = parseDue(rest, today);
  if (due) out.due = { iso: due.iso, label: due.label };
  const nums = scanNumbers(rest.map((t, i) => (due && due.used.has(i) ? '' : t)));
  out.amount = nums.length ? nums[0].value : null;
  out.settle = any(isSettle);

  if (undo) { out.intent = 'undo'; out.confidence = 0.9; }
  else if (remind) { out.intent = 'remind'; out.confidence = 0.9; }
  else if (pay) { out.intent = 'pay'; out.confidence = 0.9; }
  else if (write) { out.intent = 'add'; out.confidence = 0.9; }
  else if (out.amount != null && out.name && !query) { out.intent = 'add'; out.confidence = 0.6; }
  else if (query) { out.intent = out.name ? 'balance' : 'summary'; out.confidence = 0.85; }
  return out;
}

module.exports = { parse, normalize, scanNumbers, skeleton, istToday, iso, addDays, ROMAN_COUNT: ROMAN.length, DEVA_COUNT: DEVA.length };
