# बही-खाता बोल · Bahi-Khata Bol

**A voice-first udhaar ledger for India's kirana shopkeepers.** Speak while you serve; it writes the entry, reads back a short confirmation, and can remind a customer on WhatsApp in *their* language. Hindi, Punjabi and Marathi, with English words mixed in.

> Hackathon Round 2 · Theme: **Livelihoods and small business** · one core flow, working end to end.

## Run it (one command)

```bash
docker compose up --build
```

Open **http://localhost:3000**. No `.env` file and no API keys are needed.

No Docker? `node server.js` works too (Node 20+, **zero npm dependencies**, nothing to install).

> **Use Chrome** (desktop or Android) for the microphone. Firefox has no speech recognition, so the text box and example chips work there instead. Mic access needs `localhost` or HTTPS.

## Try it in 60 seconds

1. Click **Load demo shop** (bottom right of the ledger page).
2. Tap the yellow mic and say one of these (or tap an example chip to send it as text):

| You say | What happens |
|---|---|
| `Sharma ji ke 340 likh, Holi tak` | Adds ₹340 udhaar, saves the due date, reads back the new total |
| `Sharma ji ne 200 diye` / `Meena didi se 100 mile` | Records a payment (oldest udhaar is cleared first) |
| `Sharma ji ko yaad dila de` | Builds a polite reminder in **that customer's language**; one tap sends it on WhatsApp |
| `aaj kitna baaki hai?` | Speaks the day-end total and who owes the most |
| `Sharma ji ka kitna baaki hai` | Speaks one customer's balance |
| `galat ho gaya, hata de` | Undoes the last entry |
| `ਗੁਰਪ੍ਰੀਤ ਪਾਜੀ ਦਾ 500 ਲਿਖ ਦੋ` · `Patil kaka yancha 300 liha` | Same commands in Punjabi / Marathi, any script |

If the name or amount is missing it asks ("कितने रुपये?") and takes the answer in the next sentence.
Numbers can be digits or words: `teen sau chalis`, `dhai sau`, `saade teen sau`, `do hazaar paanch sau`, `१२५०`.
Due dates: `Diwali tak`, `5 din mein`, `agle hafte`, `15 tarikh tak`, `mahine ke end tak`, `kal tak`.

## How it works

```
mic ──▶ browser speech-to-text ──▶ POST /api/command ──▶ lib/parser.js (rules: intent, name, amount, due date)
                                                         │         └─ optional LLM rescue (only if a key is set)
                                                         ▼
 spoken read-back ◀── lib/phrases.js ◀── lib/engine.js ──▶ lib/store.js (JSON ledger, FIFO overdue)
 (browser text-to-speech)                        └──▶ reminder text in the customer's language ──▶ wa.me link / WhatsApp API
```

| File | Job |
|---|---|
| `lib/parser.js` | Hinglish / Punjabi / Marathi command parser: number words, code-switching, festivals, relative dates, name skeletons so *Sharma / Sarma / शर्मा* are one person |
| `lib/engine.js` | Turns a parsed command into a ledger action and a reply; handles follow-up questions |
| `lib/store.js` | Atomic JSON ledger; undo is a soft-delete; overdue is computed FIFO |
| `lib/phrases.js` | Replies and reminder messages in 3 languages |
| `lib/integrations.js` | Optional Claude fallback and WhatsApp Cloud API; both off without keys |
| `public/` | The single-page UI (no framework, no build step) |

## Build-requirements checklist

- [x] Public GitHub repo; `docker-compose.yml` starts the app with one command
- [x] App on a mapped port (`3000:3000`) and shows the real main screen, not a server default page
- [x] Starts with **no secret keys**; keyed features show `key not set` and fall back
- [x] `.env.example` with placeholders (placeholders count as "not set"); works without a `.env`
- [x] Original code written for this hackathon: ~870 lines of server and client logic, plus CSS, HTML and 16 tests (~1,140 lines in total); no starter template

## Optional keys (all off by default)

| Variable | Adds | Without it |
|---|---|---|
| `ANTHROPIC_API_KEY` | Claude rescues sentences the rules can't parse | The app asks the shopkeeper to repeat |
| `WHATSAPP_TOKEN` + `WHATSAPP_PHONE_NUMBER_ID` | Reminders send automatically | One-tap `wa.me` link opens WhatsApp with the message ready |
| `SHOP_NAME` | Shop name inside reminders | Default "हमारी दुकान" in the customer's language |

## What is real, and what is still a prototype

Being straight about this matters more than a bigger feature list:

- **Speech recognition and read-back use the browser's built-in Web Speech API.** It is free and needs no key, but Chrome sends audio to Google's servers, so it needs internet and accuracy in noisy shops is untested. Production plan: an Indic ASR model or API, tuned on real shop noise.
- **Reminders are text plus a one-tap WhatsApp link**, and the 🔊 button plays the same message aloud in the customer's language. Sending an actual *audio* voice note (text-to-speech to an audio file to WhatsApp media upload) is on the roadmap, not built. The WhatsApp Cloud API send path is written but untested without credentials, and business-initiated messages need Meta-approved templates.
- **Festival dates** (`lib/parser.js`, `FEST_DATES`) are a small hand-kept table for Diwali/Holi/Rakhi and must be refreshed yearly.
- **Customer matching** is exact on a consonant skeleton, with a one-edit tolerance only for long names. Two customers with the same first name resolve to the most recently used one; the spoken read-back always says which name was used, and "galat ho gaya" undoes it.
- One shop per instance, no login, JSON-file storage. Fine for a single-shopkeeper pilot, not for multi-tenant production.

## Develop

```bash
node --test          # 16 tests: parser, engine, ledger maths
PORT=3000 node server.js
```
