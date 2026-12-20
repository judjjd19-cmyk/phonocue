import type { AudioInfo, CoreClientLike, OverlayParams } from './types';
import {
  detectRapAccentCandidates,
  detectRegisterBreakCandidates,
  suggestNoiseFromAcoustics
} from './vocalAssist';
import {
  ACCENT_KINDS,
  VOCAL_REGISTERS,
  QC_FLAGS,
  NOISE_QUALITIES,
  RESONANCE_TYPES,
  NON_VERBAL_EVENTS,
  decodeIntervalLabel,
  decodePointLabel,
  encodeIntervalLabel,
  encodePointLabel,
  type VocalIntervalAttrs,
  type VocalPointAttrs,
  type QcFlag
} from './vocalSchema';
import { validateVocalRecord, type VocalAnnotationRecord } from './vocalExport';
import { LABEL_LAYERS, isLabelLayer, type LabelLayer } from './labelLayers';

export type ReviewMark =
  | { type: 'point'; time_sec: number }
  | { type: 'range'; start_sec: number; end_sec: number }
  | { type: 'box'; start_sec: number; end_sec: number; low_hz: number; high_hz: number };
export type ReviewMessage = {
  id: string;
  itemId?: string;
  author: 'human' | 'ai';
  text: string;
  at: string;
  mark?: ReviewMark;
  replyTo?: string;
  opinion?: boolean;
  question?: string;
  decision?: Decision;
};
export type ReviewLabelSelection = {
  kind: 'interval' | 'point';
  tierName: string;
  label: string;
  start: number;
  end: number;
};

export type ReviewFocus = Pick<Review, 'id' | 'start' | 'end' | 'kind'> & {
  title: string;
  prompt: string;
};

export function markText(mark: ReviewMark) {
  if (mark.type === 'point') return mark.time_sec.toFixed(3) + '초';
  return (
    mark.start_sec.toFixed(3) +
    '–' +
    mark.end_sec.toFixed(3) +
    '초' +
    (mark.type === 'box'
      ? ' · ' + Math.round(mark.low_hz) + '–' + Math.round(mark.high_hz) + ' Hz'
      : '')
  );
}

export type Decision = 'pending' | 'approved' | 'rejected' | 'deferred';
export type Scope = 'all' | 'rap' | 'breaks' | 'tiers';
export type Draft = {
  layer?: LabelLayer;
  start: number;
  end: number;
  kind: 'interval' | 'point';
  raw: string;
  source: string;
  reason: string;
};
export type Review = Draft & {
  id: string;
  question?: string;
  status: Decision;
  edited: string;
  note: string;
  reviewedAt?: string;
  revision?: number;
  reviewerEdited?: boolean;
  draftOrigin?: Pick<Draft, 'kind' | 'start' | 'end' | 'raw' | 'reason' | 'layer'>;
};
export type Proposal = { layer?: LabelLayer } & (
  | ({ time_sec: number; label: string } & VocalPointAttrs)
  | ({ start_sec: number; end_sec: number; text: string } & VocalIntervalAttrs));

const round = (n: number) => Math.round(n * 1e6) / 1e6;
export function proposal(p: Proposal, reason: string, duration: number): Draft {
  const point = 'time_sec' in p;
  const start = point ? p.time_sec : p.start_sec;
  const end = point ? start : p.end_sec;
  const text = point ? p.label : p.text;
  if (p.layer && (!isLabelLayer(p.layer) || LABEL_LAYERS[p.layer].kind !== (point ? 'point' : 'interval')))
    throw Error('This layer does not accept that label type.');
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end > duration ||
    (!point && round(end) <= round(start)) ||
    text.includes(':: ') ||
    !reason.trim()
  ) {
    throw Error('Check time range, text separator and reason');
  }
  const raw = point ? encodePointLabel(text, p) : encodeIntervalLabel(text, p);
  if (!raw) throw Error('Empty interval');
  return { start, end, kind: point ? 'point' : 'interval', layer: p.layer, raw, source: 'MCP', reason };
}

export function draftKey(d: Draft) {
  return JSON.stringify([d.kind, d.layer ?? null, round(d.start), round(d.end), d.raw]);
}

export function appendReviews(rows: Review[], incoming: Draft[]): Review[] {
  const keys = new Set(rows.map(draftKey));
  const next = rows.slice();
  for (const d of incoming) {
    const k = draftKey(d);
    if (keys.has(k)) continue;
    keys.add(k);
    next.push({ ...d, id: crypto.randomUUID(), status: 'pending', edited: d.raw, note: '', revision: 0 });
  }
  return next.sort((a, b) => a.start - b.start || a.end - b.end);
}

