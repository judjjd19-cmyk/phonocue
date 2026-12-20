import { isBreath, isSpeechPhone, layersOverlap, LEGACY_LAYER, TIME_EPS } from './labelLayers';
import type { AnnotationClientLike, IntervalData, PointData, TierInfo } from './types';
import {
  ACCENT_KINDS,
  NON_VERBAL_EVENTS,
  decodeIntervalLabel,
  decodePointLabel,
  encodeIntervalLabel,
  encodePointLabel,
  type QcFlag,
  type VocalIntervalAttrs,
  type VocalPointAttrs
} from './vocalSchema';

export interface LabeledIntervalRecord {
  layer?: string;
  start_sec: number;
  end_sec: number;
  text: string;
  attrs: Partial<VocalIntervalAttrs>;
}

export interface LabeledPointRecord {
  layer?: string;
  time_sec: number;
  label: string;
  attrs: VocalPointAttrs;
}

/** Rust `phonia-annot::vocal_schema::VocalAnnotationRecord`와 1:1 호환 */
export interface VocalAnnotationRecord {
  clip_id: string;
  audio_path: string;
  duration_sec: number;
  intervals: LabeledIntervalRecord[];
  points: LabeledPointRecord[];
  qc_flags: QcFlag[];
}

function compactIntervalAttrs(attrs: VocalIntervalAttrs): Partial<VocalIntervalAttrs> {
  const out: Partial<VocalIntervalAttrs> = {};
  if (attrs.register) out.register = attrs.register;
  if (attrs.resonance) out.resonance = attrs.resonance;
  if (attrs.noise_quality) out.noise_quality = attrs.noise_quality;
  if (attrs.breathiness !== undefined) out.breathiness = attrs.breathiness;
  if (attrs.resonance_strength !== undefined) out.resonance_strength = attrs.resonance_strength;
  if (attrs.non_verbal) out.non_verbal = attrs.non_verbal;
  if (attrs.qc_flags.length > 0) out.qc_flags = attrs.qc_flags;
  if (attrs.note && attrs.note.trim().length > 0) out.note = attrs.note.trim();
  return out;
}

function sanitizeClipId(name: string): string {
  const stem = name.replace(/\.[^/.]+$/, '').trim();
  return stem || 'untitled_clip';
}

/** 현재 열린 티어들의 구간/포인트를 Rust 호환 JSONL 레코드로 변환 */
export function buildVocalAnnotationRecord(params: {
  audioName?: string;
  durationSec: number;
  tiers: TierInfo[];
  intervalsByTier: Map<bigint, IntervalData[]>;
  pointsByTier: Map<bigint, PointData[]>;
}): VocalAnnotationRecord {
  const audioPath = params.audioName?.trim() || 'untitled.wav';
  const clipId = sanitizeClipId(audioPath);

  const intervals: LabeledIntervalRecord[] = [];
  const points: LabeledPointRecord[] = [];
  const clipQcSet = new Set<QcFlag>();

  for (const tier of params.tiers) {
    if (tier.kind === 'interval') {
      for (const iv of params.intervalsByTier.get(tier.id) ?? []) {
        const { text, attrs } = decodeIntervalLabel(iv.label);
        const compacted = compactIntervalAttrs(attrs);
        const hasAttrs = Object.keys(compacted).length > 0;
        if (!text && !hasAttrs) continue;
        for (const flag of attrs.qc_flags) clipQcSet.add(flag);
        intervals.push({
          layer: tier.name || LEGACY_LAYER.interval,
          start_sec: Number(iv.xmin.toFixed(6)),
          end_sec: Number(iv.xmax.toFixed(6)),
          text,
          attrs: compacted
        });
      }
    } else {
      for (const pt of params.pointsByTier.get(tier.id) ?? []) {
        const { label, attrs } = decodePointLabel(pt.label);
        points.push({
          layer: tier.name || LEGACY_LAYER.point,
          time_sec: Number(pt.time.toFixed(6)),
          label,
          attrs
        });
      }
    }
  }

  intervals.sort((a, b) => a.start_sec - b.start_sec || a.end_sec - b.end_sec);
  points.sort((a, b) => a.time_sec - b.time_sec);

  return {
    clip_id: clipId,
    audio_path: audioPath,
    duration_sec: Number(params.durationSec.toFixed(6)),
    intervals,
    points,
    qc_flags: Array.from(clipQcSet)
  };
}

