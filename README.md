# Jarvis

An Iron Man style voice assistant for your phone. This is the first version of the core voice loop:

**you tap → it listens → speech becomes text → Claude answers as Jarvis → the answer is spoken back in a British "Jarvis" voice.**

Android is the first target (a dedicated Android phone), but the app is built with Expo, so it also runs on iPhone.

## How it fits together

```
 Phone app (app/)                      Server on your computer (server/)
 ─────────────────                     ─────────────────────────────────
 tap reactor, record voice  ── audio ─▶  ElevenLabs Scribe: speech → text
                                         Claude Opus 5.5: writes Jarvis's reply
 plays Jarvis's voice      ◀── mp3 ───   ElevenLabs TTS: reply → British voice
```

API keys live only on the server, never in the phone app.

## What you need

- A computer with [Node.js](https://nodejs.org) 22 or newer.
- An **Anthropic** account for Claude: run `ant auth login` (Claude Console sign-in), or create an API key at https://console.anthropic.com and put it in `server/.env`.
- An **ElevenLabs** API key (https://elevenlabs.io) for listening and for the Jarvis voice.
- The **Expo Go** app on your phone (Play Store / App Store).
- Phone and computer on the same Wi-Fi.

## Run it

1. Start the server:
   ```bash
   cd server
   npm install
   cp .env.example .env      # then fill in your keys
   npm run dev
   ```
2. Find your computer's local IP address (for example `192.168.1.20`).
3. Start the app:
   ```bash
   cd app
   npm install
   cp .env.example .env      # set EXPO_PUBLIC_JARVIS_SERVER_URL=http://<your-ip>:8787
   npx expo start
   ```
4. Scan the QR code with Expo Go. Tap the glowing reactor, speak, tap again, and Jarvis answers.

## Choices made in this first version (easy to change)

- **Brain:** Claude Opus 5.5 at low effort, for fast spoken answers. Change `effort` in `server/src/index.ts` for deeper thinking.
- **Voice:** ElevenLabs "George" (a warm British male voice) as a stand-in for Jarvis. Pick any voice in your ElevenLabs library and set `ELEVENLABS_VOICE_ID`.
- **Fallback voice:** if the ElevenLabs voice fails, the phone uses its own British English voice.
- **Tap to talk:** tap once to start, tap again to send. No wake word yet.
- **Memory:** remembers the last 20 turns while the app is open.

## Next steps

- "Hey Jarvis" wake word that is always listening (needs a development build, not Expo Go).
- Make Jarvis the phone's default assistant (Android).
- Actions: calendar, messages, alarms, smart home, web search.
- Streaming replies so Jarvis starts talking sooner.
- Host the server online so it works away from home Wi-Fi.
