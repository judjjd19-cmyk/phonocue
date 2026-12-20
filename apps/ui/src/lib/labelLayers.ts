/** Stable annotation layers used by the review desk, audit and JSONL. */
export const LABEL_LAYERS = {
  lyrics: { title: '가사 원문', kind: 'interval' },
  pronunciation: { title: '실제 발음', kind: 'interval' },
  syllable: { title: '음절', kind: 'interval' },
  phoneme: { title: '음소', kind: 'interval' },
  note: { title: '음표', kind: 'interval' },
  performance: { title: '랩·가창 구간', kind: 'interval' },
  phonation: { title: '발성', kind: 'interval' },
  nonverbal: { title: '호흡·비언어', kind: 'interval' },
  noise: { title: '잡음', kind: 'interval' },
  quality: { title: '품질', kind: 'interval' },
  rhythm: { title: '박자·타이밍', kind: 'point' },
  accent: { title: '강세·발음 시작', kind: 'point' }
} as const;
export type LabelLayer = keyof typeof LABEL_LAYERS;
export const LEGACY_LAYER = { interval: 'vocal_intervals', point: 'vocal_accents' };
export const TIME_EPS = 1e-6;

export function isLabelLayer(value: unknown): value is LabelLayer {
  return typeof value === 'string' && Object.hasOwn(LABEL_LAYERS, value);
}

export function layersOverlap(a: { start: number; end: number }, b: { start: number; end: number }) {
  return a.start < b.end - TIME_EPS && b.start < a.end - TIME_EPS;
}

export function isBreath(event: string | undefined) {
  return event === 'breath_in' || event === 'exhale';
}

export function isSpeechPhone(text: string) {
  return !!text.trim() && !['AP', 'SP'].includes(text.trim().toUpperCase());
}
