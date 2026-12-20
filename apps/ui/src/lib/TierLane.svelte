<script lang="ts">
  import BoundaryHandle from './BoundaryHandle.svelte';
  import LabelEditor from './LabelEditor.svelte';
  import { lowerBound, nearestSnap } from './labelTimeline';
  import { clampToOpenTimeRange, type OpenTimeRange } from './openTimeRange';
  import type { IntervalData, PointData, TierInfo } from './types';

  interface EditingState {
    targetId: bigint;
    value: string;
  }

  interface Props {
    tier: TierInfo;
    intervals: IntervalData[];
    points: PointData[];
    viewport: { t0: number; t1: number };
    active: boolean;
    activeIndex: number;
    editing: EditingState | null;
    snapTimes: number[];
    cursorTime: number;
    onActivate: (index: number) => void;
    onEditRequest: (index: number) => void;
    onSelectBoundary: (rightIndex: number) => void;
    onMoveBoundary: (boundaryId: bigint, toTime: number) => void;
    onMovePoint: (pointId: bigint, toTime: number) => void;
    onEditInput: (value: string) => void;
    onEditCommit: (advance?: boolean) => void;
    onEditCancel: () => void;
  }

  let {
    tier,
    intervals,
    points,
    viewport,
    active,
    activeIndex,
    editing,
    snapTimes,
    cursorTime,
    onActivate,
    onEditRequest,
    onSelectBoundary,
    onMoveBoundary,
    onMovePoint,
    onEditInput,
    onEditCommit,
    onEditCancel
  }: Props = $props();

  let laneEl = $state<HTMLDivElement | null>(null);
  let laneWidth = $state(0);
  let draggingBoundary = $state<bigint | null>(null);
  let dragTime = $state(0);
  let boundaryGrabX = 0;
  let boundaryGrabOffset = 0;

  const span = $derived(Math.max(1e-9, viewport.t1 - viewport.t0));
  const first = $derived(tier.kind === 'interval'
    ? lowerBound(intervals, viewport.t0, (row) => row.xmax)
    : lowerBound(points, viewport.t0, (row) => row.time));
  const past = $derived(tier.kind === 'interval'
    ? lowerBound(intervals, viewport.t1, (row) => row.xmin) :
      lowerBound(points, viewport.t1 + Number.EPSILON * Math.max(1, Math.abs(viewport.t1)) * 2, (row) => row.time));
  const dense = $derived(past - first > 600);
  const draggedIndex = $derived(draggingBoundary === null ? -1 :
    intervals.findIndex((row) => row.endBoundary === draggingBoundary));
  const livePoints = $derived.by(() => {
    const start = dense ? Math.max(first, activeIndex - 1) : first;
    const end = dense ? Math.min(past, activeIndex + 2) : past;
    return points.slice(start, end).map((point, offset) => ({ point, index: start + offset }));
  });
  const liveIntervals = $derived.by(() => {
    const start = dense ? Math.max(first, activeIndex - 1) : first;
    const end = dense ? Math.min(past, activeIndex + 2) : past;
    const indices = new Set<number>();
    for (let i = start; i < end; i++) indices.add(i);
    // Keep editing and a captured boundary alive across viewport changes.
    if (active && editing && intervals[activeIndex]?.id === editing.targetId) indices.add(activeIndex);
    if (draggedIndex >= 0) indices.add(draggedIndex);
    return [...indices].sort((a,b)=>a-b).map(index => ({ interval: intervals[index], index }));
  });
  function densePointer(event: PointerEvent) {
    if (!dense || event.target !== event.currentTarget || event.button !== 0 || event.shiftKey) return;
    const time = xToTime(event.clientX);
    const index = tier.kind === 'interval'
      ? lowerBound(intervals, time, (row) => row.xmax)
      : lowerBound(points, time, (row) => row.time);
    const total = tier.kind === 'interval' ? intervals.length : points.length;
    if (!total) return;
    event.stopPropagation();
    onActivate(Math.min(total - 1, index));
  }

  function pct(time: number) {
    return ((time - viewport.t0) / span) * 100;
  }

  function xToTime(clientX: number) {
    const rect = laneEl?.getBoundingClientRect();
    if (!rect || rect.width === 0) return viewport.t0;
    const ratio = (clientX - rect.left) / rect.width;
    return viewport.t0 + ratio * span;
  }

  // Movable range of an interior boundary: strictly between the far edges of the
  // two intervals it separates, so a committed move never collapses an interval.
  function boundaryRange(boundaryId: bigint): OpenTimeRange | null {
    const i = draggingBoundary === boundaryId ? draggedIndex : intervals.findIndex((iv) => iv.endBoundary === boundaryId);
    if (i < 0 || i + 1 >= intervals.length) return null;
    return { lo: intervals[i].xmin, hi: intervals[i + 1].xmax };
  }

  function snap(time: number, range: OpenTimeRange) {
    const rect = laneEl?.getBoundingClientRect();
    const width = rect?.width ?? 1;
    const thresholdT = (6 / Math.max(1, width)) * span;
    return nearestSnap(snapTimes, cursorTime, time, range.lo, range.hi, thresholdT);
  }

  function clampToRange(time: number, range: OpenTimeRange) {
    const width = laneEl?.getBoundingClientRect().width ?? 1;
    return clampToOpenTimeRange(time, range, span / Math.max(1, width) / 10);
  }

  function grab(boundaryId: bigint, clientX: number) {
    const range = boundaryRange(boundaryId);
    if (!range) return;
    const index = intervals.findIndex((iv) => iv.endBoundary === boundaryId);
    dragTime = intervals[index].xmax;
    boundaryGrabX = clientX;
    boundaryGrabOffset = dragTime - xToTime(clientX);
    draggingBoundary = boundaryId;
    onSelectBoundary(index + 1);
  }

  function drag(boundaryId: bigint, clientX: number) {
    const range = boundaryRange(boundaryId);
    if (!range || draggingBoundary !== boundaryId) return;
    dragTime = clampToRange(snap(xToTime(clientX) + boundaryGrabOffset, range), range);
  }

  function release(boundaryId: bigint, clientX: number) {
    const range = boundaryRange(boundaryId);
    draggingBoundary = null;
    if (!range || Math.abs(clientX - boundaryGrabX) < 2) return;
    const to = clampToRange(snap(xToTime(clientX) + boundaryGrabOffset, range), range);
    onMoveBoundary(boundaryId, to);
  }

  function boundaryLeftPct(boundaryId: bigint, fallbackTime: number) {
    if (draggingBoundary === boundaryId) return pct(dragTime);
    return pct(fallbackTime);
  }

  let draggingPoint = $state<bigint | null>(null);
  let dragPointTime = $state(0);
  let pointGrabX = 0;

  // A point stays between its neighbours so a drag never reorders the tier; the
  // outer edges fall back to the visible span. move_point still validates the
  // committed time, so this only keeps the live drag well-behaved.
  function pointRange(index: number): { lo: number; hi: number } {
    const here = points[index].time;
    const lo = index > 0 ? points[index - 1].time : Math.min(viewport.t0, here);
    const hi = index < points.length - 1 ? points[index + 1].time : Math.max(viewport.t1, here);
    return { lo, hi };
  }

  function grabPoint(index: number, clientX: number) {
    const range = pointRange(index);
    draggingPoint = points[index].id;
    dragPointTime = clampToRange(xToTime(clientX), range);
    pointGrabX = clientX;
  }

  function dragPoint(index: number, clientX: number) {
    if (draggingPoint !== points[index].id) return;
    dragPointTime = clampToRange(snap(xToTime(clientX), pointRange(index)), pointRange(index));
  }

  function releasePoint(index: number, clientX: number) {
    if (draggingPoint !== points[index].id) return;
    const range = pointRange(index);
    draggingPoint = null;
    // A press without real movement is a click (select/edit), not a move.
    if (Math.abs(clientX - pointGrabX) < 3) return;
    onMovePoint(points[index].id, clampToRange(snap(xToTime(clientX), range), range));
  }

  function pointLeftPct(pointId: bigint, fallbackTime: number) {
    if (draggingPoint === pointId) return pct(dragPointTime);
    return pct(fallbackTime);
  }