/** 레코드 배열을 JSONL(1줄 = 1클립) 문자열로 직렬화 */
export function serializeVocalJsonl(records: VocalAnnotationRecord[]): string {
  return records.map((r) => JSON.stringify(r)).join('\n') + '\n';
}

/** 빈 줄을 무시하고 JSONL의 모든 레코드를 읽습니다. */
export function parseVocalJsonl(jsonlText: string): VocalAnnotationRecord[] {
  const records: VocalAnnotationRecord[] = [];
  for (const rawLine of jsonlText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parsed = JSON.parse(line) as VocalAnnotationRecord;
    if (typeof parsed.duration_sec !== 'number' || !Number.isFinite(parsed.duration_sec)) {
      throw new Error('Invalid JSONL record: missing numeric duration_sec');
    }
    records.push({
      clip_id: parsed.clip_id ?? 'imported',
      audio_path: parsed.audio_path ?? 'imported.wav',
      duration_sec: parsed.duration_sec,
      intervals: Array.isArray(parsed.intervals) ? parsed.intervals.map(iv =>
        iv && { ...iv, text: iv.text ?? '', attrs: iv.attrs ?? {} }) : [],
      points: Array.isArray(parsed.points) ? parsed.points.map(pt =>
        pt && { ...pt, label: pt.label ?? '', attrs: pt.attrs
          ? { ...pt.attrs, strength: pt.attrs.strength ?? 1 }
          : { kind: 'stress_primary', strength: 1 } }) : [],
      qc_flags: Array.isArray(parsed.qc_flags) ? parsed.qc_flags : []
    });
  }
  return records;
}

export type LabelIssue = { code: string; layer: string; time_sec: number | null; explanation: string };

