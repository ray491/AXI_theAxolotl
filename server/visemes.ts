export type MouthShape = 'a' | 'i' | 'u' | 'e' | 'o';

export type MouthWeights = Record<MouthShape, number>;

export interface AzureVisemeEvent {
  timeMs: number;
  id: number;
}

export interface VisemeCue {
  timeMs: number;
  durationMs: number;
  visemeId: number;
  weights: MouthWeights;
}

const ZERO: MouthWeights = { a: 0, i: 0, u: 0, e: 0, o: 0 };

/**
 * Maps Azure's 22 viseme IDs to the five vowel mouth shapes on the axolotl.
 * The weights are approximate blends, tuned so that mouth shapes change on
 * vowels and close on bilabials and silence.
 * Reference: https://learn.microsoft.com/azure/ai-services/speech-service/how-to-speech-synthesis-viseme
 */
const VISEME_WEIGHTS: Array<Partial<MouthWeights>> = [
  {}, // 0: silence
  { a: 0.8, e: 0.15 }, // 1: æ, ə, ʌ
  { a: 1 }, // 2: ɑ
  { o: 0.85, a: 0.15 }, // 3: ɔ
  { e: 0.7, u: 0.2 }, // 4: ɛ, ʊ
  { e: 0.55, o: 0.25 }, // 5: ɝ
  { i: 0.85, e: 0.1 }, // 6: j, i, ɪ
  { u: 0.85, o: 0.15 }, // 7: w, u
  { o: 0.8, u: 0.2 }, // 8: o
  { a: 0.6, u: 0.4 }, // 9: aʊ
  { o: 0.6, i: 0.4 }, // 10: ɔɪ
  { a: 0.6, i: 0.4 }, // 11: aɪ
  { a: 0.3 }, // 12: h
  { o: 0.35, u: 0.2 }, // 13: ɹ
  { e: 0.3, a: 0.15 }, // 14: l
  { i: 0.45, e: 0.15 }, // 15: s, z
  { o: 0.45, u: 0.25 }, // 16: ʃ, tʃ, dʒ, ʒ
  { e: 0.3, a: 0.1 }, // 17: ð
  { u: 0.25, i: 0.15 }, // 18: f, v
  { e: 0.3, a: 0.15 }, // 19: d, t, n
  { a: 0.45, o: 0.15 }, // 20: k, g, ŋ
  {}, // 21: p, b, m (lips closed)
];

export function visemeIdToMouth(id: number): MouthWeights {
  const entry = VISEME_WEIGHTS[id] ?? {};
  return {
    a: entry.a ?? ZERO.a,
    i: entry.i ?? ZERO.i,
    u: entry.u ?? ZERO.u,
    e: entry.e ?? ZERO.e,
    o: entry.o ?? ZERO.o,
  };
}

export function buildVisemeTimeline(
  events: AzureVisemeEvent[],
  audioDurationMs: number,
): VisemeCue[] {
  const endOfAudio = Math.max(0, Math.round(audioDurationMs));
  const sorted = events
    .filter((event) => Number.isFinite(event.timeMs) && event.timeMs >= 0)
    .filter((event) => endOfAudio === 0 || Math.round(event.timeMs) <= endOfAudio + 40)
    .sort((a, b) => a.timeMs - b.timeMs);
  const cues: VisemeCue[] = [];

  for (let index = 0; index < sorted.length; index += 1) {
    const start = Math.round(sorted[index].timeMs);
    const nextStart =
      index + 1 < sorted.length ? Math.round(sorted[index + 1].timeMs) : endOfAudio;
    const span = nextStart - start;
    const durationMs = Math.max(30, Math.min(4000, span > 0 ? span : 30));

    cues.push({
      timeMs: start,
      durationMs,
      visemeId: sorted[index].id,
      weights: visemeIdToMouth(sorted[index].id),
    });
  }

  return cues;
}
