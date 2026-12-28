# Axi

Axi is a talking 3D axolotl for the web. Hold the microphone button, speak in German or Dutch, and Axi answers with a voice and moving mouth.

Axi lives in a small 3D cottage. The page keeps the focus on Axi, with one large talk button at the bottom. Language, conversation history, connection status, and setup notes sit in the settings panel behind the gear button.

The app uses:

- **Three.js** to render the free CC0 Mint.gg axolotl in a 3D cottage room.
- **A normal OpenAI-compatible chat endpoint** for Axi's replies.
- **Azure AI Speech** for speech-to-text in German and Dutch.
- **Edge TTS** for free text-to-speech in German and Dutch. It needs no API key.
- **Edge word timing** to move Axi's five vowel mouth shapes. If no timing arrives, the browser moves the mouth from the audio volume.
- A small **server** that keeps every API key off the browser. Local use runs it on Node/Express; publishing on **Freebuff Sites** runs the same routes in a Cloudflare Worker.

## Requirements

- Node.js 20.19 or newer (tested on Node 24).
- An Azure AI Speech resource with a key and region, for speech-to-text only.
- An OpenAI-compatible Chat Completions endpoint with an API key and model name.
- A microphone.
- A current Chrome, Edge, Firefox, or Safari. Microphone access needs `https://` or `http://localhost`.

Edge TTS needs no account, key, or payment. You do not need Azure for text-to-speech.

## Setup

1. Install the dependencies:

   ```bash
   npm install
   ```

2. Create your local environment file:

   ```bash
   cp .env.example .env
   ```

3. Fill in the values in `.env`. The keys are read only by the server. Set `AXI_ACCESS_CODE` to a long random value; for example, run `openssl rand -base64 24` in a terminal and paste the output.

4. Start the development server:

   ```bash
   npm run dev
   ```

5. Open `http://localhost:3000`.

If required variables are missing, Axi still loads. The settings button shows a small yellow dot. Open Settings to see the "Fast fertig" / "Bijna klaar" note and the missing variable names.

When `AXI_ACCESS_CODE` is set, Settings opens on the first visit and asks for the code. The browser keeps the code in `localStorage` and sends it in the `X-Axi-Access-Code` header. Use "Code entfernen" / "Code verwijderen" in Settings to remove it from a device.

### Azure AI Speech (speech-to-text only)

1. In the Azure portal, create an **AI Speech** resource (or use an existing one).
2. Open **Keys and Endpoint**.
3. Copy **KEY 1** into `AZURE_SPEECH_KEY`.
4. Copy the **Location/Region** (for example `westeurope`) into `AZURE_SPEECH_REGION`.

The app uses Azure for speech recognition in `de-DE` and `nl-NL`. It does not use Azure for text-to-speech.

