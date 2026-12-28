import {
  buildVisemeTimeline,
  type AzureVisemeEvent,
  type VisemeCue,
} from './visemes.js';

// Edge TTS uses the online read-aloud service built into Microsoft Edge.
// It needs no API key. Protocol details follow the open-source edge-tts
// clients (Edge 159): the synthesis host is api.msedgeservices.com, the
// read-aloud token goes in Ocp-Apim-Subscription-Key, and Sec-MS-GEC is the
// SHA-256 token for the current 5-minute window with a "1-" version.
export const EDGE_TIMEOUT_MS = 45_000;
export const EDGE_OUTPUT_FORMAT = 'audio-24khz-48kbitrate-mono-mp3';
// The MP3 stream is 48 kbit/s constant bitrate: 6,000 bytes per second.
export const EDGE_MP3_BYTES_PER_MS = 6;

const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const SYNTHESIS_URL =
  'https://api.msedgeservices.com/tts/cognitiveservices/websocket/v1';
const EDGE_CLIENT_VERSION = '159.0.0.0';
const EDGE_VERSION_MS_GEC = '1-159.0.4402.55';
const WIN_EPOCH_SECONDS = 11_644_473_600n;
const TOKEN_WINDOW_SECONDS = 300n;
const TICKS_PER_SECOND = 10_000_000n;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface EdgeWordBoundary {
  timeMs: number;
  durationMs: number;
  text: string;
}

export interface EdgeSynthesisRequest {
  url: string;
  headers: Record<string, string>;
  configMessage: string;
  ssmlMessage: string;
}

export interface SpeakResult {
  audioBase64: string;
  mimeType: 'audio/mpeg';
  durationMs: number;
  visemes: VisemeCue[];
  engine: 'edge-word-timing' | 'amplitude-fallback';
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return toHex(new Uint8Array(digest));
}

export async function generateSecMsGec(
  trustedClientToken: string = TRUSTED_CLIENT_TOKEN,
  nowMs: number = Date.now(),
): Promise<string> {
  let seconds =
    BigInt(Math.max(0, Math.floor(nowMs / 1000))) + WIN_EPOCH_SECONDS;
  seconds -= seconds % TOKEN_WINDOW_SECONDS;
  const ticks = seconds * TICKS_PER_SECOND;
  return sha256Hex(`${ticks}${trustedClientToken}`);
}

function timestamp(): string {
  return new Date().toISOString().replace(/[-:.]/g, '').slice(0, -1);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function cleanText(value: string): string {
  return value.replace(
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g,
    ' ',
  );
}

function buildSsml(text: string, locale: string, voice: string): string {
  return (
    "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis'" +
    ` xml:lang='${escapeXml(locale)}'>` +
    `<voice name='${escapeXml(voice)}'>` +
    "<prosody pitch='+0Hz' rate='+0%' volume='+0%'>" +
    escapeXml(cleanText(text)) +
    '</prosody></voice></speak>'
  );
}

function buildConfigMessage(): string {
  const body = JSON.stringify({
    context: {
      synthesis: {
        audio: {
          metadataoptions: {
            sentenceBoundaryEnabled: 'false',
            wordBoundaryEnabled: 'true',
          },
          outputFormat: EDGE_OUTPUT_FORMAT,
        },
      },
    },
  });

  return [
    `X-Timestamp:${timestamp()}`,
    'Content-Type:application/json; charset=utf-8',
    'Path:speech.config',
    '',
    body,
  ].join('\r\n');
}

function buildSsmlMessage(requestId: string, ssml: string): string {
  return [
    `X-RequestId:${requestId}`,
    'Content-Type:application/ssml+xml',
    `X-Timestamp:${timestamp()}Z`,
    'Path:ssml',
    '',
    ssml,
  ].join('\r\n');
}

function buildHeaders(): Record<string, string> {
  const major = EDGE_CLIENT_VERSION.split('.')[0];
  return {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
      `(KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36 ` +
      `Edg/${major}.0.0.0`,
    'Accept-Language': 'en-US,en;q=0.9',
    Pragma: 'no-cache',
    'Cache-Control': 'no-cache',
    Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
    Cookie: `MUID=${randomHex(16).toUpperCase()}`,
  };
}

export async function createEdgeSynthesisRequest(
  text: string,
  voice: string,
  locale: string,
  nowMs: number = Date.now(),
): Promise<EdgeSynthesisRequest> {
  const secMsGec = await generateSecMsGec(TRUSTED_CLIENT_TOKEN, nowMs);
  const url = new URL(SYNTHESIS_URL);
  url.searchParams.set('Ocp-Apim-Subscription-Key', TRUSTED_CLIENT_TOKEN);
  url.searchParams.set('Sec-MS-GEC', secMsGec);
  url.searchParams.set('Sec-MS-GEC-Version', EDGE_VERSION_MS_GEC);
  url.searchParams.set('ConnectionId', randomHex(16));

  const requestId = randomHex(16);
  const ssml = buildSsml(text, locale, voice);
  return {
    url: url.toString(),
    headers: buildHeaders(),
    configMessage: buildConfigMessage(),
    ssmlMessage: buildSsmlMessage(requestId, ssml),
  };
}

function parseHeaders(text: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of text.split('\r\n')) {
    const separator = line.indexOf(':');
    if (separator <= 0) continue;
    const name = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    headers[name] = value;
  }
  return headers;
}

