export type Language = 'de' | 'nl';

export type Phase =
  | 'idle'
  | 'requesting_mic'
  | 'recording'
  | 'transcribing'
  | 'thinking'
  | 'speaking'
  | 'error';

export type Presence = 'idle' | 'listening' | 'thinking' | 'speaking';

export interface MouthWeights {
  a: number;
  i: number;
  u: number;
  e: number;
  o: number;
}

export const ZERO_MOUTH: Readonly<MouthWeights> = {
  a: 0,
  i: 0,
  u: 0,
  e: 0,
  o: 0,
};

export interface VisemeCue {
  timeMs: number;
  durationMs: number;
  visemeId: number;
  weights: MouthWeights;
}

export interface SpeechClip {
  audioBase64: string;
  mimeType: string;
  durationMs: number;
  visemes: VisemeCue[];
  engine: 'edge-word-timing' | 'amplitude-fallback' | string;
}

export interface HealthResponse {
  ok: boolean;
  access: { configured: boolean; missing: string[] };
  openai: { configured: boolean; missing: string[] };
  azure: { configured: boolean; missing: string[] };
  tts: { configured: boolean; provider: string; missing: string[] };
}

export interface ConversationMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}