export function counts(rows: Review[]) {
  const total = { pending: 0, approved: 0, rejected: 0, deferred: 0 };
  for (const r of rows) total[r.status]++;
  return total;
}

function allowed(value: string | undefined, options: { value: string }[]) {
  return value === undefined || options.some((o) => o.value === value);
}

export function checkLabel(row: Pick<Review, 'kind' | 'edited' | 'layer'>) {
  if (row.layer && (!isLabelLayer(row.layer) || LABEL_LAYERS[row.layer].kind !== row.kind))
    throw Error('이 라벨 종류를 선택한 층에 넣을 수 없습니다.');
  if (row.kind === 'point') {
    const { attrs } = decodePointLabel(row.edited);
    if (!allowed(attrs.kind, ACCENT_KINDS)) throw Error('강세 유형을 다시 선택하세요.');
    return;
  }
  const { attrs: a } = decodeIntervalLabel(row.edited);
  if (
    !row.edited.trim() ||
    !allowed(a.register, VOCAL_REGISTERS) ||
    !allowed(a.resonance, RESONANCE_TYPES) ||
    !allowed(a.noise_quality, NOISE_QUALITIES) ||
    !allowed(a.non_verbal, NON_VERBAL_EVENTS) ||
    a.qc_flags.some((f) => !allowed(f, QC_FLAGS))
  ) {
    throw Error('빈 라벨이나 지원하지 않는 속성을 수정하세요.');
  }
  if (a.qc_flags.includes('ok') && a.qc_flags.length > 1)
    throw Error('정상과 오류를 동시에 선택할 수 없습니다.');
}

export function approvedRecord(rows: Review[], file: string, duration: number): VocalAnnotationRecord {
  const flags = new Set<QcFlag>();
  const out: VocalAnnotationRecord = {
    clip_id: file.replace(/\.[^/.]+$/, '') || 'clip',
    audio_path: file,
    duration_sec: duration,
    intervals: [],
    points: [],
    qc_flags: []
  };
  for (const r of rows) {
    if (r.status !== 'approved') continue;

    if (r.kind === 'point') {
      out.points.push({ time_sec: r.start, layer: r.layer, ...decodePointLabel(r.edited) });
    } else {
      const iv = decodeIntervalLabel(r.edited);
      for (const f of iv.attrs.qc_flags) flags.add(f);
      out.intervals.push({ start_sec: r.start, end_sec: r.end, layer: r.layer, ...iv });
    }
  }
  if (flags.size > 1) flags.delete('ok');
  out.qc_flags = Array.from(flags);
  return out;
}

export function checkApproval(rows: Review[], row: Review, duration?: number) {
  checkLabel(row);
  const planned = [...rows.filter(r => r.id !== row.id && r.status === 'approved'),
    { ...row, status: 'approved' as const }];
  const limit = duration ?? planned.reduce((max, r) => Math.max(max, r.end), 1);
  const issue = validateVocalRecord(approvedRecord(planned, '', limit))[0];
  if (issue) throw Error(issue.explanation);
}

export function finalRecord(rows: Review[], file: string, duration: number): VocalAnnotationRecord {
  const c = counts(rows);
  if (!c.approved || c.pending || c.deferred)
    throw Error('미확인·보류 항목을 모두 검수한 뒤 승인본을 저장하세요.');
  for (const row of rows) if (row.status === 'approved') checkLabel(row);
  const record = approvedRecord(rows, file, duration);
  const issue = validateVocalRecord(record)[0];
  if (issue) throw Error(issue.explanation);
  return record;
}

export function titleFor(r: Review) {
  if (r.kind === 'point') {
    const { label, attrs } = decodePointLabel(r.edited);
    return [label, ACCENT_KINDS.find((k) => k.value === attrs.kind)?.label || attrs.kind]
      .filter(Boolean)
      .join(' · ');
  }
  const { text, attrs } = decodeIntervalLabel(r.edited);
  return text || VOCAL_REGISTERS.find((k) => k.value === attrs.register)?.label || '구간 발성';
}

function mean(times: Float64Array, values: Float64Array, start: number, end: number) {
  let lo = 0,
    hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] < start) lo = mid + 1;
    else hi = mid;
  }
  let sum = 0,
    n = 0;
  for (let i = lo; i < times.length && times[i] < end; i++) {
    if (Number.isFinite(values[i])) {
      sum += values[i];
      n++;
    }
  }
  return n ? sum / n : null;
}

