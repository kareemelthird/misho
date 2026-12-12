# ميشو (Misho)

A desk voice assistant that speaks Egyptian Arabic. It runs in the browser on a
phone or tablet and talks to the **Gemini Live API** (`gemini-4-live`) over a
WebSocket, with mic, optional camera, live captions, a sound visualizer, and
long-term **memory** that stays on the device.

It is a static site: no server and no build step. GitHub Actions tests every push and deploys `main` to GitHub Pages.

## Files

| Path | What it is |
| --- | --- |
| `index.html` | Page markup and the Content-Security-Policy |
| `css/app.css` | Styles (light/dark follow the system) |
| `js/app.js` | App logic: settings, audio, camera, Live session, memory tools, daily limit |
| `js/memory.js` | Memory store: facts, last-conversation recap, backup/restore, safety rules |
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

The tests never call the real Gemini API. A fake Live server checks:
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