export function validateVocalRecord(record: VocalAnnotationRecord): LabelIssue[] {
  const problems: LabelIssue[] = [];
  const add = (code: string, layer: string, time: number, explanation: string) => {
    problems.push({ code, layer, time_sec: Number.isFinite(time) ? time : null, explanation });
  };
  const duration = record.duration_sec;
  if (!Number.isFinite(duration) || duration <= 0)
    add('duration', '', NaN, '녹음 전체 길이가 올바르지 않습니다.');
  const intervals: LabeledIntervalRecord[] = [];
  for (const iv of record.intervals) {
    if (!iv) { add('label', '', NaN, '구간 레코드가 비어 있습니다.'); continue; }
    const layer = iv.layer ?? LEGACY_LAYER.interval;
    if (typeof layer !== 'string' || !layer.trim() || layer.length > 120 ||
        typeof iv.text !== 'string' || !iv.attrs || typeof iv.attrs !== 'object') {
      add('label', String(layer), iv.start_sec, '층 이름이나 구간 형식이 잘못됐습니다.');
      continue;
    }
    if (!Number.isFinite(iv.start_sec) || !Number.isFinite(iv.end_sec) || iv.start_sec < 0 ||
        iv.end_sec - iv.start_sec <= TIME_EPS || iv.end_sec > duration + TIME_EPS) {
      add('range', layer, iv.start_sec, '구간 범위가 잘못됐습니다.');
      continue;
    }
    if (layer === 'phoneme' && (!iv.text.trim() || /\s|<PAD>/i.test(iv.text.trim())))
      add('reserved_phone', layer, iv.start_sec, '한 구간에 실제 음소 기호 하나만 두세요. <PAD>는 내부 전용입니다.');
    if ((layer === 'nonverbal' || iv.attrs.non_verbal !== undefined) &&
        !NON_VERBAL_EVENTS.some(x => x.value === iv.attrs.non_verbal))
      add('nonverbal_kind', layer, iv.start_sec, '들숨, 날숨, 무음, 입소리 등 실제 유형을 지정하세요.');
    if ([iv.attrs.breathiness, iv.attrs.resonance_strength].some(x =>
      x !== undefined && (!Number.isFinite(x) || x < 0 || x > 1)))
      add('attribute_range', layer, iv.start_sec, '기식·공명 강도는 0에서 1 사이여야 합니다.');
    if (iv.attrs.qc_flags?.includes?.('ok') && iv.attrs.qc_flags.length > 1)
      add('qc_conflict', layer, iv.start_sec, '정상과 오류를 함께 지정할 수 없습니다.');
    intervals.push(iv);
  }
  intervals.sort((a,b) => a.start_sec-b.start_sec || a.end_sec-b.end_sec);
  const ends = new Map<string, number>();
  for (const iv of intervals) {
    const layer = iv.layer ?? LEGACY_LAYER.interval;
    const prev = ends.get(layer) ?? -1;
    if (iv.start_sec < prev - TIME_EPS)
      add('same_layer_overlap', layer, iv.start_sec, '같은 층에서 두 구간이 겹칩니다.');
    ends.set(layer, Math.max(prev, iv.end_sec));
  }
  const phones = intervals.filter(iv => iv.layer === 'phoneme' && isSpeechPhone(iv.text));
  let phoneIndex = 0;
  for (const iv of intervals) {
    if (!(iv.layer === 'nonverbal' && isBreath(iv.attrs.non_verbal)) &&
        !(iv.layer === 'phoneme' && iv.text.trim() === 'AP')) continue;
    while (phoneIndex < phones.length && phones[phoneIndex].end_sec <= iv.start_sec + TIME_EPS) phoneIndex++;
    const ph = phones[phoneIndex];
    if (ph && layersOverlap({start:iv.start_sec,end:iv.end_sec},{start:ph.start_sec,end:ph.end_sec}))
      add('breath_over_phoneme', iv.layer!, iv.start_sec, '호흡(AP)이 실제 가사 음소 위에 겹칩니다.');
  }
  const times = new Map<string, Set<number>>();
  for (const pt of record.points) {
    if (!pt) { add('point_range', '', NaN, '포인트 레코드가 비어 있습니다.'); continue; }
    const layer = pt.layer ?? LEGACY_LAYER.point;
    if (typeof layer !== 'string' || !layer.trim() || layer.length > 120 ||
        !pt.attrs || !ACCENT_KINDS.some(x => x.value === pt.attrs.kind) || !Number.isFinite(pt.attrs.strength) || pt.attrs.strength < 0 || pt.attrs.strength > 1 ||
        !Number.isFinite(pt.time_sec) || pt.time_sec < 0 || pt.time_sec > duration + TIME_EPS) {
      add('point_range', String(layer), pt.time_sec, '포인트 위치 또는 강도가 올바르지 않습니다.');
      continue;
    }
    const seen = times.get(layer) ?? new Set<number>();
    times.set(layer, seen);
    const slot = Math.round(pt.time_sec / TIME_EPS);
    if (seen.has(slot)) add('same_layer_point', layer, pt.time_sec, '같은 층의 시점이 중복됩니다.');
    seen.add(slot);
  }
  return problems;
}

function basename(name: string) {
  return name.trim().normalize('NFC').replace(/\\/g, '/').split('/').at(-1)?.toLowerCase() ?? '';
}

/** Never pair a JSONL row with unrelated audio by row order or duration alone. */
export function matchVocalRecord(records: VocalAnnotationRecord[], audioName: string, duration: number, rate: number) {
  const matches = records.filter(row => basename(row.audio_path) === basename(audioName));
  if (matches.length !== 1)
    throw Error(matches.length ? '같은 녹음 이름이 JSONL에 여러 줄 있습니다.' : '현재 녹음과 이름이 일치하는 JSONL 레코드가 없습니다.');
  const record = matches[0];
  if (!Number.isFinite(duration) || Math.abs(duration - record.duration_sec) > Math.max(rate > 0 ? 1 / rate : 1e-3, TIME_EPS))
    throw Error('녹음과 라벨의 길이가 일치하지 않습니다.');
  return record;
}