/** Read only the time span the agent asked for; never run on box drag. */
export async function labelContext(
  client: CoreClientLike,
  audio: AudioInfo,
  ann: bigint,
  params: OverlayParams,
  start: number,
  end: number,
  band?: { low_hz: number; high_hz: number }
) {
  if (!Number.isFinite(start) || !Number.isFinite(end) ||
      start < 0 || end > audio.duration || end <= start || end - start > 30) {
    throw Error('Choose a span of at most 30 seconds within the connected clip.');
  }
  const nyquist = audio.sampleRate / 2;
  const rangeBand = band ?? { low_hz: 0, high_hz: nyquist };
  if (!Number.isFinite(rangeBand.low_hz) || !Number.isFinite(rangeBand.high_hz) ||
      rangeBand.low_hz < 0 || rangeBand.high_hz > nyquist || rangeBand.high_hz <= rangeBand.low_hz) {
    throw Error('Choose a frequency band within 0 Hz and Nyquist.');
  }
  const { floorHz, ceilingHz, voicingThreshold } = params.pitch;
  const measurements = await client.selectionReadout(
    audio.id, start, end, rangeBand.low_hz, rangeBand.high_hz, floorHz, ceilingHz,
    params.intensity.floorHz
  );
  const track = await client.pitchTrackSpan(audio.id, floorHz, ceilingHz, start, end, voicingThreshold);
  const pitch: Array<{ time_sec: number; f0_hz: number | null }> = [];
  const step = Math.max(1, Math.ceil(track.times.length / 256));
  for (let i = 0; i < track.times.length; i += step) {
    const time_sec = track.times[i];
    if (!Number.isFinite(time_sec) || time_sec < start || time_sec > end) continue;
    const hz = track.f0[i];
    pitch.push({ time_sec, f0_hz: Number.isFinite(hz) && hz > 0 ? hz : null });
  }
  const tiers = await client.annotationTiers(ann);
  const labels: Array<
    { tier: string; time_sec: number; label: string } |
    { tier: string; start_sec: number; end_sec: number; label: string }
  > = [];
  let labels_truncated = tiers.length > 16;
  for (const t of tiers.slice(0, 16)) {
    const limit = 120 - labels.length;
    if (!limit) {
      labels_truncated = true;
      break;
    }
    if (t.kind === 'point') {
      const rows = await client.pointsInRange(ann, t.id, start, end);
      labels_truncated ||= rows.length > limit;
      for (const row of rows.slice(0, limit)) {
        labels.push({ tier: t.name, time_sec: row.time, label: row.label.slice(0, 300) });
      }
    } else {
      const rows = await client.intervalsInRange(ann, t.id, start, end);
      labels_truncated ||= rows.length > limit;
      for (const row of rows.slice(0, limit)) {
        labels.push({ tier: t.name, start_sec: row.xmin, end_sec: row.xmax, label: row.label.slice(0, 300) });
      }
    }
  }
  return { range: { start_sec: start, end_sec: end }, band: rangeBand, measurements, pitch, labels, labels_truncated };
}

/** Analyze an explicitly shared mark, not whatever the editor currently selects. */
export async function reviewEvidence(
  client: CoreClientLike,
  audio: AudioInfo,
  ann: bigint,
  params: OverlayParams,
  mark: ReviewMark
) {
  const start = mark.type === 'point' ? mark.time_sec : mark.start_sec;
  const end = mark.type === 'point' ? mark.time_sec : mark.end_sec;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 ||
      end > audio.duration || end < start || end - start > 30 ||
      (end === start && mark.type !== 'point')) {
    throw Error('Attach a valid mark of up to 30 seconds in the connected recording.');
  }
  // Preserve exact attachment coordinates. Analyze a little surrounding sound
  // without extending a max-length selection past the existing analysis limit.
  const pad = Math.min(0.18, (30 - (end - start)) / 2);
  const a = Math.max(0, start - pad);
  const b = Math.min(audio.duration, end + pad);
  const band = mark.type === 'box' ? { low_hz: mark.low_hz, high_hz: mark.high_hz } : undefined;
  const context = await labelContext(client, audio, ann, params, a, b, band);
  // Coarse unsigned peaks only, not waveform samples. Non-pitched or quiet
  // segments remain just measurements; these are not phoneme labels.
  const buckets = Math.max(1, Math.min(80, Math.ceil((b - a) / 0.025)));
  const wave = await client.waveformSlice(audio.id, a, b, buckets);
  const count = Math.floor(wave.data.length / 2);
  const bins = Array.from({ length: count }, (_, i) => {
    const peak = Math.max(Math.abs(wave.data[i * 2]), Math.abs(wave.data[i * 2 + 1]));
    return {
      start_sec: a + ((b - a) * i) / count,
      end_sec: a + ((b - a) * (i + 1)) / count,
      peak_dbfs: Math.round(200 * Math.log10(Math.max(1e-6, Number.isFinite(peak) ? peak : 0))) / 10
    };
  });
  return {
    ...context,
    mark,
    envelope: { scope: 'full_band', bins },
    interpretation: {
      raw_audio_shared: false,
      speech_recognition: false,
      waveform_peaks_and_f0_scope: 'full_band',
      labels_are_existing_annotations: true
    }
  };
}

