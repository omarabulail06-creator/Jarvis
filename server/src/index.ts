// Jarvis voice server.
// The phone records audio and posts it here. This server:
//   1. turns speech into text (ElevenLabs Scribe),
//   2. asks Claude for Jarvis's answer,
//   3. turns the answer into speech (ElevenLabs TTS) and serves it as an mp3.
// API keys stay on this server, never in the phone app.

import { randomUUID } from "node:crypto";
import express from "express";
import multer from "multer";
import Anthropic from "@anthropic-ai/sdk";

const PORT = Number(process.env.PORT ?? 8787);
const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY ?? "";
// GUESS: "George", a premade warm British male voice. Swap for any voice id
// from your ElevenLabs voice library to get closer to the film's Jarvis.
const VOICE_ID = process.env.ELEVENLABS_VOICE_ID ?? "JBFqnCBsd6RMkjVDRZzb";
const TTS_MODEL = process.env.ELEVENLABS_TTS_MODEL ?? "eleven_flash_v2_5";
const STT_MODEL = process.env.ELEVENLABS_STT_MODEL ?? "scribe_v2";
const USER_NAME = process.env.JARVIS_USER_NAME ?? "sir";

if (!ELEVENLABS_API_KEY) {
  console.warn("ELEVENLABS_API_KEY is not set: speech-to-text and the Jarvis voice will not work.");
}

// Reads ANTHROPIC_API_KEY (or an `ant auth login` profile) from the environment.
const claude = new Anthropic();

const SYSTEM_PROMPT = `You are J.A.R.V.I.S., a personal AI assistant speaking through a phone.
Personality: calm, precise, quietly witty, unfailingly polite, with dry British humour.
Address the user as "${USER_NAME}".
Your replies are read aloud, so:
- Keep most answers to one to three short sentences unless asked for detail.
- Use plain spoken English: no markdown, lists, emoji, code blocks or URLs.
- Spell out numbers and symbols the way a person would say them when that reads better aloud.
If you cannot do something yet (for example control the phone, send messages or check the calendar), say so briefly and suggest what you can do instead.`;

type Turn = { role: "user" | "assistant"; content: string };

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

// Finished replies are kept in memory for a few minutes so the phone can stream them.
const audioCache = new Map<string, Buffer>();
function rememberAudio(buf: Buffer): string {
  const id = randomUUID();
  audioCache.set(id, buf);
  setTimeout(() => audioCache.delete(id), 5 * 60 * 1000);
  return id;
}

async function transcribe(audio: Buffer, filename: string, mimetype: string): Promise<string> {
  const form = new FormData();
  form.append("model_id", STT_MODEL);
  form.append("file", new Blob([new Uint8Array(audio)], { type: mimetype }), filename);
  const res = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
    method: "POST",
    headers: { "xi-api-key": ELEVENLABS_API_KEY },
    body: form,
  });
  if (!res.ok) throw new Error(`Speech-to-text failed (${res.status}): ${await res.text()}`);
  const data = (await res.json()) as { text?: string };
  return (data.text ?? "").trim();
}

async function think(history: Turn[], userText: string): Promise<string> {
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    ...history.slice(-20).map((t) => ({ role: t.role, content: t.content })),
    { role: "user", content: userText },
  ];
  const response = await claude.beta.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 2000,
    // Low effort keeps spoken replies quick. Raise to "medium" or "high" for harder questions.
    output_config: { effort: "low" },
    // If Opus declines on a safety false positive, the API retries on a suitable fallback model.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: SYSTEM_PROMPT,
    messages,
  });
  if (response.stop_reason === "refusal") {
    return `I'm afraid I can't help with that one, ${USER_NAME}.`;
  }
  const text = response.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join(" ")
    .trim();
  return text || `My apologies, ${USER_NAME}, I seem to have lost my train of thought.`;
}

async function speak(text: string): Promise<Buffer> {
  const res = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${VOICE_ID}?output_format=mp3_44100_128`,
    {
      method: "POST",
      headers: { "xi-api-key": ELEVENLABS_API_KEY, "content-type": "application/json" },
      body: JSON.stringify({ text, model_id: TTS_MODEL }),
    },
  );
  if (!res.ok) throw new Error(`Text-to-speech failed (${res.status}): ${await res.text()}`);
  return Buffer.from(await res.arrayBuffer());
}

app.get("/health", (_req, res) => {
  res.json({ ok: true, voice: Boolean(ELEVENLABS_API_KEY) });
});

// POST /talk  multipart form: audio=<recording>, history=<JSON array of {role, content}>
// Returns { transcript, reply, audioUrl } (audioUrl is null if the voice step failed).
app.post("/talk", upload.single("audio"), async (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: "No audio uploaded." });
      return;
    }
    let history: Turn[] = [];
    try {
      history = JSON.parse(req.body?.history ?? "[]");
    } catch {
      history = [];
    }

    const transcript = await transcribe(req.file.buffer, req.file.originalname || "speech.m4a", req.file.mimetype);
    if (!transcript) {
      res.json({ transcript: "", reply: "", audioUrl: null });
      return;
    }

    const reply = await think(history, transcript);

    let audioUrl: string | null = null;
    try {
      const id = rememberAudio(await speak(reply));
      audioUrl = `${req.protocol}://${req.get("host")}/audio/${id}.mp3`;
    } catch (err) {
      // The phone falls back to its built-in voice if this fails.
      console.error(err);
    }

    res.json({ transcript, reply, audioUrl });
  } catch (err) {
    console.error(err);
    if (err instanceof Anthropic.AuthenticationError) {
      res.status(500).json({ error: "The Anthropic API key is missing or invalid on the server." });
    } else if (err instanceof Anthropic.RateLimitError) {
      res.status(503).json({ error: "Claude is rate limited. Try again in a moment." });
    } else if (err instanceof Anthropic.APIError) {
      res.status(502).json({ error: `Claude API error ${err.status}.` });
    } else {
      res.status(500).json({ error: err instanceof Error ? err.message : "Unknown error" });
    }
  }
});

app.get("/audio/:file", (req, res) => {
  const id = req.params.file.replace(/\.mp3$/, "");
  const buf = audioCache.get(id);
  if (!buf) {
    res.status(404).end();
    return;
  }
  res.set("content-type", "audio/mpeg").send(buf);
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Jarvis server listening on http://0.0.0.0:${PORT}`);
});
