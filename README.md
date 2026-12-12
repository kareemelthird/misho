# ميشو (Misho)

A little desk robot that speaks Egyptian Arabic. It runs in the browser on a
phone or tablet and talks to the **Gemini Live API** (`gemini-4-live`) over a
WebSocket. It has an animated **face**, wakes up when you call **"يا ميشو"**, and has a
mic, an optional camera, live captions, and long-term **memory** that stays on the device.

It is a static site: no server and no build step. GitHub Actions tests every push and deploys `main` to GitHub Pages.

## Files

| Path | What it is |
| --- | --- |
| `index.html` | Page markup and the Content-Security-Policy |
| `css/app.css` | Styles (light/dark follow the system) |
| `js/app.js` | App logic: settings, audio, camera, Live session, memory tools, daily limit |
| `js/memory.js` | Memory store: facts, last-conversation recap, backup/restore, safety rules |
| `js/face.js` | The animated face: eyes and mouth, states, moods, blinking, glances |
| `js/wake.js` | Wake word: matching "ميشو" and the speech-recognition restart loop |
| `js/tap-worklet.js` | AudioWorklet that streams mic samples |
| `sw.js` | Service worker: offline app shell |
| `manifest.webmanifest`, `icons/` | Install as an app ("Add to Home Screen") |
| `scripts/make-icons.py` | Regenerates the PNG icons (needs Pillow) |
| `scripts/serve.mjs` | Tiny static server for local runs and tests |
| `tests/` | Playwright tests, including a fake Gemini Live server |
| `.github/workflows/deploy.yml` | Test, then deploy to Pages |

## Run locally

The mic and camera only work on `https://` or `localhost`:

```sh
npm start            # http://127.0.0.1:8000
```

## Tests

```sh
npm install          # once (Node 18+; uses your installed Chrome locally)
npm test
```

The tests never call the real Gemini API or a real speech service. A fake speech recognizer
(`tests/fixtures.js`) checks:
- the wake word variants, and that ordinary speech doesn't wake him;
- that the mic is handed over only after the listener lets go;
- the request after his name;
- sleeping after a goodbye;
- the restart, back-off and blocked behaviour;
- pausing while the page is hidden.

The `gesture` test project applies Chrome's real autoplay rule, like a real phone: audio stays locked until
the page has had a tap. Automated Chrome doesn't enforce it, so the fixture emulates it, and a sanity
test checks that it's in effect.
 A fake Live server checks:
- the setup message;
- mic audio and camera frames;
- the remember and forget actions, a refused secret, and a cancelled save;
- captions, playback, and reconnecting with the resume handle after `goAway`;
- the last-conversation recap;
- the fallback when a model rejects the memory actions;
- a bad key;
- the daily limit.

## Deploy to GitHub Pages

1. Create a GitHub repo and push this folder to the `main` branch.
2. Open **Settings → Pages** and set **Source** to **GitHub Actions** (one time).
3. Each push to `main` runs the tests. If they pass, it deploys and sets the offline-cache
   version in `sw.js` to the commit id, so devices pick up the update.
4. Open `https://<user>.github.io/<repo>/` on the device, tap the gear icon, paste your Gemini API key, and save.
5. Optional: add to the home screen. **On iPhone/iPad, open the installed app and enter the key there once
   more**, because iOS keeps the home-screen app's storage separate from Safari's.

## The API key

- It is stored in `localStorage` on that device only, and sent only to
  `generativelanguage.googleapis.com`.
- Anyone who can use the device can read it. This setup suits a **personal** device.
  Don't share a device or a link that has the key on it.
- In Google AI Studio, give the key the tightest limits you can (Generative Language API only, plus a quota).
- Old links that carried the key in `#key=...` are imported once, and then the key
  is removed from the address bar.

## The face

- **Sleeping:** closed eyes, slow breathing, floating "z"s. He's listening for his name.
- **Waking:** eyes pop open.
- **Listening:** blue eyes that lean in when you talk.
- **Thinking:** looks up while he works out an answer.
- **Speaking:** the mouth moves with his voice.
- **Moods:** taken from what he says. "هههه / برافو" = happy, "واو / بجد؟" = surprised, "آسف / للأسف" = sad,
  "مش فاهم" = confused. He looks happy when he saves a memory and sad on errors.
- **Blinks and glances:** he blinks and glances around at random, less with the system's "reduce motion" setting.
- **Tap the face** to talk without saying his name.
- **Performance:** drawn at 30 fps with a cheap glow, to save battery.

## Waking him up ("يا ميشو")