</script>

<div class="lane" class:active data-testid="tier-lane" data-tier-name={tier.name} data-tier-kind={tier.kind}
  data-total-labels={tier.kind === 'interval' ? intervals.length : points.length}
  bind:this={laneEl} bind:clientWidth={laneWidth} role="presentation" onpointerdown={densePointer}>
  {#if dense}<span class="lane-density">{past - first}개 라벨 · 확대해서 경계 보기</span>{/if}
  {#if tier.kind === 'interval'}
    {#each liveIntervals as {interval, index} (interval.id)}
      <div
        class="interval"
        class:selected={active && index === activeIndex}
        data-testid="interval"
        data-label={interval.label}
        data-xmin={interval.xmin.toFixed(9)}
        data-xmax={interval.xmax.toFixed(9)}
        style={`left:${pct(interval.xmin)}%;width:${pct(interval.xmax) - pct(interval.xmin)}%`}
        role="button"
        tabindex="-1"
        onpointerdown={(event) => { event.stopPropagation(); onActivate(index); }}
        ondblclick={() => onEditRequest(index)}
      >
        {#if editing && editing.targetId === interval.id}
          <LabelEditor value={editing.value} onInput={onEditInput} onCommit={onEditCommit} onCancel={onEditCancel} />
        {:else}
          <span class="label">{interval.label}</span>
        {/if}
      </div>
    {/each}
    {#each liveIntervals.filter(({index}) => index < intervals.length - 1) as {interval, index} (interval.endBoundary)}
      <BoundaryHandle
        leftPct={boundaryLeftPct(interval.endBoundary, interval.xmax)}
        active={active}
        compact={(Math.min(interval.xmax - interval.xmin, intervals[index + 1].xmax - intervals[index + 1].xmin) / span) * laneWidth < 28}
        linked={false}
        dragging={draggingBoundary === interval.endBoundary}
        onGrab={(clientX) => grab(interval.endBoundary, clientX)}
        onDrag={(clientX) => drag(interval.endBoundary, clientX)}
        onRelease={(clientX) => release(interval.endBoundary, clientX)}
        onCancel={() => (draggingBoundary = null)}
      />
    {/each}
  {:else}
    {#each livePoints as {point, index} (point.id)}
      <div
        class="point"
        class:selected={active && index === activeIndex}
        class:dragging={draggingPoint === point.id}
        data-testid="point"
        data-label={point.label}
        data-time={point.time.toFixed(6)}
        style={`left:${pointLeftPct(point.id, point.time)}%`}
        role="button"
        tabindex="-1"
        onpointerdown={(event) => {
          onActivate(index);
          if (event.button !== 0) return;
          event.stopPropagation();
          (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
          grabPoint(index, event.clientX);
        }}
        onpointermove={(event) => dragPoint(index, event.clientX)}
        onpointerup={(event) => {
          const el = event.currentTarget as HTMLElement;
          if (el.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId);
          releasePoint(index, event.clientX);
        }}
        ondblclick={() => onEditRequest(index)}
      >
        <span class="point-line"></span>
        {#if editing && editing.targetId === point.id}
          <div class="point-editor">
            <LabelEditor value={editing.value} onInput={onEditInput} onCommit={onEditCommit} onCancel={onEditCancel} />
          </div>
        {:else}
          <span class="point-label">{point.label}</span>
        {/if}
      </div>
    {/each}
  {/if}
</div>

<style>
  .lane {
    position: relative;
    /* Tall enough that the bottom-anchored label band clears the tier chip that
       overlays the top-left corner; at 2.5rem the two touched and an early
       label ghosted behind its chip. */
    height: 3rem;
    border-bottom: 1px solid var(--chrome-strong);
    background: var(--panel);
    overflow: hidden;
    user-select: none;
  }

  .lane-density {
    position: absolute;
    right: 0.5rem;
    bottom: 0.4rem;
    font-size: 0.75rem;
    color: var(--muted);
    pointer-events: none;
  }

  .lane.active {
    background: color-mix(in oklab, var(--accent), var(--panel) 92%);
  }

  .interval {
    position: absolute;
    top: 0;
    bottom: 0;
    display: flex;
    /* Labels sit in the lower half of the lane; the upper band belongs to the
       tier chip, so an early label is never hidden behind it. */
    align-items: flex-end;
    justify-content: center;
    border-right: 1px solid transparent;
    overflow: hidden;
    transition: background var(--t-fast);
  }

  .interval:hover {
    background: color-mix(in oklab, var(--accent), transparent 92%);
  }

  .interval.selected {
    background: color-mix(in oklab, var(--accent), transparent 84%);
    box-shadow: inset 0 0 0 1px var(--accent);
  }

  .interval.selected:hover {
    background: color-mix(in oklab, var(--accent), transparent 84%);
  }

  .label {
    padding: 0 0.3rem 0.3rem;
    font-family: var(--font-ipa);
    font-size: 0.85rem;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    pointer-events: none;
  }

  .point {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    cursor: ew-resize;
    touch-action: none;
  }

  .point-line {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 9px;
    margin-left: -4.5px;
    background: linear-gradient(
      to right,
      transparent calc(50% - 1px),
      var(--accent) calc(50% - 1px),
      var(--accent) calc(50% + 1px),
      transparent calc(50% + 1px)
    );
    cursor: ew-resize;
    touch-action: none;
    transition: background var(--t-fast);
  }

  .point:hover .point-line {
    background: linear-gradient(
      to right,
      transparent calc(50% - 1px),
      var(--accent-strong) calc(50% - 1px),
      var(--accent-strong) calc(50% + 1px),
      transparent calc(50% + 1px)
    );
  }

  .point.dragging .point-line {
    background: linear-gradient(
      to right,
      transparent calc(50% - 1.5px),
      var(--accent-strong) calc(50% - 1.5px),
      var(--accent-strong) calc(50% + 1.5px),
      transparent calc(50% + 1.5px)
    );
  }

  .point.selected .point-line,
  .point.selected:hover .point-line {
    background: linear-gradient(
      to right,
      transparent calc(50% - 1.5px),
      var(--accent-strong) calc(50% - 1.5px),
      var(--accent-strong) calc(50% + 1.5px),
      transparent calc(50% + 1.5px)
    );
  }

  .point-label {
    position: absolute;
    bottom: 0.2rem;
    left: 0.2rem;
    font-family: var(--font-ipa);
    font-size: 0.78rem;
    color: var(--text);
    background: var(--chip-bg);
    padding: 0 0.2rem;
    border-radius: 3px;
    white-space: nowrap;
    pointer-events: none;
  }

  .point-editor {
    position: absolute;
    bottom: 0.15rem;
    left: 0.2rem;
    width: 6rem;
    height: 1.6rem;
  }
</style>
