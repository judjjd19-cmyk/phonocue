export type VocalRegister =
  | 'chest'
  | 'mixed'
  | 'falsetto'
  | 'head'
  | 'whisper'
  | 'fry'
  | 'shout'
  | 'growl';

export type ResonanceType = 'oral' | 'nasal' | 'pharyngeal' | 'twang';

export type NoiseQuality = 'clean' | 'breathy' | 'raspy' | 'noisy';

export type AccentKind =
  | 'stress_primary'
  | 'stress_secondary'
  | 'beat_on'
  | 'syncopation'
  | 'laid_back'
  | 'scoop'
  | 'drop'
  | 'stop'
  | 'register_break';

export type NonVerbalEvent =
  | 'breath_in'
  | 'exhale'
  | 'lip_smack'
  | 'click'
  | 'silence'
  | 'laughter';

export type QcFlag = 'ok' | 'clip' | 'reverb' | 'overlap' | 'pitch_err' | 'blur';

export interface VocalIntervalAttrs {
  register?: VocalRegister;
  resonance?: ResonanceType;
  noise_quality?: NoiseQuality;
  breathiness?: number; // 0.0 ~ 1.0
  resonance_strength?: number; // 0.0 ~ 1.0
  non_verbal?: NonVerbalEvent;
  qc_flags: QcFlag[];
  note?: string;
}

export interface VocalPointAttrs {
  kind: AccentKind;
  strength: number; // 0.0 ~ 1.0
  note?: string;
}

export interface OptionMeta<T extends string> {
  value: T;
  label: string;
  shortcut?: string;
}

export const VOCAL_REGISTERS: OptionMeta<VocalRegister>[] = [
  { value: 'chest', label: '진성', shortcut: '1' },
  { value: 'mixed', label: '믹스', shortcut: '2' },
  { value: 'falsetto', label: '가성', shortcut: '3' },
  { value: 'head', label: '두성', shortcut: '4' },
  { value: 'whisper', label: '속삭임', shortcut: '5' },
  { value: 'fry', label: '프라이', shortcut: '6' },
  { value: 'shout', label: '샤우팅', shortcut: '7' },
  { value: 'growl', label: '그로울', shortcut: '8' }
];

export const RESONANCE_TYPES: OptionMeta<ResonanceType>[] = [
  { value: 'oral', label: '구강' },
  { value: 'nasal', label: '비성' },
  { value: 'pharyngeal', label: '인두(조임)' },
  { value: 'twang', label: '트왱' }
];

export const NOISE_QUALITIES: OptionMeta<NoiseQuality>[] = [
  { value: 'clean', label: '클린' },
  { value: 'breathy', label: '기식(숨)' },
  { value: 'raspy', label: '거침/허스키' },
  { value: 'noisy', label: '잡음 혼입' }
];

export const ACCENT_KINDS: OptionMeta<AccentKind>[] = [
  { value: 'stress_primary', label: '주강세', shortcut: '1' },
  { value: 'stress_secondary', label: '부강세', shortcut: '2' },
  { value: 'beat_on', label: '정박', shortcut: '3' },
  { value: 'syncopation', label: '엇박', shortcut: '4' },
  { value: 'laid_back', label: '레이드백', shortcut: '5' },
  { value: 'scoop', label: '밀어올림', shortcut: '6' },
  { value: 'drop', label: '떨구기', shortcut: '7' },
  { value: 'stop', label: '끊어치기', shortcut: '8' },
  { value: 'register_break', label: '전환부', shortcut: '9' }
];

export const NON_VERBAL_EVENTS: OptionMeta<NonVerbalEvent>[] = [
  { value: 'breath_in', label: '들숨' },
  { value: 'exhale', label: '날숨' },
  { value: 'lip_smack', label: '입소리' },
  { value: 'click', label: '클릭' },
  { value: 'silence', label: '무음' },
  { value: 'laughter', label: '웃음' }
];

export const QC_FLAGS: OptionMeta<QcFlag>[] = [
  { value: 'ok', label: '정상' },
  { value: 'clip', label: '클리핑' },
  { value: 'reverb', label: '잔향' },
  { value: 'overlap', label: '겹침' },
  { value: 'pitch_err', label: 'F0 오류' },
  { value: 'blur', label: '발음 뭉개짐' }
];

const SEP = ' :: ';

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.min(1, Math.max(0, Math.round(v * 100) / 100));
}

