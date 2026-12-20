<script lang="ts">
  import {
    ACCENT_KINDS,
    NOISE_QUALITIES,
    NON_VERBAL_EVENTS,
    QC_FLAGS,
    RESONANCE_TYPES,
    VOCAL_REGISTERS,
    decodeIntervalLabel,
    decodePointLabel,
    encodeIntervalLabel,
    encodePointLabel,
    type AccentKind,
    type NoiseQuality,
    type NonVerbalEvent,
    type QcFlag,
    type ResonanceType,
    type VocalIntervalAttrs,
    type VocalPointAttrs,
    type VocalRegister
  } from './vocalSchema';
  import { suggestNoiseFromAcoustics } from './vocalAssist';

  interface Props {
    mode: 'interval' | 'point';
    rawLabel: string;
    /** HNR(dB) 등 현재 구간의 음향 보조 참고값 (있으면 표시) */
    hnrDb?: number | null;
    cppDb?: number | null;
    onChange: (nextRawLabel: string) => void;
  }

  let { mode, rawLabel, hnrDb = null, cppDb = null, onChange }: Props = $props();

  let parsedInterval = $derived(decodeIntervalLabel(rawLabel));
  let parsedPoint = $derived(decodePointLabel(rawLabel));
  let acousticHint = $derived(mode === 'interval' ? suggestNoiseFromAcoustics(hnrDb, cppDb) : null);

  const uid = $props.id();
  let group = $state('발성');
  const options = $derived(parsedInterval.attrs);
  const categories = $derived([
    ['발성', VOCAL_REGISTERS.find((v) => v.value === options.register)?.label],
    ['공명', RESONANCE_TYPES.find((v) => v.value === options.resonance)?.label],
    ['잡음', NOISE_QUALITIES.find((v) => v.value === options.noise_quality)?.label],
    ['호흡', NON_VERBAL_EVENTS.find((v) => v.value === options.non_verbal)?.label],
    [
      '품질',
      QC_FLAGS.filter((v) => options.qc_flags.includes(v.value))
        .map((v) => v.label)
        .join(' · ')
    ],
    [
      '강도',
      [options.breathiness, options.resonance_strength].map((n) => n?.toFixed(2) ?? '–').join(' / ')
    ]
  ]);

  function updateInterval(patch: Partial<VocalIntervalAttrs>, nextText?: string) {
    const text = nextText ?? parsedInterval.text;
    const merged: VocalIntervalAttrs = {
      ...parsedInterval.attrs,
      ...patch
    };
    onChange(encodeIntervalLabel(text, merged));
  }

  function toggleRegister(val: VocalRegister) {
    updateInterval({
      register: parsedInterval.attrs.register === val ? undefined : val
    });
  }

  function toggleResonance(val: ResonanceType) {
    updateInterval({
      resonance: parsedInterval.attrs.resonance === val ? undefined : val
    });
  }

  function toggleNoise(val: NoiseQuality) {
    updateInterval({
      noise_quality: parsedInterval.attrs.noise_quality === val ? undefined : val
    });
  }

  function toggleNonVerbal(val: NonVerbalEvent) {
    updateInterval({
      non_verbal: parsedInterval.attrs.non_verbal === val ? undefined : val
    });
  }

  function toggleQc(flag: QcFlag) {
    const current = parsedInterval.attrs.qc_flags;
    const exists = current.includes(flag);
    const next = exists ? current.filter((f) => f !== flag) : [...current, flag];
    updateInterval({ qc_flags: next });
  }

  function updatePoint(patch: Partial<VocalPointAttrs>, nextLabel?: string) {
    const label = nextLabel ?? parsedPoint.label;
    const merged: VocalPointAttrs = {
      ...parsedPoint.attrs,
      ...patch
    };
    onChange(encodePointLabel(label, merged));
  }
</script>