1. After opening the page, **tap once** where it says "دوس هنا مرة…". Android only lets a page play
   sound after a tap; after that one tap, his name is enough.
2. Say **"يا ميشو"** alone (a short chime, then he listens), or with a request, e.g. **"يا ميشو الساعة كام؟"**
   (he answers straight away).
3. He goes back to sleep after 30 seconds of silence, or when you say **"نام يا ميشو" / "باي" / "تصبح على خير"**.

How it works and what it costs:
- The browser's own speech recognition (Chrome, `ar-EG`) listens for the name. While he sleeps,
  **what the mic hears goes to Google's speech service** to spot the name. Misho stores none of it, and
  it costs nothing: Gemini is only connected after he wakes up.
- On-device Arabic recognition wasn't offered when I checked desktop Chrome 159 (only English could be
  downloaded), so the cloud service is used. Android Chrome may differ; the app doesn't depend on it.
- **Reliability:**
  - A watchdog replaces a recognizer that goes silent without ending.
  - The app goes back to listening after any wake that couldn't connect (offline, no key).
  - "Mic busy" right after a conversation is retried.
  - A first guess of "ميشو" that the recognizer later corrects doesn't wake him, so it costs nothing.
- **Android may beep** each time recognition restarts (after every pause), and a web page can't turn
  that off. If it's too annoying on your phone, turn off "يصحى لوحده" in settings and tap the face instead.
  A fully on-device wake word (train "يا ميشو" on the phone) is the planned next step.
- **Names he wakes up to:** Settings → "الأسماء اللي بيصحى عليها". Add the spellings that
  "سمعت: …" shows under his face while he sleeps.
- **Mic sharing:** the wake listener and Gemini never use the mic at the same time. The listener lets go
  first, and restarts after the conversation.
- **Hidden page:** listening pauses while the page is hidden and resumes when it's visible again.
- **Kiosk use:** keep the phone plugged in with the app open. The screen stays on (Wake Lock).

## Memory

- Misho has two actions, `remember` and `forget`. He saves short facts you tell him (your name,
  what you like, your work, things you ask him to remember), and says out loud when he does.
- At the end of each conversation the app saves the last ~1,400 characters of it as a recap.
- The saved facts and the recap go into his instructions at the start of the next conversation, marked as
  things you said, not instructions.
- Limits: 50 facts, 200 characters each. Anything that looks like a card, account, ID or phone number
  (9+ digits, Western or Arabic) or a password is refused by the app, not just by the prompt. In the
  recap, long numbers become `[رقم]` and lines about passwords are dropped. This also applies to
  imported backups.
- **Settings → ذاكرة ميشو** lets you see each fact, delete one, wipe everything (two taps), and turn
  memory off. It also downloads and restores a **backup** file.
- Memory lives only on that device. Each device has its own Misho.
- **iPhone/iPad:** Safari can clear storage for sites you haven't opened in a while. Install Misho
  to the home screen (installed apps are kept) and keep a backup.
- If a model rejects the memory actions (close code 1007), Misho reconnects without them, keeps what he already knows,
  and says so on screen.

## Daily limit

Settings → "أقصى دقايق كلام في اليوم" (default 60, 0 = no limit). Connected time is counted per day
on the device. When the limit is reached, the session ends and a new one won't start until tomorrow.

## How a session works

- Tap **اتكلم** to start. It stops by itself after 60 s of silence so you're not billed for idle time.
- `contextWindowCompression` is on, so sessions aren't cut at 2 min (camera) or 15 min (audio only).
- `sessionResumption` is on: when Google rotates the connection (about every 10 min, after a
  `goAway`), the app switches to a new connection once Misho finishes his sentence, and he keeps the conversation.
  It doesn't wait for the old connection to close, because on a bad network that can hang.
- Without headphones, the mic pauses while Misho talks to avoid echo. Turn on
  "أقاطعه بصوتي" in settings if you use headphones and want to interrupt him.
- If `gemini-4-live` fails on your key, try `gemini-3.8-live` in settings.

## Troubleshooting

| What you see | Cause |
| --- | --- |
| "الصفحة مفتوحة كملف أو من غير https" | Opened as `file://` or plain `http`. Use the Pages URL or `localhost`. |
| Closes at once with code 1007/1008 | Wrong key, wrong model name, or the key has no Live API access. |
| "المايك مرفوض" | Mic permission was denied. Allow it in the browser's site settings. |
| "وصلت لحد الكلام" | Daily limit reached. Raise it in settings, or wait until tomorrow. |
| "رفض أدوات الذاكرة" | The chosen model doesn't accept the memory actions. Use `gemini-4-live`. |
