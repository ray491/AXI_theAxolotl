import { getConfig, LOCALES, type Language, type RuntimeEnv } from '../server/config.js';
import {
  buildEdgeSpeakResult,
  createEdgeSynthesisRequest,
  EDGE_TIMEOUT_MS,
  parseEdgeBinaryFrame,
  parseEdgeTextFrame,
  readEdgeMetadata,
  type EdgeWordBoundary,
  type SpeakResult,
} from '../server/edge.js';
import { AppError } from '../server/errors.js';

interface SocketMessageEvent {
  data: unknown;
}

interface EdgeSocket {
  binaryType: string;
  accept(): void;
  send(message: string | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
  addEventListener(
    type: 'message',
    listener: (event: SocketMessageEvent) => void,
  ): void;
  addEventListener(type: 'error' | 'close', listener: (event: unknown) => void): void;
}

type UpgradeResponse = Response & { webSocket?: EdgeSocket | null };

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isTimeoutError(error: unknown): boolean {
  const name = error instanceof Error ? error.name : '';
  return name === 'TimeoutError' || name === 'AbortError';
}

function toBytes(data: unknown): Uint8Array | null {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return null;
}

export async function synthesizeSpeech(
  text: string,
  language: Language,
  env: RuntimeEnv,
): Promise<SpeakResult> {
  const tts = getConfig(env).tts;
  const locale = LOCALES[language];
  const voice = language === 'de' ? tts.voiceDe : tts.voiceNl;
  const request = await createEdgeSynthesisRequest(text, voice, locale);
  // Workers upgrade with an https URL plus the Upgrade header.
  const upgradeUrl = request.url.replace(/^wss:/, 'https:');

  return new Promise<SpeakResult>((resolve, reject) => {
    let settled = false;
    let socket: EdgeSocket | undefined;
    const audioChunks: Uint8Array[] = [];
    const boundaries: EdgeWordBoundary[] = [];

    const timer = setTimeout(() => {
      fail(new AppError(504, 'timeout'));
    }, EDGE_TIMEOUT_MS);

    function cleanup(): void {
      clearTimeout(timer);
      if (socket) {
        try {
          socket.close(1000);
        } catch {
          // The socket is already closed or was never accepted.
        }
      }
    }

    function fail(error: AppError): void {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    }

    function succeed(result: SpeakResult): void {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    }

    function finishTurn(): void {
      if (settled) return;
      const result = buildEdgeSpeakResult(audioChunks, boundaries);
      if (!result) {
        console.error('[edge:tts] turn ended without audio');
        fail(new AppError(502, 'tts_error'));
        return;
      }
      if (result.visemes.length === 0) {
        console.warn(
          '[edge:tts] No word timing returned; the browser will use volume-based mouth movement.',
        );
      }
      succeed(result);
    }

    function handleMessage(data: unknown): void {
      if (settled) return;

      try {
        if (typeof data === 'string') {
          const frame = parseEdgeTextFrame(data);
          if (frame.path === 'audio.metadata') {
            readEdgeMetadata(frame.body, boundaries);
          } else if (frame.path === 'turn.end') {
            finishTurn();
          } else if (frame.path === 'turn.start' || frame.path === 'response') {
            // Start-of-turn and stream information; nothing else to read here.
          }
          return;
        }

        const bytes = toBytes(data);
        if (!bytes) return;
        const frame = parseEdgeBinaryFrame(bytes);
        if (frame.path === 'audio' && frame.payload.byteLength > 0) {
          audioChunks.push(frame.payload.slice());
        }
      } catch (error) {
        console.error('[edge:tts] could not parse service message:', describeError(error));
        fail(new AppError(502, 'tts_error'));
      }
    }

    async function start(): Promise<void> {
      try {
        const response = (await fetch(upgradeUrl, {
          headers: {
            ...request.headers,
            Upgrade: 'websocket',
          },
        })) as unknown as UpgradeResponse;

        const nextSocket = response.webSocket ?? undefined;
        if (settled) {
          try {
            nextSocket?.close();
          } catch {
            // The handshake finished after the request already timed out.
          }
          return;
        }

        if (response.status !== 101 || !nextSocket) {
          console.error(
            `[edge:tts] websocket upgrade failed with HTTP ${response.status}`,
          );
          fail(new AppError(502, 'tts_error'));
          return;
        }

        socket = nextSocket;
        socket.binaryType = 'arraybuffer';
        socket.accept();
        socket.addEventListener('message', (event) => handleMessage(event.data));
        socket.addEventListener('error', () => {
          if (!settled) {
            console.error('[edge:tts] websocket error');
            fail(new AppError(502, 'tts_error'));
          }
        });
        socket.addEventListener('close', (event) => {
          if (settled) return;
          const detail = event as { code?: number; reason?: string };
          console.error(
            `[edge:tts] websocket closed before turn.end (${detail.code ?? '?'} ${detail.reason ?? ''})`,
          );
          fail(new AppError(502, 'tts_error'));
        });

        socket.send(request.configMessage);
        socket.send(request.ssmlMessage);
      } catch (error) {
        if (settled) return;
        if (isTimeoutError(error)) {
          console.error('[edge:tts] request timed out');
          fail(new AppError(504, 'timeout'));
          return;
        }
        console.error('[edge:tts] websocket setup failed:', describeError(error));
        fail(new AppError(502, 'tts_error'));
      }
    }

    void start();
  });
}
