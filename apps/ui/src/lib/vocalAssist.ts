import type { IntensityTrackData, PitchTrackData } from './types';
import type { AccentKind, NoiseQuality } from './vocalSchema';

export interface AccentCandidate {
  time: number;
  kind: AccentKind;
  strength: number; // 0.0 ~ 1.0
}

export interface AcousticNoiseHint {
  summary: string;
  suggestedNoise: NoiseQuality;
  suggestedBreathiness: number; // 0.0 ~ 1.0
}

/**
 * Intensity(dB) 곡선에서 급격한 에너지 피크를 찾아 랩 강세 포인트 후보를 생성.
 * - minProminenceDb: 직전 골짜기 대비 최소 상승폭
 * - minSpacingSec: 연속 강세 간 최소 간격 (빠른 랩 음절 대응 기본 0.14s)
 */
export function detectRapAccentCandidates(
  track: IntensityTrackData,
  options?: {
    minProminenceDb?: number;
    minSpacingSec?: number;
    floorOffsetFromMaxDb?: number;
  }
): AccentCandidate[] {
  const { times, db } = track;
  const n = Math.min(times.length, db.length);
  if (n < 5) return [];

  const minProminenceDb = options?.minProminenceDb ?? 3.5;
  const minSpacingSec = options?.minSpacingSec ?? 0.14;
  const floorOffsetFromMaxDb = options?.floorOffsetFromMaxDb ?? 18.0;

  let maxDb = -Infinity;
  for (let i = 0; i < n; i += 1) {
    if (Number.isFinite(db[i]) && db[i] > maxDb) maxDb = db[i];
  }
  if (!Number.isFinite(maxDb)) return [];

  const absFloor = maxDb - floorOffsetFromMaxDb;
  const rawPeaks: { time: number; level: number; prominence: number }[] = [];

  for (let i = 2; i < n - 2; i += 1) {
    const v = db[i];
    if (!Number.isFinite(v) || v < absFloor) continue;
    if (v < db[i - 1] || v < db[i + 1]) continue;

    // 직전 120ms 구간 내 최저 dB를 기준으로 어택 상승폭(prominence) 계산
    let localMin = v;
    for (let j = i - 1; j >= 0 && times[i] - times[j] <= 0.12; j -= 1) {
      if (Number.isFinite(db[j]) && db[j] < localMin) localMin = db[j];
    }
    const prominence = v - localMin;
    if (prominence >= minProminenceDb) {
      rawPeaks.push({ time: times[i], level: v, prominence });
    }
  }

  // minSpacingSec 이내에 몰린 피크는 더 강한 쪽만 남김 (Non-maximum suppression)
  const kept: typeof rawPeaks = [];
  for (const peak of rawPeaks) {
    const prev = kept[kept.length - 1];
    if (prev && peak.time - prev.time < minSpacingSec) {
      if (peak.prominence > prev.prominence) {
        kept[kept.length - 1] = peak;
      }
    } else {
      kept.push(peak);
    }
  }

  if (kept.length === 0) return [];
  const maxProm = Math.max(...kept.map((p) => p.prominence), minProminenceDb + 1);

  return kept.map((p) => {
    const norm = Math.min(1, Math.max(0.25, p.prominence / maxProm));
    const strength = Math.round(norm * 20) / 20; // 0.05 단위 스냅
    const kind: AccentKind = norm >= 0.65 ? 'stress_primary' : 'stress_secondary';
    return { time: p.time, kind, strength };
  });
}

/**
 * F0(Hz) 곡선에서 짧은 구간 내 큰 반음 점프를 찾아 진성↔가성 전환부 후보를 생성.
 */
export function detectRegisterBreakCandidates(
  track: PitchTrackData,
  options?: {
    minJumpSemitones?: number;
    maxGapSec?: number;
    minSpacingSec?: number;
  }
): AccentCandidate[] {
  const { times, f0 } = track;
  const n = Math.min(times.length, f0.length);
  if (n < 3) return [];

  const minJumpSemitones = options?.minJumpSemitones ?? 5.0;
  const maxGapSec = options?.maxGapSec ?? 0.08;
  const minSpacingSec = options?.minSpacingSec ?? 0.2;

  const results: AccentCandidate[] = [];
  let prevVoicedIdx = -1;

  for (let i = 0; i < n; i += 1) {
    const hz = f0[i];
    if (!Number.isFinite(hz) || hz <= 0) continue;

    if (prevVoicedIdx >= 0) {
      const dt = times[i] - times[prevVoicedIdx];
      if (dt > 0 && dt <= maxGapSec) {
        const prevHz = f0[prevVoicedIdx];
        const semitones = Math.abs(12 * Math.log2(hz / prevHz));
        // 정확히 1옥타브(11.5~12.5반음) 단일 프레임 튐은 옥타브 에러 가능성이 높아 제외
        const isLikelyOctaveErr = semitones >= 11.4 && semitones <= 12.6 && dt <= 0.025;
        if (semitones >= minJumpSemitones && !isLikelyOctaveErr) {
          const midTime = (times[prevVoicedIdx] + times[i]) / 2;
          const last = results[results.length - 1];
          if (!last || midTime - last.time >= minSpacingSec) {
            const strength = Math.min(1, Math.round((semitones / 10) * 20) / 20);
            results.push({
              time: midTime,
              kind: 'register_break',
              strength: Math.max(0.4, strength)
            });
          }
        }
      }
    }
    prevVoicedIdx = i;
  }

  return results;
}

/**
 * HNR(dB) 및 CPP(dB) 수치를 기반으로 기식/잡음 라벨 추천 힌트를 생성.
 */
export function suggestNoiseFromAcoustics(
  hnrDb: number | null,
  cppDb: number | null
): AcousticNoiseHint | null {
  if (hnrDb === null && cppDb === null) return null;

  const lowHnr = hnrDb !== null && hnrDb < 7.0;
  const midHnr = hnrDb !== null && hnrDb >= 7.0 && hnrDb < 13.0;
  const lowCpp = cppDb !== null && cppDb < 6.5;
  const highCpp = cppDb !== null && cppDb >= 10.5;

  if (lowHnr && lowCpp) {
    return {
      summary: '배음비·CPP 모두 낮음 → 거침/잡음 또는 강한 기식 구간',
      suggestedNoise: 'raspy',
      suggestedBreathiness: 0.8
    };
  }
  if (lowHnr || lowCpp) {
    return {
      summary: '기식 성분 높음 → 숨소리/가성 구간 가능성',
      suggestedNoise: 'breathy',
      suggestedBreathiness: 0.65
    };
  }
  if (midHnr) {
    return {
      summary: '약한 기식 혼합 구간',
      suggestedNoise: 'breathy',
      suggestedBreathiness: 0.35
    };
  }
  if ((hnrDb !== null && hnrDb >= 13.0) || highCpp) {
    return {
      summary: '배음 구조 선명 → 클린 발성',
      suggestedNoise: 'clean',
      suggestedBreathiness: 0.1
    };
  }
  return null;
}