export function parseEdgeTextFrame(raw: string): {
  path: string;
  body: string;
} {
  const separator = raw.indexOf('\r\n\r\n');
  const head = separator >= 0 ? raw.slice(0, separator) : raw;
  const body = separator >= 0 ? raw.slice(separator + 4) : '';
  const headers = parseHeaders(head);
  return { path: (headers.path ?? '').toLowerCase(), body };
}

export function parseEdgeBinaryFrame(raw: Uint8Array): {
  path: string;
  contentType: string;
  payload: Uint8Array;
} {
  if (raw.byteLength < 2) {
    return { path: '', contentType: '', payload: new Uint8Array(0) };
  }

  const headerLength = (raw[0] << 8) | raw[1];
  const audioStart = 2 + headerLength;
  if (raw.byteLength < audioStart) {
    return { path: '', contentType: '', payload: new Uint8Array(0) };
  }

  const headers = parseHeaders(decoder.decode(raw.subarray(2, audioStart)));
  return {
    path: (headers.path ?? '').toLowerCase(),
    contentType: (headers['content-type'] ?? '').toLowerCase(),
    payload: raw.subarray(audioStart),
  };
}

interface EdgeMetadataItem {
  Type?: unknown;
  Data?: {
    Offset?: unknown;
    Duration?: unknown;
    text?: { Text?: unknown };
  };
}

export function readEdgeMetadata(
  body: string,
  boundaries: EdgeWordBoundary[],
): void {
  let payload: { Metadata?: unknown };
  try {
    payload = JSON.parse(body) as { Metadata?: unknown };
  } catch {
    return;
  }

  if (!Array.isArray(payload.Metadata)) return;

  for (const item of payload.Metadata as EdgeMetadataItem[]) {
    if (!item || typeof item !== 'object' || !item.Data) continue;
    if (item.Type !== 'WordBoundary') continue;

    const offset = Number(item.Data.Offset);
    const duration = Number(item.Data.Duration);
    if (!Number.isFinite(offset) || !Number.isFinite(duration)) continue;

    const text =
      typeof item.Data.text?.Text === 'string' ? item.Data.text.Text : '';
    boundaries.push({
      timeMs: offset / 10_000,
      durationMs: Math.max(0, duration / 10_000),
      text,
    });
  }
}

const VOWEL_VISEME_IDS: Record<string, number> = {
  a: 2,
  á: 2,
  à: 2,
  â: 2,
  ã: 2,
  å: 2,
  e: 4,
  é: 4,
  è: 4,
  ê: 4,
  ë: 4,
  ä: 4,
  i: 6,
  í: 6,
  ì: 6,
  î: 6,
  ï: 6,
  y: 6,
  o: 8,
  ó: 8,
  ò: 8,
  ô: 8,
  õ: 8,
  ö: 8,
  u: 7,
  ú: 7,
  ù: 7,
  û: 7,
  ü: 7,
};

function letterWeight(character: string): number {
  if (character in VOWEL_VISEME_IDS) return 1.5;
  if (/[\p{L}\p{N}]/u.test(character)) return 0.4;
  return 0;
}

/**
 * Turns Edge word timings into approximate mouth shapes. Each vowel inside a
 * word gets a share of the measured word duration. The viseme IDs reuse the
 * same five mouth targets as the old Azure mapping, so the browser needs no
 * special case. The browser falls back to audio volume when no timing exists.
 */
export function buildEdgeVisemes(
  boundaries: EdgeWordBoundary[],
  audioDurationMs: number,
): VisemeCue[] {
  const events: AzureVisemeEvent[] = [];

  for (const boundary of boundaries) {
    const characters = Array.from(boundary.text.toLowerCase());
    const weights = characters.map(letterWeight);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    if (total <= 0) continue;

    const start = boundary.timeMs;
    const duration = Math.max(60, boundary.durationMs);
    let cursor = 0;

    for (let index = 0; index < characters.length; index += 1) {
      const weight = weights[index];
      const slotStart = start + (cursor / total) * duration;
      cursor += weight;
      const slotEnd = start + (cursor / total) * duration;
      const visemeId = VOWEL_VISEME_IDS[characters[index]];
      if (visemeId === undefined || slotEnd - slotStart < 1) continue;
      events.push({ timeMs: slotStart, id: visemeId });
    }

    // Close the mouth at the end of the word, before the next word starts.
    events.push({ timeMs: start + duration, id: 0 });
  }

  return buildVisemeTimeline(events, audioDurationMs);
}

function concatChunks(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.byteLength;

  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return joined;
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let start = 0; start < bytes.byteLength; start += 0x2000) {
    const end = Math.min(start + 0x2000, bytes.byteLength);
    let chunk = '';
    for (let index = start; index < end; index += 1024) {
      chunk += String.fromCharCode(
        ...bytes.subarray(index, Math.min(index + 1024, end)),
      );
    }
    binary += chunk;
  }
  return btoa(binary);
}

export function buildEdgeSpeakResult(
  audioChunks: Uint8Array[],
  boundaries: EdgeWordBoundary[],
): SpeakResult | null {
  if (audioChunks.length === 0) return null;

  const audio = concatChunks(audioChunks);
  if (audio.byteLength < 100) return null;

  const durationMs = Math.max(
    1,
    Math.round(audio.byteLength / EDGE_MP3_BYTES_PER_MS),
  );
  const visemes = buildEdgeVisemes(boundaries, durationMs);
  return {
    audioBase64: encodeBase64(audio),
    mimeType: 'audio/mpeg',
    durationMs,
    visemes,
    engine: visemes.length > 0 ? 'edge-word-timing' : 'amplitude-fallback',
  };
}