export function emptyIntervalAttrs(): VocalIntervalAttrs {
  return { qc_flags: [] };
}

/** 구간 텍스트 + 구조화 속성을 단일 Tier 라벨 문자열로 직렬화 */
export function encodeIntervalLabel(text: string, attrs: VocalIntervalAttrs): string {
  const tokens: string[] = [];
  if (attrs.register) tokens.push(`reg=${attrs.register}`);
  if (attrs.resonance) tokens.push(`res=${attrs.resonance}`);
  if (attrs.noise_quality) tokens.push(`noi=${attrs.noise_quality}`);
  if (attrs.breathiness !== undefined) tokens.push(`br=${clamp01(attrs.breathiness).toFixed(2)}`);
  if (attrs.resonance_strength !== undefined) {
    tokens.push(`rs=${clamp01(attrs.resonance_strength).toFixed(2)}`);
  }
  if (attrs.non_verbal) tokens.push(`nv=${attrs.non_verbal}`);
  if (attrs.qc_flags.length > 0) tokens.push(`qc=${attrs.qc_flags.join(',')}`);
  if (attrs.note && attrs.note.trim().length > 0) {
    tokens.push(`note=${encodeURIComponent(attrs.note.trim())}`);
  }
  const cleanText = text.trim();
  if (tokens.length === 0) return cleanText;
  return cleanText ? `${cleanText}${SEP}${tokens.join(' ')}` : `${SEP.trimStart()}${tokens.join(' ')}`;
}

/** Tier 라벨 문자열에서 구간 텍스트와 구조화 속성을 복원 */
export function decodeIntervalLabel(raw: string): { text: string; attrs: VocalIntervalAttrs } {
  const attrs = emptyIntervalAttrs();
  const idx = raw.indexOf(':: ');
  if (idx === -1) {
    return { text: raw, attrs };
  }
  const text = raw.slice(0, idx).trim();
  const metaPart = raw.slice(idx + 3).trim();

  for (const part of metaPart.split(/\s+/)) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq);
    const val = part.slice(eq + 1);
    switch (key) {
      case 'reg':
        attrs.register = val as VocalRegister;
        break;
      case 'res':
        attrs.resonance = val as ResonanceType;
        break;
      case 'noi':
        attrs.noise_quality = val as NoiseQuality;
        break;
      case 'br':
        attrs.breathiness = clamp01(Number(val));
        break;
      case 'rs':
        attrs.resonance_strength = clamp01(Number(val));
        break;
      case 'nv':
        attrs.non_verbal = val as NonVerbalEvent;
        break;
      case 'qc':
        attrs.qc_flags = val.split(',').filter(Boolean) as QcFlag[];
        break;
      case 'note':
        try {
          attrs.note = decodeURIComponent(val);
        } catch {
          attrs.note = val;
        }
        break;
    }
  }
  return { text, attrs };
}

/** 포인트 라벨 + 랩/강세 속성을 직렬화 */
export function encodePointLabel(label: string, attrs: VocalPointAttrs): string {
  const tokens: string[] = [`acc=${attrs.kind}`, `str=${clamp01(attrs.strength).toFixed(2)}`];
  if (attrs.note && attrs.note.trim().length > 0) {
    tokens.push(`note=${encodeURIComponent(attrs.note.trim())}`);
  }
  const clean = label.trim();
  return clean ? `${clean}${SEP}${tokens.join(' ')}` : `:: ${tokens.join(' ')}`;
}

/** 포인트 라벨 문자열에서 강세 속성을 복원 */
export function decodePointLabel(raw: string): { label: string; attrs: VocalPointAttrs } {
  const attrs: VocalPointAttrs = { kind: 'stress_primary', strength: 1.0 };
  const idx = raw.indexOf(':: ');
  if (idx === -1) {
    return { label: raw, attrs };
  }
  const label = raw.slice(0, idx).trim();
  const metaPart = raw.slice(idx + 3).trim();
  for (const part of metaPart.split(/\s+/)) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq);
    const val = part.slice(eq + 1);
    if (key === 'acc') attrs.kind = val as AccentKind;
    else if (key === 'str') attrs.strength = clamp01(Number(val));
    else if (key === 'note') {
      try {
        attrs.note = decodeURIComponent(val);
      } catch {
        attrs.note = val;
      }
    }
  }
  return { label, attrs };
}
