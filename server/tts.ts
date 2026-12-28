import WebSocket from 'ws';
import { getConfig, LOCALES, type Language, type RuntimeEnv } from './config.js';
import {
  buildEdgeSpeakResult,
  createEdgeSynthesisRequest,
  EDGE_TIMEOUT_MS,
  parseEdgeBinaryFrame,
  parseEdgeTextFrame,
  readEdgeMetadata,
  type EdgeWordBoundary,
  type SpeakResult,
} from './edge.js';
import { AppError } from './errors.js';

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toText(data: WebSocket.RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  return Buffer.from(data).toString('utf8');
}

function toBytes(data: WebSocket.RawData): Uint8Array {
  if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data));
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

export async function synthesizeSpeech(
  text: string,
  language: Language,
  env: RuntimeEnv = process.env,
): Promise<SpeakResult> {
  const tts = getConfig(env).tts;
  const locale = LOCALES[language];
  const voice = language === 'de' ? tts.voiceDe : tts.voiceNl;
  const request = await createEdgeSynthesisRequest(text, voice, locale);

  return new Promise<SpeakResult>((resolve, reject) => {
    let settled = false;
    let socket: WebSocket | undefined;
    const audioChunks: Uint8Array[] = [];
    const boundaries: EdgeWordBoundary[] = [];

    const timer = setTimeout(() => {
      fail(new AppError(504, 'timeout'));
    }, EDGE_TIMEOUT_MS);

    function cleanup(): void {
      clearTimeout(timer);
      if (socket) {
        try {
          socket.close();
        } catch {
          // The socket is already closed or was never opened.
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

    function handleText(data: WebSocket.RawData): void {
      const frame = parseEdgeTextFrame(toText(data));
      if (frame.path === 'audio.metadata') {
        readEdgeMetadata(frame.body, boundaries);
      } else if (frame.path === 'turn.end') {
        finishTurn();
      } else if (frame.path === 'turn.start' || frame.path === 'response') {
        // Stream start information; nothing else to read here.
      }
    }

    function handleBinary(data: WebSocket.RawData): void {
      const frame = parseEdgeBinaryFrame(toBytes(data));
      if (frame.path === 'audio' && frame.payload.byteLength > 0) {
        audioChunks.push(frame.payload.slice());
      }
    }

    try {
      socket = new WebSocket(request.url, {
        headers: request.headers,
        handshakeTimeout: EDGE_TIMEOUT_MS,
        perMessageDeflate: false,
      });
    } catch (error) {
      console.error('[edge:tts] websocket setup failed:', describeError(error));
      fail(new AppError(502, 'tts_error'));
      return;
    }

    socket.on('unexpected-response', (_request, response) => {
      console.error(
        `[edge:tts] websocket upgrade failed with HTTP ${response.statusCode}`,
      );
      response.resume();
      fail(new AppError(502, 'tts_error'));
    });

    socket.on('open', () => {
      if (settled || !socket) return;
      try {
        socket.send(request.configMessage);
        socket.send(request.ssmlMessage);
      } catch (error) {
        console.error('[edge:tts] could not send request:', describeError(error));
        fail(new AppError(502, 'tts_error'));
      }
    });

    socket.on('message', (data, isBinary) => {
      if (settled) return;
      try {
        if (isBinary) {
          handleBinary(data);
        } else {
          handleText(data);
        }
      } catch (error) {
        console.error('[edge:tts] could not parse service message:', describeError(error));
        fail(new AppError(502, 'tts_error'));
      }
    });

    socket.on('error', (error) => {
      if (settled) return;
      console.error('[edge:tts] websocket error:', describeError(error));
      fail(new AppError(502, 'tts_error'));
    });

    socket.on('close', (code, reason) => {
      if (settled) return;
      console.error(
        `[edge:tts] websocket closed before turn.end (${code} ${reason.toString()})`,
      );
      fail(new AppError(502, 'tts_error'));
    });
  });
}