export async function scan(
  client: CoreClientLike,
  audio: AudioInfo,
  ann: bigint,
  params: OverlayParams,
  scope: Scope
) {
  const items: Draft[] = [];
  if (scope === 'rap' || scope === 'all') {
    const { floorHz, subtractMean } = params.intensity;
    const track = await client.intensityTrack(audio.id, floorHz, subtractMean);
    for (const p of detectRapAccentCandidates(track)) {
      items.push({
        start: p.time,
        end: p.time,
        kind: 'point',
        raw: encodePointLabel('', p),
        source: '음량',
        reason:
          '직전 120ms 대비 음량이 상승했습니다. 상대 강도 ' +
          p.strength.toFixed(2) +
          ' · 실제 강세인지 들어 보세요.'
      });
    }
  }
  if (scope === 'breaks' || scope === 'all') {
    const { floorHz, ceilingHz, voicingThreshold } = params.pitch;
    const track = await client.pitchTrack(audio.id, floorHz, ceilingHz, voicingThreshold);
    for (const p of detectRegisterBreakCandidates(track)) {
      items.push({
        start: p.time,
        end: p.time,
        kind: 'point',
        raw: encodePointLabel('', p),
        source: '피치',
        reason:
          '80ms 안에 5반음 이상 변했습니다. 발성 전환인지 음정 이동이나 추적 오류인지 확인하세요.'
      });
    }
  }
  if (scope === 'tiers' || scope === 'all') {
    const tiers = await client.annotationTiers(ann);
    const intervals = tiers.some((t) => t.kind === 'interval');
    const h = intervals ? await client.harmonicityTrack(audio.id, 0, audio.duration) : null;
    const c = intervals ? await client.cppTrack(audio.id, 0, audio.duration) : null;
    for (const t of tiers) {
      if (t.kind === 'point') {
        for (const p of await client.pointsInRange(ann, t.id, -1, 1e12)) {
          items.push({
            kind: 'point',
            start: p.time,
            end: p.time,
            raw: p.label,
            source: t.name,
            reason: p.label.includes('acc=')
              ? '점 위치와 강세 유형을 확인하세요.'
              : '강세 유형이 없습니다. 기본 주강세가 맞는지 확인하세요.'
          });
        }
      } else {
        for (const i of await client.intervalsInRange(ann, t.id, -1, 1e12)) {
          const hn = h && mean(h.times, h.hnr, i.xmin, i.xmax);
          const cp = c && mean(c.times, c.cpp, i.xmin, i.xmax);
          const hint = suggestNoiseFromAcoustics(hn, cp);
          const { attrs } = decodeIntervalLabel(i.label);
          const issues = attrs.qc_flags.filter((f) => f !== 'ok');
          const reason = [
            !i.label.trim() ? '빈 구간입니다. 무음인지 확인하세요.' : '',
            issues.length ? 'QC 확인 · ' + issues.join(', ') : '',
            hn !== null ? 'HNR ' + hn.toFixed(1) + ' dB' : '',
            cp !== null ? 'CPP ' + cp.toFixed(1) + ' dB' : '',
            hint?.summary
          ]
            .filter(Boolean)
            .join(' / ');
          items.push({
            kind: 'interval',
            start: i.xmin,
            end: i.xmax,
            raw: i.label,
            source: t.name,
            reason: reason || '가사와 발성 속성을 확인하세요.'
          });
        }
      }
    }
  }
  return items.filter((r) => r.start >= 0 && r.end <= audio.duration && r.start <= r.end);
}