function splitLayers<T extends { layer?: string }>(rows: T[], fallback: string) {
  const groups = new Map<string,T[]>();
  for (const row of rows) {
    const name = row.layer ?? fallback;
    const group = groups.get(name) ?? [];
    group.push(row);
    groups.set(name, group);
  }
  return groups;
}

/** A complete chronological phone sequence, for DiffSinger's transcriptions.csv. */
export function trainingPreflight(record: VocalAnnotationRecord, approvedOnly: boolean) {
  const issues = validateVocalRecord(record);
  const phones = record.intervals.filter(x => x.layer === 'phoneme')
    .sort((a,b) => a.start_sec - b.start_sec);
  if (!approvedOnly) issues.push({code:'unreviewed',layer:'',time_sec:null,explanation:'미확인·보류 항목을 먼저 검수하세요.'});
  if (!phones.length) issues.push({code:'missing_phones',layer:'phoneme',time_sec:null,explanation:'승인된 음소 층이 없습니다.'});
  let last = 0;
  for (const ph of phones) {
    if (Math.abs(ph.start_sec - last) > 1e-5)
      issues.push({code:'phone_gap',layer:'phoneme',time_sec:last,explanation:'음소 사이를 실제 음소, AP 또는 SP로 검수해 채우세요.'});
    last = ph.end_sec;
  }
  if (phones.length && Math.abs(last - record.duration_sec) > 1e-5)
    issues.push({code:'phone_gap',layer:'phoneme',time_sec:last,explanation:'마지막 음소 뒤에 라벨이 없는 구간이 남았습니다.'});
  const quote = (s: string) => '"' + s.replace(/"/g, '""') + '"';
  const csv = !issues.length
    ? 'name,ph_seq,ph_dur\n' + [quote(record.clip_id), quote(phones.map(x => x.text.trim()).join(' ')),
      quote(phones.map(x => ((Math.round(x.end_sec*1e6)-Math.round(x.start_sec*1e6))/1e6).toFixed(6)).join(' '))].join(',') + '\n'
    : null;
  return { ready: !!csv, phone_count: phones.length, issues, csv };
}

/** Restore each distinct point or interval layer instead of flattening them. */
export async function importVocalRecordIntoAnnotation(
  client: AnnotationClientLike,
  annotationId: bigint,
  audioDuration: number,
  record: VocalAnnotationRecord
): Promise<void> {
  const eps = TIME_EPS;
  const issue = validateVocalRecord(record)[0];
  if (issue) throw Error(issue.explanation);
  for (const [layer, group] of splitLayers(record.intervals, LEGACY_LAYER.interval)) {
    const tierId = await client.addIntervalTier(annotationId, layer);
    const boundaries = new Set<number>();
    for (const iv of group) {
      if (iv.start_sec > eps && iv.start_sec < audioDuration - eps) boundaries.add(iv.start_sec);
      if (iv.end_sec > eps && iv.end_sec < audioDuration - eps) boundaries.add(iv.end_sec);
    }
    for (const t of [...boundaries].sort((a,b) => a-b)) await client.insertBoundary(annotationId, tierId, t);
    const created = await client.intervalsInRange(annotationId, tierId, -1, 1e12);
    const ordered = group.slice().sort((a,b) => a.start_sec-b.start_sec);
    let i = 0;
    for (const seg of created) {
      const mid = (seg.xmin + seg.xmax) / 2;
      while (i < ordered.length && ordered[i].end_sec <= mid) i++;
      const match = ordered[i];
      if (!match || mid < match.start_sec) continue;
      await client.setIntervalLabel(annotationId, tierId, seg.id,
        encodeIntervalLabel(match.text, { ...match.attrs, qc_flags: match.attrs.qc_flags ?? [] }));
    }
  }
  for (const [layer, group] of splitLayers(record.points, LEGACY_LAYER.point)) {
    const tierId = await client.addPointTier(annotationId, layer);
    for (const pt of group)
      await client.insertPoint(annotationId, tierId, Math.min(pt.time_sec, audioDuration),
        encodePointLabel(pt.label, pt.attrs));
  }
}