<section class="vocal-inspector" aria-label="보컬 라벨 속성 편집">
  <header class="vi-head">
    <span class="vi-title"
      >{mode === 'interval' ? '구간 발성·공명 라벨' : '포인트 랩·강세 라벨'}</span
    >
    {#if hnrDb !== null || cppDb !== null}
      <span class="vi-acoustic">
        {#if hnrDb !== null}HNR {hnrDb.toFixed(1)} dB{/if}
        {#if hnrDb !== null && cppDb !== null}
          ·
        {/if}
        {#if cppDb !== null}CPP {cppDb.toFixed(1)} dB{/if}
      </span>
    {/if}
  </header>

  {#if mode === 'interval'}
    <div class="vi-field">
      <label class="vi-label" for={uid + '-text'}>가사 / 음소 텍스트</label>
      <input
        id={uid + '-text'}
        type="text"
        value={parsedInterval.text}
        oninput={(e) => updateInterval({}, (e.currentTarget as HTMLInputElement).value)}
        placeholder="예: 사 / s a"
      />
    </div>

    {#if acousticHint}
      <div class="vi-hint">
        <span class="vi-hint-text">{acousticHint.summary}</span>
        <button
          type="button"
          class="vi-hint-apply"
          onclick={() =>
            updateInterval({
              noise_quality: acousticHint.suggestedNoise,
              breathiness: acousticHint.suggestedBreathiness
            })}
        >
          추천 적용
        </button>
      </div>
    {/if}

    <div class="tag-nav" aria-label="태그 분류">
      {#each categories as [category, value]}
        <button type="button" aria-pressed={group === category} onclick={() => (group = category!)}>
          {category}<strong class:empty={!value}>{value || '미지정'}</strong>
        </button>
      {/each}
    </div>
    {#if group === '발성'}
      <div class="vi-group">
        <span class="vi-label">발성 모드 (Register)</span>
        <div class="chip-grid">
          {#each VOCAL_REGISTERS as opt}
            <button
              type="button"
              class="chip"
              class:active={parsedInterval.attrs.register === opt.value}
              onclick={() => toggleRegister(opt.value)}
            >
              <span class="key">{opt.shortcut}</span>{opt.label}
            </button>
          {/each}
        </div>
      </div>
    {:else if group === '공명'}
      <div class="vi-group">
        <span class="vi-label">공명 위치 (Resonance)</span>
        <div class="chip-grid">
          {#each RESONANCE_TYPES as opt}
            <button
              type="button"
              class="chip"
              class:active={parsedInterval.attrs.resonance === opt.value}
              onclick={() => toggleResonance(opt.value)}
            >
              {opt.label}
            </button>
          {/each}
        </div>
      </div>
    {:else if group === '잡음'}
      <div class="vi-group">
        <span class="vi-label">잡음 / 기식 (Noise)</span>
        <div class="chip-grid">
          {#each NOISE_QUALITIES as opt}
            <button
              type="button"
              class="chip"
              class:active={parsedInterval.attrs.noise_quality === opt.value}
              onclick={() => toggleNoise(opt.value)}
            >
              {opt.label}
            </button>
          {/each}
        </div>
      </div>
    {:else if group === '강도'}
      <div class="vi-sliders">
        <label class="slider-row">
          <span>기식/잡음 강도</span>
          <span class="num">{(parsedInterval.attrs.breathiness ?? 0).toFixed(2)}</span>
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={parsedInterval.attrs.breathiness ?? 0}
            oninput={(e) =>
              updateInterval({ breathiness: Number((e.currentTarget as HTMLInputElement).value) })}
          />
        </label>

        <label class="slider-row">
          <span>공명 강도</span>
          <span class="num">{(parsedInterval.attrs.resonance_strength ?? 0).toFixed(2)}</span>
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={parsedInterval.attrs.resonance_strength ?? 0}
            oninput={(e) =>
              updateInterval({
                resonance_strength: Number((e.currentTarget as HTMLInputElement).value)
              })}
          />
        </label>
      </div>
    {:else if group === '호흡'}
      <div class="vi-group">
        <span class="vi-label">호흡 / 비음성</span>
        <div class="chip-grid">
          {#each NON_VERBAL_EVENTS as opt}
            <button
              type="button"
              class="chip"
              class:active={parsedInterval.attrs.non_verbal === opt.value}
              onclick={() => toggleNonVerbal(opt.value)}
            >
              {opt.label}
            </button>
          {/each}
        </div>
      </div>
    {:else if group === '품질'}
      <div class="vi-group">
        <span class="vi-label">품질 검수 (QC)</span>
        <div class="chip-grid">
          {#each QC_FLAGS as opt}
            <button
              type="button"
              class="chip"
              class:active={parsedInterval.attrs.qc_flags.includes(opt.value)}
              class:warn={opt.value !== 'ok' && parsedInterval.attrs.qc_flags.includes(opt.value)}
              onclick={() => toggleQc(opt.value)}
            >
              {opt.label}
            </button>
          {/each}
        </div>
      </div>
    {/if}
  {:else}
    <div class="vi-field">
      <label class="vi-label" for={uid + '-pt'}>포인트 메모</label>
      <input
        id={uid + '-pt'}
        type="text"
        value={parsedPoint.label}
        oninput={(e) => updatePoint({}, (e.currentTarget as HTMLInputElement).value)}
        placeholder="예: 1마디 첫 강세"
      />
    </div>

    <div class="vi-group">
      <span class="vi-label">강세 / 리듬 이벤트</span>
      <div class="chip-grid">
        {#each ACCENT_KINDS as opt}
          <button
            type="button"
            class="chip"
            class:active={parsedPoint.attrs.kind === opt.value}
            onclick={() => updatePoint({ kind: opt.value as AccentKind })}
          >
            <span class="key">{opt.shortcut}</span>{opt.label}
          </button>
        {/each}
      </div>
    </div>

    <div class="vi-sliders">
      <label class="slider-row">
        <span>강세 세기</span>
        <span class="num">{parsedPoint.attrs.strength.toFixed(2)}</span>
        <input
          type="range"
          min="0"
          max="1"
          step="0.05"
          value={parsedPoint.attrs.strength}
          oninput={(e) =>
            updatePoint({ strength: Number((e.currentTarget as HTMLInputElement).value) })}
        />
      </label>
    </div>
  {/if}
</section>

<style>
  .tag-nav {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.3rem;
  }
  .tag-nav button {
    cursor: pointer;
    text-align: left;
    padding: 0.32rem 0.42rem;
    color: var(--muted);
    font: inherit;
    font-size: 0.7rem;
    border: 1px solid var(--chrome-strong);
    background: var(--panel);
    border-radius: var(--radius-sm);
  }
  .tag-nav strong {
    display: block;
    color: var(--text);
    font-size: 0.76rem;
    margin-top: 0.1rem;
    overflow-wrap: anywhere;
  }
  .tag-nav strong.empty {
    font-weight: 400;
    color: var(--muted);
  }
  .tag-nav button[aria-pressed='true'] {
    border-color: var(--accent);
    color: var(--accent);
    background: var(--accent-tint);
  }
  .vi-hint {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem;
    padding: 0.35rem 0.45rem;
    border: 1px dashed var(--chrome-strong);
    border-radius: var(--radius-sm);
    background: color-mix(in oklab, var(--accent) 8%, var(--panel-soft));
    font-size: 0.72rem;
  }

  .vi-hint-text {
    color: var(--text);
    line-height: 1.3;
  }

  .vi-hint-apply {
    flex-shrink: 0;
    padding: 0.16rem 0.45rem;
    border: 1px solid var(--accent);
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--accent);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }

  .vi-hint-apply:hover {
    background: color-mix(in oklab, var(--accent) 16%, transparent);
  }

  .vocal-inspector {
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
    padding: 0.65rem;
    border-top: 1px solid var(--chrome-strong);
    color: var(--text);
    font-size: 0.78rem;
  }

  .vi-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem;
  }

  .vi-title {
    font-weight: 600;
  }

  .vi-acoustic {
    color: var(--muted);
    font-size: 0.72rem;
    font-variant-numeric: tabular-nums;
  }

  .vi-group,
  .vi-field {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }

  .vi-label {
    color: var(--muted);
    font-size: 0.72rem;
    font-weight: 500;
  }

  input[type='text'] {
    width: 100%;
    min-height: 1.9rem;
    padding: 0.28rem 0.45rem;
    border: 1px solid var(--chrome-strong);
    border-radius: var(--radius-sm);
    background: var(--panel-soft);
    color: var(--text);
    font: inherit;
  }

  input[type='text']:focus {
    outline: none;
    border-color: var(--accent);
    box-shadow: 0 0 0 3px color-mix(in oklab, var(--accent) 20%, transparent);
  }

  .chip-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
  }

  .chip {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.2rem 0.48rem;
    border: 1px solid var(--chrome-strong);
    border-radius: 999px;
    background: var(--panel-soft);
    color: var(--text);
    font: inherit;
    font-size: 0.74rem;
    cursor: pointer;
    transition:
      border-color var(--t-fast),
      background var(--t-fast);
  }

  .chip .key {
    color: var(--muted);
    font-size: 0.68rem;
    font-variant-numeric: tabular-nums;
  }

  .chip.active {
    border-color: var(--accent);
    background: color-mix(in oklab, var(--accent) 20%, var(--panel-soft));
    font-weight: 600;
  }

  .chip.warn {
    border-color: var(--warn);
    background: color-mix(in oklab, var(--warn) 22%, var(--panel-soft));
    color: var(--warn);
  }

  .vi-sliders {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .slider-row {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 0.2rem 0.5rem;
    align-items: center;
  }

  .slider-row input[type='range'] {
    grid-column: 1 / -1;
    width: 100%;
    accent-color: var(--accent);
  }

  .num {
    color: var(--muted);
    font-variant-numeric: tabular-nums;
    font-size: 0.72rem;
  }
</style>