Reference: [Azure speech language support](https://learn.microsoft.com/azure/ai-services/speech-service/language-support)

### Free text-to-speech (Edge TTS)

Text-to-speech uses the free online read-aloud voice service built into Microsoft Edge. It needs no secret and no Azure Speech key. The server calls the Edge TTS WebSocket directly and returns MP3 audio with word timing.

The defaults are:

- German: `de-DE-TanjaNeural`
- Dutch: `nl-NL-FennaNeural`

Change `EDGE_VOICE_DE` or `EDGE_VOICE_NL` to use another voice. The Edge voice list includes voices such as `de-DE-ChristophNeural`, `nl-NL-MaartenNeural`, and `nl-NL-ColetteNeural`. Voice names and the service itself can change without notice.

Edge TTS is not an official Azure Speech API and has no uptime promise. If Microsoft changes or blocks the service, `/api/speak` returns `tts_error` and Axi shows a short error message. For an app that needs an uptime promise, use an official paid speech service.

### OpenAI endpoint

The server sends a standard Chat Completions request:

```http
POST {OPENAI_BASE_URL}/chat/completions
Authorization: Bearer {OPENAI_API_KEY}
Content-Type: application/json

{
  "model": "{OPENAI_MODEL}",
  "messages": [
    { "role": "system", "content": "..." },
    { "role": "user", "content": "..." }
  ]
}
```

- Set `OPENAI_BASE_URL` to the base URL, for example `https://api.openai.com/v1`.
- If `OPENAI_BASE_URL` already ends with `/chat/completions`, the server uses it as given.
- Set `OPENAI_MODEL` to a model that your endpoint supports.
- The server reads the reply from `choices[0].message.content` (string or text parts).

## Access check and rate limits

Every route that can spend Azure or OpenAI credits needs the shared access code. The browser sends it in the `X-Axi-Access-Code` header on protected API calls. `/api/health` stays public and reports setup status without secrets.

- If `AXI_ACCESS_CODE` is empty, all protected routes return `503 not_configured`. The app cannot spend credits until you set a code and restart the server.
- A missing or wrong code returns `401 access_required`.
- `/api/access`, `/api/transcribe`, `/api/chat`, and `/api/speak` share one in-memory limit per IP. The default is 60 requests per 10 minutes. One voice turn uses 3 to 8 requests: one transcribe, one chat, and one speak request per reply sentence. Access checks also count.
- Over the limit returns `429 rate_limited` with `Retry-After`, `RateLimit-Limit`, `RateLimit-Remaining`, and `RateLimit-Reset` headers.
- Set `TRUST_PROXY=1` when one reverse proxy (nginx, Caddy, a platform router) sits in front of Node. Without it, every visitor behind the proxy shares one limit bucket. Leave it unset when Node is exposed directly.
- Rate-limit counts live in memory. They reset on restart and do not sync across several server processes.
- Change `AXI_ACCESS_CODE` and restart the server to revoke old codes.

## Environment variables

Copy `.env.example` to `.env`.

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `AXI_ACCESS_CODE` | Yes | — | Shared code for protected API routes. If empty, those routes return `503 not_configured`. Use a long random value. |
| `AXI_RATE_LIMIT_MAX` | No | `60` | Maximum protected API requests per IP in each time window. |
| `AXI_RATE_LIMIT_WINDOW_SECONDS` | No | `600` | Length of the rate-limit window in seconds. |
| `TRUST_PROXY` | No | unset | Set to `1` when one reverse proxy is in front, so the limiter sees real visitor IPs. |
| `OPENAI_API_KEY` | Yes | — | API key for your OpenAI-compatible endpoint. Used only on the server. |
| `OPENAI_BASE_URL` | No | `https://api.openai.com/v1` | Base URL of the chat endpoint. `OPENAI_API_BASE_URL` is accepted as an alias. |
| `OPENAI_MODEL` | No | `gpt-4o-mini` | Model name sent to your endpoint. Set this to the model you want to use. |
| `AZURE_SPEECH_KEY` | Yes | — | Azure AI Speech resource key. Used only on the server for speech-to-text. |
| `AZURE_SPEECH_REGION` | Yes | — | Azure Speech region, for example `westeurope`. Used only for speech-to-text. |
| `EDGE_VOICE_DE` | No | `de-DE-TanjaNeural` | German Edge TTS voice. No key is needed. |
| `EDGE_VOICE_NL` | No | `nl-NL-FennaNeural` | Dutch Edge TTS voice. No key is needed. |
| `PORT` | No | `3000` | Port for the Express server. |

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts Express and Vite on port `3000` with hot reload. |
| `npm run typecheck` | Runs the TypeScript check without building. |
| `npm run build` | Runs both TypeScript checks, builds the browser app into `dist/`, compiles the Node server into `dist-server/`, and bundles the Worker into `worker-dist/index.js`. |
| `npm run build:worker` | Bundles only the Freebuff Sites Worker into `worker-dist/index.js`. |
| `npm run worker:dev` | Runs the Worker locally with Wrangler on port `8787`. |
| `npm start` | Runs the compiled Node server from `dist-server/` with plain Node. It serves `dist/` and needs only production dependencies. Run `npm run build` first. |

For a production-style local run:

```bash
npm run build
npm start
```

Then open `http://localhost:3000`.

### Production install

`npm start` does not use `tsx` or `vite`. Build with dev dependencies, then remove them before you start:

```bash
npm ci
npm run build
npm ci --omit=dev
npm start
```

If your host builds in CI, copy `dist/`, `dist-server/`, `package.json`, `package-lock.json`, and the `node_modules` folder from `npm ci --omit=dev` to the server. Then run `npm start`.

## Publish on Freebuff Sites

Freebuff Sites hosts a Worker plus static files, not a long-running Node server. This repo includes a Worker version of the API in `worker/` so the app can run there without changing the browser code.

1. Run `npm run build`. It creates three outputs:
   - `dist/` — the browser app.
   - `worker-dist/index.js` — the Worker bundle (API routes and static-file handler).
   - `dist-server/` — the Node server for non-Sites hosting.
2. Deploy the site with the Freebuff Sites tools or the **Publish** button. `deploy.json` tells Sites to upload `worker-dist/index.js` and `dist/`.
3. Open the site in Freebuff and go to **Sites → your site → Production → Secrets**.
4. Add the server secrets listed below. Use the exact names; names are uppercase letters, digits, and `_`. Text-to-speech needs no secret.
5. Deploy **Production** again, so the Worker runs with the new secrets. Then open the Production URL and reload it. Open Settings. If keys are still missing, check that each secret was added to **Production** (Preview and Production keep separate secrets).

On a phone, the Sites panel is the easiest place to enter keys. The value is typed in the panel and stays hidden. Do not send keys in chat or put them in the repository.

### Secrets for Freebuff Sites

| Secret name | Required | Value |
| --- | --- | --- |
| `AXI_ACCESS_CODE` | Yes | A long random code you share with friends. They type it in Settings on first visit. Use a password generator or at least 24 random characters. |
| `OPENAI_API_KEY` | Yes | Your OpenAI-compatible API key. |
| `AZURE_SPEECH_KEY` | Yes | Key 1 from your Azure AI Speech resource. Used only for speech-to-text. |
| `AZURE_SPEECH_REGION` | Yes | Azure region, for example `westeurope`. Used only for speech-to-text. |
| `OPENAI_BASE_URL` | No | Default: `https://api.openai.com/v1`. Set this if you use another OpenAI-compatible endpoint. |
| `OPENAI_MODEL` | No | Default: `gpt-4o-mini`. |
| `EDGE_VOICE_DE` | No | Default: `de-DE-TanjaNeural`. |
| `EDGE_VOICE_NL` | No | Default: `nl-NL-FennaNeural`. |
| `AXI_RATE_LIMIT_MAX` | No | Default: `60` protected requests per IP in each window. |
| `AXI_RATE_LIMIT_WINDOW_SECONDS` | No | Default: `600` seconds. |

`TRUST_PROXY` and `PORT` apply only to the Node server. The Worker gets the real visitor IP from Cloudflare's `CF-Connecting-IP` header.

### How the Worker differs from the Node server

- The Worker calls Azure short-audio REST for speech-to-text. The Node server uses the Azure Speech SDK. Both use the same Edge TTS WebSocket protocol for text-to-speech, through different WebSocket clients.
- Both return the same JSON shape to the browser: MP3 audio, its duration, and an optional mouth-shape timeline built from Edge word timing.
- The Worker keeps rate-limit counts in memory inside each Worker instance. Counts reset when an instance is recycled and are not shared between instances, so the limit is a basic brake, not an exact global quota. The access code still stops anyone without the code before credits are spent.
- The Worker never exposes OpenAI or Azure keys to the browser. Secrets live in Sites → Secrets and are read from the Worker environment. Edge TTS uses no secret.

To test the Worker locally, run `npx wrangler dev` and open `http://localhost:8787`. Pass local values with `--var NAME:value`, for example `npx wrangler dev --var AXI_ACCESS_CODE:test-code --var OPENAI_API_KEY:test-key --var AZURE_SPEECH_KEY:test-key --var AZURE_SPEECH_REGION:westeurope`. Speech-to-text and chat need their keys. `/api/speak` works with only `AXI_ACCESS_CODE` set.

## How a turn works

1. The browser records push-to-talk audio with an audio worklet. It converts the clip to 16 kHz, 16-bit mono WAV.
2. `POST /api/transcribe` sends the WAV clip to Azure Speech-to-Text for `de-DE` or `nl-NL`.
3. `POST /api/chat` sends the transcript and recent history to your OpenAI-compatible endpoint.
4. The reply is split into short sentences. Each sentence is sent to `POST /api/speak`.
5. Free Edge TTS returns MP3 audio and word timing. The server turns each word's vowel sounds into the axolotl's five mouth shapes (`a`, `i`, `u`, `e`, `o`) with start times and durations.
6. The browser plays the MP3 audio with Web Audio and moves the matching face shapes on the 3D model. If Edge returns no word timing, the browser falls back to moving the mouth from the audio volume.

Pressing the microphone button while Axi speaks interrupts the answer and starts a new recording. The transcript log stays in browser memory only. Open Settings to read it or clear it.

## API routes

| Route | Method | Purpose |
| --- | --- | --- |
| `/api/health` | `GET` | Public. Reports which server-side services and the access code are configured. |
| `/api/access` | `GET` | Protected. Checks the access code and returns `{ ok: true }`. |
| `/api/transcribe` | `POST` | Protected. Accepts `audio/wav` and header `X-Axi-Language: de` or `nl`. |
| `/api/chat` | `POST` | Protected. Accepts `{ language, messages }` and returns `{ reply }`. |
| `/api/speak` | `POST` | Protected. Accepts `{ language, text }` and returns MP3 audio plus mouth timing. |

Protected routes need the header `X-Axi-Access-Code: <AXI_ACCESS_CODE>` and count toward the rate limit. The browser never receives OpenAI or Azure credentials.

## Project files

```text
server/
  index.ts       Express routes, validation, security middleware, dev/prod serving
  security.ts    Access-code check and per-IP rate limiter (Node)
  azure.ts       Azure speech-to-text (Node SDK)
  tts.ts         Free Edge TTS client (Node WebSocket)
  edge.ts        Edge TTS protocol, token, word timing, and mouth mapping (shared)
  openai.ts      OpenAI-compatible chat request (shared by Node and Worker)
  visemes.ts     Viseme ID to axolotl mouth-shape mapping (shared)
  config.ts      Environment variable reading, access and rate-limit settings (shared)
worker/
  index.ts       Cloudflare Worker routes, validation, static assets, error responses
  security.ts    Access-code check and per-IP rate limiter (Worker)
  azure.ts       Azure REST speech-to-text (Worker)
  edge.ts        Free Edge TTS client (Worker WebSocket)
deploy.json      Freebuff Sites manifest: Worker bundle plus `dist/` assets
wrangler.jsonc   Local Worker test configuration
dist-server/     Compiled Node server output from `npm run build` (generated)
worker-dist/     Bundled Worker output from `npm run build` (generated)
src/
  App.tsx        Push-to-talk state, settings panel, conversation, API calls
  components/    Three.js cottage scene, Axi avatar, and icons
  lib/           WAV recorder, audio player, API client, sentence splitter
  copy.ts        German and Dutch interface text
  styles.css     Layout and visual design
public/
  models/        CC0 axolotl GLB, preview PNG
  worklets/      Microphone recorder audio worklet
```

## Notes before a public launch

- The access check is one shared code, not user accounts. Anyone with the code can use your credits until the rate limit stops them. Share the code only with people you trust, use HTTPS, and change the code if it leaks.
- Rate-limit counts live in memory. On Node they reset on restart and are not shared across several server processes. On Freebuff Sites they are kept per Worker instance and are not shared between instances. Use a shared store such as Redis or D1 for an exact limit across several instances. The shared access code remains the main gate that protects your credits.
- The browser stores the access code in `localStorage`. Tell users to remove it on shared computers.
- The server does not store conversations. Audio clips go to Azure for recognition, transcripts plus replies go to your OpenAI endpoint, and reply sentences go to Edge TTS for speech.
- Edge TTS voices are free online voices. If you change `EDGE_VOICE_DE` or `EDGE_VOICE_NL`, check that the voice exists for that language.
- The app is push-to-talk only. It does not listen continuously.
- The cottage room is built in Three.js from simple shapes and runtime-drawn textures. It needs no extra image files.
- The main screen shows only Axi, the status chip, captions, and the talk button. Everything else is in Settings.
- Axi's answer length is limited to three short sentences in the system prompt. The browser speaks up to six sentence chunks.

## Credits

- Axolotl model: **Ajo Majo** by Polygonal Mind, from the 100Avatars collection, **CC0 1.0**, downloaded from [Mint.gg free VRM models](https://mint.gg/free-vrm-3d-models).
- Fonts: Fraunces and Instrument Sans via Fontsource (SIL Open Font License).
