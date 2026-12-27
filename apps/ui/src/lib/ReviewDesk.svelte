<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { LABEL_LAYERS, isLabelLayer, TIME_EPS, type LabelLayer } from './labelLayers';
  import { trainingPreflight } from './vocalExport';
  import type { Selection, AudioInfo, CoreClientLike, OverlayParams } from './types';
  import { commandShortcut, getCommandRegistry } from './commands.svelte';
  import { chordLabel, getKeyBindings, KEYMAP_COMMANDS, type Chord, type KeyScope } from './keybindings.svelte';
  import { useLanguage } from './language';
  import VocalInspector from './VocalInspector.svelte';
  import {
    appendReviews,
    counts,
    draftKey,
    checkLabel,
    checkApproval,
    approvedRecord,
    finalRecord,
    labelContext,
    reviewEvidence,
    proposal,
    scan,
    titleFor,
    markText,
    type ReviewFocus,
    type ReviewLabelSelection,
    type ReviewMark,
    type ReviewMessage,
    type Decision,
    type Draft,
    type Review,
    type Scope
  } from './review';

  interface Props {
    client: CoreClientLike;
    audio: AudioInfo;
    annotationId: bigint;
    params: OverlayParams;
    fileName: string;
    storageKey: string;
    opened?: boolean;
    cursorTime: number;
    selection: Selection | null;
    activeLabel: ReviewLabelSelection | null;
    onFocus: (focus: ReviewFocus | null) => void;
    onRecall: (mark: ReviewMark) => void;
    play: (a: number, b: number) => void;
  }
  let {
    client,
    audio,
    annotationId,
    params,
    fileName,
    storageKey,
    play,
    opened = $bindable(false),
    cursorTime,
    selection,
    activeLabel,
    onFocus,
    onRecall
  }: Props = $props();
  const labels = { pending: '미확인', deferred: '보류', approved: '승인', rejected: '반려' };
  const states = Object.keys(labels) as Decision[];
  let rows = $state<Review[]>([]);
  let active = $state('');
  let requestedId = $state('');
  const request = $derived(
    rows.find((r) => r.id === requestedId && (r.status === 'pending' || r.status === 'deferred'))
  );
  let filter = $state<Decision>('pending');

  let busy = $state(false);
  let problem = $state('');
  let info = $state('');
  let locked = $state(false);
  let socket = $state<WebSocket | null>(null);
  let connection = $state<'off' | 'waiting' | 'on'>('off');
  let session = '';
  let alive = true;
  let page = $state(0);
  const count = $derived(counts(rows));
  const remaining = $derived(count.pending + count.deferred);
  const total = $derived(rows.length);
  const decided = $derived(count.approved + count.rejected);
  const approvalRate = $derived(decided ? Math.round((count.approved / decided) * 100) : null);
  const progressPct = $derived(total ? Math.round((decided / total) * 100) : 0);
  const training = $derived(trainingPreflight(approvedRecord(rows, fileName, audio.duration), remaining === 0));
  let trainingOpen = $state(false);
  function saveTraining() {
    if (!training.csv) return;
    try {
      if (localStorage.getItem(key) !== last) throw Error('검수 기록이 변경됐습니다. 새로고침하세요.');
      const uri = URL.createObjectURL(new Blob([training.csv], {type:'text/csv;charset=utf-8'}));
      const anchor = document.createElement('a');
      anchor.href = uri;
      anchor.download = 'transcriptions.csv';
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(uri), 1000);
    } catch (error) { problem = String(error); }
  }
  const visible = $derived(rows.filter((r) => r.status === filter));
  const current = $derived(visible.find((r) => r.id === active) ?? visible[0]);
  const queuedQuestion = $derived(
    request && request.id !== current?.id
      ? request
      : rows.find((r) => r.id !== current?.id && r.status === 'pending' && !!r.question)
  );
  let editId = $state('');
  let timingId = $state('');
  const editingTags = $derived(!!current && editId === current.id);
  const size = 12;
  const position = $derived(current ? visible.findIndex((r) => r.id === current.id) : -1);
  let panel = $state<'tags' | 'chat' | 'list'>('chat');
  let messages = $state<ReviewMessage[]>([]);
  let drafts = $state<Record<string, { text: string; mark?: ReviewMark }>>({});
  const thread = $derived(current?.id ?? 'clip');
  const draft = $derived(drafts[thread] ?? { text: '' });
  let scroll = $state<HTMLDivElement>();
  let unread = $state(0);
  const controls = getCommandRegistry();
  const keys = getKeyBindings();
  const { t } = useLanguage();
  const viewActions = new Set([
    'playPause', 'playWindow', 'playSelection', 'fitFile', 'zoomToSelection',
    'zoomIn', 'zoomOut', 'zoomFrequency', 'toggleInspector', 'toggleWaveform',
    'toggleRecordingsRail', 'resetVerticalScale', 'clearSelection', 'togglePitchTrack', 'toggleAnalysisTracks',
    'toggleFormantTrack', 'toggleIntensityTrack', 'toggleHarmonicityTrack', 'toggleCppTrack',
    'voiceReport', 'measureIntervals', 'nextInterval', 'previousInterval', 'editLabel',
    'playbackRate1', 'playbackRate0.75', 'playbackRate0.5', 'playbackRate0.25'
  ]);
  const editActions = new Set([
    'insertBoundary', 'insertBoundaryAllTiers', 'removeBoundary', 'snapBoundaryZero',
    'nudgeBoundaryEarlier', 'nudgeBoundaryLater', 'addIntervalTier', 'addPointTier', 'undo', 'redo'
  ]);
  const fixedShortcuts = [
    { keys: '1–9', scope: 'tierpane', action: '티어 전환' },
    { keys: 'Alt+1–9', scope: 'tierpane', action: '발성·강세 빠른 태그' },
    { keys: '← / →', scope: 'tierpane', action: '경계 한 화면 픽셀 이동' },
    { keys: 'Alt+← / →', scope: 'tierpane', action: '경계 한 샘플 이동' },
    { keys: '문자 입력', scope: 'tierpane', action: '선택한 라벨 편집 시작' },
    { keys: 'Shift+드래그 / Shift+휠', scope: 'editor', action: '시간축 좌우 이동' },
    { keys: '휠 / Ctrl·Cmd+휠', scope: 'editor', action: '시간축 확대·축소' },
    { keys: 'Alt+휠', scope: 'editor', action: '세로축 확대·축소' },
    { keys: 'Ctrl·Cmd +/−/0', scope: 'global', action: '화면 글자와 UI 크기 (웹)' },
    { keys: 'R', scope: 'global', action: '녹음 시작·정지 (웹, 지원되는 경우)' }
  ];
  type ControlRequest = {
    id: string; action: string; title: string; context: string;
    status: 'pending' | 'running' | 'dispatched' | 'declined' | 'expired' | 'failed';
  };
  let controlRequest = $state<ControlRequest | null>(null);
  function controlContext(action: string) {
    if (!editActions.has(action) && action !== 'editLabel') return '';
    // A time- or label-sensitive approval is for the location the person saw.
    const label = activeLabel;
    const target = label && [label.kind, label.tierName, label.label, label.start, label.end];
    return JSON.stringify([target, selection?.t0, selection?.t1,
      ['insertBoundary', 'insertBoundaryAllTiers'].includes(action) ? cursorTime : null]);
  }
  function controlInfo() {
    return {
      key_mode: keys?.mode ?? null,
      controls: (controls?.commands ?? []).map((command) => {
        const mapped = KEYMAP_COMMANDS.find((item) => item.id === command.id);
        const chordRepr = mapped ? keys?.chordsFor(command.id) ?? [] : [];
        const fallback = commandShortcut(command);
        return {
          id: command.id, title: $t(command.title), group: command.group, scope: mapped?.scope ?? null,
          keys: mapped ? chordRepr.map(chordLabel) : fallback ? [fallback] : [],
          chords: chordRepr,
          available: command.enabled?.() ?? true,
          ai: editActions.has(command.id) || viewActions.has(command.id) ? 'approval_required' : 'human_only'
        };
      }),
      fixed_shortcuts: fixedShortcuts,
      last_request: controlRequest ? {
        id: controlRequest.id, action: controlRequest.action, status: controlRequest.status
      } : null
    };
  }
  async function decideControl(approve: boolean) {
    const pending = controlRequest;
    if (!pending || pending.status !== 'pending') return;
    if (!approve) { controlRequest = { ...pending, status: 'declined' }; return; }
    const command = controls?.find(pending.action);
    if (!session || !command || command.enabled?.() === false ||
        pending.context !== controlContext(pending.action)) {
      controlRequest = { ...pending, status: 'expired' };
      return;
    }
    controlRequest = { ...pending, status: 'running' };
    try {
      await controls?.run(pending.action);
      if (controlRequest?.id === pending.id) controlRequest = { ...pending, status: 'dispatched' };
    } catch {
      if (controlRequest?.id === pending.id) controlRequest = { ...pending, status: 'failed' };
    }
  }
  const waiting = new Set<() => void>();
  const prompt = $derived(
    current?.question ||
      (current?.source === 'MCP'
        ? current.reason
        : current?.kind === 'point'
          ? titleFor(current) + ' 표시가 이 시점에 맞나요?'
          : '가사와 발성, 잡음을 확인해 주세요.')
  );
  $effect(() => {
    const r = opened ? current : undefined;
    const focus = r
      ? { id: r.id, kind: r.kind, start: r.start, end: r.end, title: titleFor(r), prompt }
      : null;
    untrack(() => onFocus(focus));
  });
  function updateDraft(patch: Partial<{ text: string; mark: ReviewMark | undefined }>) {
    drafts[thread] = { ...draft, ...patch };
  }
  function labelMark(label: ReviewLabelSelection): ReviewMark {
    return label.kind === 'point'
      ? { type: 'point', time_sec: label.start }
      : { type: 'range', start_sec: label.start, end_sec: label.end };
  }
  function attachLabel(label: ReviewLabelSelection) {
    // Prepare the question without publishing it or overwriting the user's draft.
    const text = draft.text.trim() ? draft.text
      : `[${label.tierName}] ${label.label || '빈 라벨'}: 이 라벨과 경계를 확인해 주세요.`.slice(0, 1000);
    updateDraft({ text, mark: labelMark(label) });
  }
  function queueSourceLabel(label: ReviewLabelSelection) {
    if (!label.label.trim()) return;
    const layer = isLabelLayer(label.tierName) && LABEL_LAYERS[label.tierName].kind === label.kind
      ? label.tierName : undefined;
    const origin: Draft = { start: label.start, end: label.end, kind: label.kind,
      layer, raw: label.label, source: '원본 티어', reason: label.tierName + '에서 복사' };
    add([origin]);
    const existing = rows.find(row => draftKey(row) === draftKey(origin));
    if (existing) { show(existing); panel = 'tags'; }
  }
  function listenLabel(label: ReviewLabelSelection) {
    if (label.kind === 'point') {
      play(Math.max(0, label.start - 0.15), Math.min(audio.duration, label.start + 0.15));
    } else {
      play(label.start, label.end);
    }
  }
  function attachSelection() {
    if (!selection) return;
    const { t0, t1, f0, f1, mode } = selection;
    if (t1 <= t0 || (mode === 'box' && f1 <= f0)) {
      problem = '영역을 조금 더 넓게 드래그하세요.';
      return;
    }
    updateDraft({
      mark:
        mode === 'time'
          ? { type: 'range', start_sec: t0, end_sec: t1 }
          : { type: 'box', start_sec: t0, end_sec: t1, low_hz: f0, high_hz: f1 }
    });
  }
  async function openChat() {
    panel = 'chat';
    unread = 0;
    await tick();
    if (scroll) scroll.scrollTop = scroll.scrollHeight;
  }
  function sendMessage() {
    if (!draft.text.trim() && !draft.mark) return;
    try {
      const msg: ReviewMessage = {
        id: crypto.randomUUID(),
        author: 'human',
        itemId: current?.id,
        text: draft.text.trim() || '표시한 위치를 확인해 주세요.',
        at: new Date().toISOString(),
        question: current?.question,
        mark: draft.mark
      };
      save(rows, [...messages, msg]);
      delete drafts[thread];
      void openChat();
    } catch (e) {
      problem = String(e);
    }
  }
  function reveal(msg: ReviewMessage) {
    const target = rows.find((r) => r.id === msg.itemId);
    if (target) show(target);
    if (msg.mark) void tick().then(() => onRecall(msg.mark!));
  }
  function wake() {
    for (const finish of [...waiting]) finish();
  }
  async function inbox(after: number, seconds: number) {
    const token = session;
    if (after > messages.length) throw Error('Invalid cursor');
    if (after === messages.length && seconds > 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(finish, seconds * 1000);
        function finish() {
          clearTimeout(timer);
          waiting.delete(finish);
          resolve();
        }
        waiting.add(finish);
      });
    }
    if (session !== token) throw Error('Stale session');
    const entries = messages.slice(after, after + 30);
    return {
      messages: entries,
      after: after + entries.length,
      more: after + entries.length < messages.length
    };
  }
  const key = $derived('phonia:review:v1:' + storageKey);
  let last: string | null = null;

  onMount(() => {
    try {
      last = localStorage.getItem(key);
      if (last) {
        const data = JSON.parse(last);
        const saved = Array.isArray(data) ? data : data.items;
        if (!Array.isArray(data)) {
          if (data.version !== 2 || !Array.isArray(data.messages)) throw Error();
          messages = data.messages;
        }
        if (
          !Array.isArray(saved) ||
          !saved.every(
            (r) =>
              r &&
              typeof r.id === 'string' &&
              Object.hasOwn(labels, r.status) &&
              typeof r.edited === 'string'
          )
        )
          throw Error();
        rows = saved;
        if (rows.length && !count.pending) filter = count.deferred ? 'deferred' : 'approved';
        // Agent proposals are the main workflow: surface the desk on load
        // whenever undecided proposals are waiting.
        if (count.pending + count.deferred > 0) opened = true;
      }
    } catch {
      locked = true;
      problem = '검수 기록을 읽지 못해 저장을 중지했습니다.';
    }
    return () => {
      alive = false;
      disconnect();
    };
  });

  function save(next: Review[], log: ReviewMessage[] = messages) {
    if (!alive || locked) throw Error('저장할 수 없습니다. 화면을 다시 여세요.');
    if (localStorage.getItem(key) !== last) {
      locked = true;
      throw Error('다른 탭에서 검수 기록이 변경됐습니다. 새로고침하세요.');
    }
    const json = JSON.stringify({ version: 2, items: next, messages: log });
    localStorage.setItem(key, json);
    last = json;
    rows = next;
    const changed = log.length !== messages.length;
    messages = log;
    if (changed) wake();
    problem = '';
  }

  function taskTime(row: Review) {
    return row.kind === 'point'
      ? row.start.toFixed(3) + '초'
      : row.start.toFixed(3) + '–' + row.end.toFixed(3) + '초';
  }
  function locateTask(row: Review) {
    onRecall(row.kind === 'point'
      ? { type: 'point', time_sec: row.start }
      : { type: 'range', start_sec: row.start, end_sec: row.end });
  }
  function show(row: Review) {
    if (row.id !== current?.id) editId = '';
    if (requestedId === row.id) requestedId = '';
    filter = row.status;
    active = row.id;
    page = Math.max(0, Math.floor(visible.findIndex((v) => v.id === row.id) / size));
    opened = true;
  }
  function switchFilter(status: Decision) {
    editId = '';
    panel = 'tags';
    filter = status;
    page = 0;
    active = '';
  }
  function add(items: Draft[]) {
    const next = appendReviews(rows, items);
    const added = next.length - rows.length;
    if (added) {
      const ids = new Set(rows.map((r) => r.id));
      const first = next.find((r) => !ids.has(r.id))!;
      const preserve = opened ? current : undefined;
      save(next);
      show(preserve ?? first);
    }
    info = added ? '새 검수 항목 ' + added + '건' : '추가할 새 항목이 없습니다.';
    return added;
  }
  async function run(scope: Scope) {
    if (busy) throw Error('분석이 진행 중입니다.');
    busy = true;
    info = '음향과 라벨을 분석하고 있습니다.';
    try {
      const result = await scan(client, audio, annotationId, params, scope);
      if (!alive) throw Error('녹음이 바뀌어 분석을 취소했습니다.');
      return add(result);
    } finally {
      busy = false;
    }
  }
  export async function start(scope: Scope) {
    opened = true;
    try {
      await run(scope);
    } catch (e) {
      problem = String(e);
      info = '';
    }
  }

  function change(patch: Partial<Pick<Review, 'edited' | 'note' | 'layer'>>) {
    if (!current || current.status === 'approved' || current.status === 'rejected') return;
    try {
      save(rows.map((r) => (r.id === current?.id ? { ...r, ...patch, reviewerEdited: true } : r)));
    } catch (e) {
      problem = String(e);
    }
  }
  function changeTiming(row: Review, edge: 'start' | 'end', input: HTMLInputElement) {
    if (row.id !== current?.id || (row.status !== 'pending' && row.status !== 'deferred')) return;
    const value = input.valueAsNumber;
    const start = row.kind === 'point' || edge === 'start' ? value : row.start;
    const end = row.kind === 'point' || edge === 'end' ? value : row.end;
    if (!Number.isFinite(value) || start < 0 || end > audio.duration ||
        (row.kind === 'interval' && end - start <= TIME_EPS)) {
      input.value = row[edge].toFixed(6);
      problem = '시작과 끝은 녹음 안에 있어야 하고 구간이 뒤집히면 안 됩니다.';
      return;
    }
    if (start === row.start && end === row.end) return;
    try {
      const { start: a, end: b, raw, reason, kind, layer } = row;
      const changed = { ...row, start, end, reviewerEdited: true, revision: (row.revision ?? 0) + 1,
        draftOrigin: row.draftOrigin ?? { start:a, end:b, raw, reason, kind, layer } };
      save(rows.map(r => r.id === row.id ? changed : r).sort((x,y) => x.start - y.start || x.end - y.end));
      problem = '';
    } catch (error) { problem = String(error); }
  }
  function decide(status: Decision) {
    const row = current;
    if (!row) return;
    try {
      if (status === 'approved') checkApproval(rows, row, audio.duration);
      const index = visible.indexOf(row);
      const changed = { ...row, status, reviewedAt: new Date().toISOString() };
      const event: ReviewMessage = {
        author: 'human',
        id: crypto.randomUUID(),
        itemId: row.id,
        at: changed.reviewedAt,
        decision: status,
        text: labels[status] + (row.note ? ' · ' + row.note : '')
      };
      save(
        rows.map((r) => (r.id === row.id ? changed : r)),
        [...messages, event]
      );
      panel = 'tags';
      info = labels[status] + ' 처리했습니다.';
      if (status === 'pending') {
        show(changed);
        return;
      }
      const next =
        visible[index] ??
        visible[0] ??
        rows.find((r) => r.status === 'pending') ??
        rows.find((r) => r.status === 'deferred');
      if (next) show(next);
      else switchFilter('pending');
    } catch (e) {
      problem = String(e);
    }
  }
  // Keyboard-first review: A approve, X reject, D defer, J/K next/previous,
  // L listen. These letters are unbound in both key modes (editor uses
  // Space/0/F/I/W/E/Escape, tier pane uses S/M/Enter/Tab), and the handler
  // ignores typing contexts and modified chords.
  function reviewKeys(event: KeyboardEvent) {
    if (!opened || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' || target.isContentEditable)) return;
    if (!current || locked) return;
    const needsReview = current.status === 'pending' || current.status === 'deferred';
    switch (event.key.toLowerCase()) {
      case 'a': if (needsReview) { event.preventDefault(); decide('approved'); } break;
      case 'x': if (needsReview) { event.preventDefault(); decide('rejected'); } break;
      case 'd': if (needsReview) { event.preventDefault(); decide('deferred'); } break;
      case 'j':
        if (position < visible.length - 1) { event.preventDefault(); show(visible[position + 1]); }
        break;
      case 'k':
        if (position > 0) { event.preventDefault(); show(visible[position - 1]); }
        break;
      case 'l': event.preventDefault(); listen(current); break;
    }
  }

  function listen(r: Pick<Review, 'kind' | 'start' | 'end'>) {
    const pad = r.kind === 'point' ? 0.4 : 0;
    play(Math.max(0, r.start - pad), Math.min(audio.duration, r.end + pad));
  }
  function download(approved: boolean) {
    try {
      if (approved && localStorage.getItem(key) !== last)
        throw Error('검수 기록이 변경됐습니다. 새로고침하세요.');
      const data = approved
        ? finalRecord(rows, fileName, audio.duration)
        : {
            version: 2,
            messages,
            file: fileName,
            duration: audio.duration,
            counts: count,
            items: rows
          };
      const href = URL.createObjectURL(
        new Blob([JSON.stringify(data) + '\n'], {
          type: approved ? 'application/x-ndjson' : 'application/json'
        })
      );
      const a = document.createElement('a');
      a.href = href;
      a.download =
        fileName.replace(/\.[^/.]+$/, '') + (approved ? '.approved.vocal.jsonl' : '.review.json');
      a.click();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch (e) {
      problem = String(e);
    }
  }

  function selectedMark(): ReviewMark | null {
    if (!selection || selection.t1 <= selection.t0) return null;
    const { t0, t1, f0, f1, mode } = selection;
    if (mode === 'time') return { type: 'range', start_sec: t0, end_sec: t1 };
    return f1 > f0 ? { type: 'box', start_sec: t0, end_sec: t1, low_hz: f0, high_hz: f1 } : null;
  }

  function canRevise(row: Review) {
    return row.source === 'MCP' && row.status === 'pending' && !row.reviewerEdited &&
      !row.reviewedAt && !row.question && !row.note && row.edited === row.raw &&
      !messages.some((msg) => msg.itemId === row.id && msg.author === 'human');
  }

  // The model can submit and discuss drafts. There is no decision RPC.
  async function handle(method: string, args: Record<string, unknown>) {
    if (method === 'review_status')
      return {
        connected: true,
        clip: session,
        duration_sec: audio.duration,
        cursor_sec: cursorTime,
        selection: selectedMark(),
        activeId: opened ? current?.id : undefined,
        messageCount: messages.length,
        counts: count,
        remaining,
        ready: remaining === 0 && count.approved > 0
      };
    if (!session || args.clip !== session) throw Error('Stale session');
    if (method === 'label_preflight') {
      return { layers: LABEL_LAYERS, ready_for_diffsinger: training.ready,
        approved_phone_count: training.phone_count, issues: training.issues.slice(0, 100),
        issues_total: training.issues.length, unreviewed: remaining,
        export_requires_human: true, alignment_is_not_generated: true };
    }
    if (method === 'editor_controls') return controlInfo();
    if (method === 'editor_request_control') {
      const shortcut = args.shortcut as (Chord & { scope: KeyScope }) | undefined;
      const action = typeof args.action === 'string' ? args.action
        : shortcut ? keys?.commandForChord(shortcut.scope, shortcut) : undefined;
      if (!action || (!editActions.has(action) && !viewActions.has(action)))
        throw Error('Unknown shortcut or human-only control.');
      const command = controls?.find(action);
      if (!command || command.enabled?.() === false) throw Error('Control unavailable in this editor state.');
      if (controlRequest?.status === 'pending' || controlRequest?.status === 'running')
        throw Error('One control request at a time. Check editor_controls.');
      controlRequest = {
        id: crypto.randomUUID(), action, title: $t(command.title),
        status: 'pending', context: controlContext(action)
      };
      if (!opened) unread++;
      return { id: controlRequest.id, action, status: 'pending' };
    }
    if (method === 'review_note') {
      const row = typeof args.item_id === 'string' ? rows.find((r) => r.id === args.item_id) : undefined;
      if (args.item_id && !row) throw Error('Unknown review item');
      if (typeof args.text !== 'string' || !args.text.trim()) throw Error('Blank opinion');
      const note: ReviewMessage = {
        id: crypto.randomUUID(), author: 'ai', opinion: true, at: new Date().toISOString(),
        text: args.text.slice(0, 1000), itemId: row?.id,
        mark: row ? row.kind === 'point' ? { type: 'point', time_sec: row.start }
          : { type: 'range', start_sec: row.start, end_sec: row.end } : undefined
      };
      save(rows, [...messages, note]);
      if (opened && panel === 'chat') void openChat();
      else unread++;
      return { id: note.id, delivered: true };
    }
    if (method === 'review_messages') return inbox(Number(args.after), Number(args.wait_seconds));
    if (method === 'review_reply') {
      const source = messages.find((m) => m.author === 'human' && m.id === args.reply_to);
      if (!source || typeof args.text !== 'string' || !args.text.trim())
        throw Error('Unknown human message or blank reply');
      const reply: ReviewMessage = {
        id: crypto.randomUUID(),
        author: 'ai',
        at: new Date().toISOString(),
        text: args.text.slice(0, 1000),
        replyTo: source.id,
        itemId: source.itemId,
        mark: source.mark
      };
      save(rows, [...messages, reply]);
      if (opened && panel === 'chat') void openChat();
      else unread++;
      return { id: reply.id, delivered: true };
    }
    if (method === 'review_scan') {
      if (!['all', 'rap', 'tiers', 'breaks'].includes(String(args.scope)))
        throw Error('Unknown scan');
      return { added: await run(args.scope as Scope), counts: counts(rows) };
    }
    if (method === 'review_list') {
      const list = rows.filter((r) => args.status === 'all' || args.status === r.status);
      const offset = Number(args.offset);
      return {
        total: list.length,
        items: list.slice(offset, offset + Math.min(40, Number(args.limit)))
      };
    }
    if (method === 'label_context' || method === 'review_evidence') {
      if (busy) throw Error('분석이 진행 중입니다.');
      busy = true;
      const expectedSession = session;
      try {
        let context;
        if (method === 'review_evidence') {
          const source = messages.find((m) => m.author === 'human' && m.id === args.message_id);
          if (!source?.mark) throw Error('Choose a human message with an attached mark.');
          context = { ...await reviewEvidence(client, audio, annotationId, params, source.mark),
            message_id: source.id };
        } else {
          const start = Number(args.start_sec);
          const end = Number(args.end_sec);
          const band = args.band as { low_hz: number; high_hz: number } | undefined;
          context = await labelContext(client, audio, annotationId, params, start, end, band);
        }
        if (!alive || session !== expectedSession) throw Error('Stale session');
        const { start_sec: start, end_sec: end } = context.range;
        const drafts = rows.filter((r) => r.kind === 'point'
          ? r.start >= start && r.start <= end
          : r.start < end && r.end > start);
        return { ...context, review_layers: LABEL_LAYERS, drafts: drafts.slice(0, 60), drafts_truncated: drafts.length > 60 };
      } finally {
        busy = false;
      }
    }
    if (method === 'label_propose_batch') {
      const entries = args.entries as Array<{ proposal: Parameters<typeof proposal>[0]; reason: string }>;
      if (!Array.isArray(entries) || entries.length < 1 || entries.length > 40)
        throw Error('Choose 1–40 drafts.');
      const candidates = entries.map((entry) => {
        const draft = proposal(entry.proposal, entry.reason, audio.duration);
        checkLabel({ kind: draft.kind, edited: draft.raw, layer: draft.layer });
        return draft;
      });
      const before = new Set(rows.map((row) => row.id));
      const added = add(candidates);
      const ids = rows.filter((row) => !before.has(row.id)).map((row) => row.id);
      return { added, ids, counts: counts(rows) };
    }
    if (method === 'review_propose') {
      const candidate = proposal(
        args.proposal as Parameters<typeof proposal>[0],
        String(args.reason),
        audio.duration
      );
      const added = add([candidate]);
      return { added, counts: counts(rows) };
    }
    const row = rows.find((r) => r.id === args.id);
    if (!row) throw Error('Unknown review item');
    if (method === 'review_item')
      return { ...row, revision: row.revision ?? 0, revisable: canRevise(row),
        messages: messages.filter((m) => m.itemId === row.id).slice(-30) };
    if (method === 'label_revise_draft') {
      if (!canRevise(row)) throw Error('Draft is protected by a reviewer or an active question.');
      const revision = row.revision ?? 0;
      if (args.expected_revision !== revision) throw Error('Stale draft revision. Read review_item again.');
      const updated = proposal(
        { layer: row.layer, ...(args.proposal as Parameters<typeof proposal>[0]) },
        String(args.reason), audio.duration
      );
      checkLabel({ kind: updated.kind, edited: updated.raw, layer: updated.layer });
      const key = draftKey(updated);
      if (rows.some((other) => other.id !== row.id && draftKey(other) === key))
        throw Error('Duplicate draft. Use review_item on the existing draft.');
      if (key === draftKey(row) && updated.reason === row.reason)
        return { id: row.id, revision, status: row.status, changed: false };
      const { start, end, raw, reason, kind, layer } = row;
      const replacement = {
        ...row, ...updated, edited: updated.raw, revision: revision + 1,
        draftOrigin: row.draftOrigin ?? { start, end, raw, reason, kind, layer }
      };
      save(rows.map((r) => r.id === row.id ? replacement : r)
        .sort((a, b) => a.start - b.start || a.end - b.end));
      return { id: row.id, revision: replacement.revision, status: row.status, changed: true };
    }
    if (method === 'review_ask') {
      if (row.status !== 'pending' && row.status !== 'deferred') throw Error('Already decided');
      const queued = !!(opened && current && current.id !== row.id);
      if (queued && request && request.id !== row.id) throw Error('A question is already queued');
      if (
        row.question &&
        row.question !== args.question &&
        args.question !== undefined &&
        row.note.trim()
      )
        throw Error('Already answered. Read review_item');
      if (typeof args.question === 'string') {
        const question = args.question.slice(0, 300);
        if (row.question !== question) {
          const msg: ReviewMessage = {
            id: crypto.randomUUID(),
            itemId: row.id,
            author: 'ai',
            text: question,
            at: new Date().toISOString(),
            mark:
              row.kind === 'point'
                ? { type: 'point', time_sec: row.start }
                : { type: 'range', start_sec: row.start, end_sec: row.end }
          };
          save(
            rows.map((r) => (r.id === row.id ? { ...r, question } : r)),
            [...messages, msg]
          );
        }
      }
      if (queued) requestedId = row.id;
      else show(row);
      return { id: row.id, status: row.status, queued, awaitingHuman: true };
    }
    throw Error('Read and propose only');
  }
  function disconnect() {
    controlRequest = null;
    session = '';
    wake();
    socket?.close();
    socket = null;
    connection = 'off';
  }
  function connect() {
    if (connection !== 'off') {
      disconnect();
      return;
    }
    if (location.hostname !== '127.0.0.1' || location.protocol !== 'http:') {
      problem =
        '로컬 MCP 서버가 제공하는 편집기에서 연결하세요. 기본 주소는 http://127.0.0.1:47831/?app=1 입니다.';
      return;
    }
    problem = '';
    const ws = new WebSocket('ws://' + location.host + '/_review');
    socket = ws;
    connection = 'waiting';
    ws.onopen = () => {
      if (socket !== ws) return;
      session = crypto.randomUUID();
      connection = 'on';
    };
    ws.onclose = () => {
      if (socket === ws) {
        disconnect();
        problem = 'MCP 연결이 닫혔습니다. 서버와 다른 탭의 연결 상태를 확인하세요.';
      }
    };
    ws.onmessage = async (event) => {
      if (socket !== ws) return;
      let id;
      try {
        const msg = JSON.parse(event.data);
        id = msg.id;
        const result = await handle(msg.method, msg.args);
        if (socket === ws && ws.readyState === 1) ws.send(JSON.stringify({ id, result }));
      } catch (e) {
        if (socket === ws && ws.readyState === 1) ws.send(JSON.stringify({ id, error: String(e) }));
      }
    };
  }
</script>

<button
  type="button"
  class="entry"
  class:live={connection === 'on'}
  aria-expanded={opened}
  data-testid="review-toggle"
  onclick={() => (opened = !opened)}
>
  <span class="entry-dot" class:on={connection === 'on'} aria-hidden="true"></span>
  {$t('AI review')}{#if unread}<b>●</b>{/if}
  {#if total}
    <span class="entry-progress" data-testid="review-entry-progress">{decided}/{total}{#if remaining} · {$t('remaining')} {remaining}{/if}</span>
  {:else}
    <span class="entry-progress" data-testid="review-entry-empty">{$t('No proposals')}</span>
  {/if}
</button>
<svelte:window onkeydown={reviewKeys} />
{#if opened}
  <aside class="review-desk" aria-label="보컬 검수" data-testid="review-desk">
    <header>
      <strong>AI 검수</strong>
      <button data-testid="review-scan" disabled={busy || locked} onclick={() => start('all')}
        >{busy ? '분석 중…' : '후보 찾기'}</button
      >
      <button
        class:live={connection === 'on'}
        disabled={locked && connection === 'off'}
        data-testid="review-connect"
        onclick={connect}
      >
        {connection === 'on'
          ? 'MCP 연결 해제'
          : connection === 'waiting'
            ? '연결 취소'
            : 'MCP 연결'}
      </button>
      <button onclick={() => (opened = false)} aria-label="검수 닫기">✕</button>
    </header>
    {#if connection !== 'on' && !current}
      <p class="caption notice">
        MCP 연결 시 라벨과 대화가 AI에 공유됩니다. 음원은 보내지 않습니다.
      </p>
    {/if}
    {#if controlRequest?.status === 'pending'}
      <section class="control-request" data-testid="review-control-request" aria-label="AI 조작 요청">
        <strong>AI 조작 요청 · {controlRequest.title}</strong>
        <div class="bar">
          <button data-testid="review-control-run" onclick={() => void decideControl(true)}>실행</button>
          <button data-testid="review-control-decline" onclick={() => void decideControl(false)}>거절</button>
        </div>
      </section>
    {/if}
    {#if queuedQuestion}
      {@const queued = queuedQuestion}
      <button
        class="request-preview"
        data-testid="review-request"
        onclick={() => {
          const target = queuedQuestion;
          if (!target) return;
          show(target);
          panel = 'tags';
          locateTask(target);
        }}
      >
        <span class="request-meta"><b>다른 AI 검수 요청</b><span>{taskTime(queued)} · 열기 ›</span></span>
        <span class="request-summary">{queued.question ?? titleFor(queued)}</span>
      </button>
    {/if}
    <section class="progress" data-testid="review-progress" aria-label={$t('Review progress')}>
      <div class="progress-line">
        <span>{$t('Proposals')} <b>{total}</b></span>
        <span>{$t('Approved')} <b>{count.approved}</b></span>
        <span>{$t('Rejected')} <b>{count.rejected}</b></span>
        <span>{$t('Deferred')} <b>{count.deferred}</b></span>
        <span>{$t('remaining')} <b>{remaining}</b></span>
        {#if approvalRate !== null}<span>{$t('Approval rate')} <b>{approvalRate}%</b></span>{/if}
      </div>
      <div class="progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={progressPct}>
        <div class="progress-fill" style="width: {progressPct}%"></div>
      </div>
      {#if !total}<p class="caption">{$t('No proposals yet. Connect MCP or run Find candidates.')}</p>{/if}
    </section>
    <div class="counts" class:showCounts={panel === 'list'}>
      {#each states as state}
        <button
          aria-pressed={filter === state}
          data-testid={'review-' + state}
          onclick={() => switchFilter(state)}>{labels[state]} <b>{count[state]}</b></button
        >
      {/each}
    </div>
    {#if problem}<p class="notice" role="alert">{problem}</p>{/if}
    {#if current}
      {@const needsReview = current.status === 'pending' || current.status === 'deferred'}
      {@const task = current}
      <section class="focus" class:needsReview aria-label="현재 검수 항목" data-testid="review-task-card">
        <div class="task-heading">
          <b>{task.question ? 'AI 검수 요청' : task.source === 'MCP' ? 'AI 라벨 초안' : '검수 항목'}</b>
          <span class="task-state">{needsReview ? '사람 검수 필요' : labels[task.status]}</span>
        </div>
        <p class="question" aria-live="polite">{prompt}</p>
        <div class="task-label">
          <span>{task.edited === task.raw ? '제안 라벨' : '수정한 라벨'}</span>
          <strong>{titleFor(task)}</strong>
          {#if task.layer}<span data-testid="review-current-layer">{LABEL_LAYERS[task.layer]?.title ?? task.layer}</span>{/if}
        </div>
        <div class="bar task-controls">
          <strong>{taskTime(task)}</strong>
          <button data-testid="review-locator" onclick={() => locateTask(task)}>위치 보기</button>
          <button data-testid="review-play" onclick={() => listen(task)}>▶ 듣기</button>
          <span class="caption">{position + 1}/{visible.length}</span>
          <button
            disabled={position <= 0}
            aria-label="이전 항목"
            onclick={() => show(visible[position - 1])}>‹</button
          >
          <button
            disabled={position >= visible.length - 1}
            aria-label="다음 항목"
            onclick={() => show(visible[position + 1])}>›</button
          >
        </div>
        <details>
          <summary>{task.source === 'MCP' ? 'AI 제안' : task.source} · 근거와 원안</summary>
          {task.reason !== prompt ? task.reason : ''}
          <code>{task.raw || '빈 구간'}</code>
        </details>
      </section>
    {/if}
    <div class="tabs">
      <button
        aria-pressed={panel === 'tags'}
        data-testid="review-tags"
        onclick={() => (panel = 'tags')}>검수</button
      >
      <button aria-pressed={panel === 'chat'} data-testid="review-chat" onclick={openChat}
        >채팅 {unread ? '+' + unread : messages.length || ''}</button
      >
      <button
        aria-pressed={panel === 'list'}
        data-testid="review-list"
        onclick={() => (panel = 'list')}>목록 {visible.length}</button
      >
    </div>
    <div class="scroll" bind:this={scroll}>
      {#if panel === 'chat'}
        <div class="conversation" role="log" aria-label="AI와 채팅" aria-live="polite">
          {#each messages as msg (msg.id)}
            <article class:mine={msg.author === 'human'} class:opinion={msg.opinion} data-testid="review-message">
              <b>{msg.author === 'human' ? '나' : msg.opinion ? 'AI 의견' : 'AI 답변'}</b>
              {#if msg.replyTo}<q>{messages.find((m) => m.id === msg.replyTo)?.text}</q>{/if}
              <div>{msg.text}</div>
              {#if msg.mark || msg.itemId}
                <button onclick={() => reveal(msg)}
                  >{msg.mark ? '◎ ' + markText(msg.mark) : '관련 항목 보기'}</button
                >
              {/if}
            </article>
          {:else}
            <p>
              파형에서 시점을 클릭하거나, 스펙트로그램에서 사각형을 드래그하세요. 아래에서 선택한
              위치를 첨부하고 질문을 남길 수 있습니다.
            </p>
          {/each}
        </div>
      {:else if panel === 'tags'}
        {#if current}
          {#if current.status === 'approved' || current.status === 'rejected'}
            <p>{current.edited}</p>
            <p>{current.note}</p>
            <button disabled={locked} onclick={() => decide('pending')}>다시 검수</button>
          {:else}
            <div class="review-edit">
              <label>라벨 층
                <select aria-label="라벨 층" data-testid="review-layer"
                  value={current.layer ?? ''}
                  onchange={(e) => change({layer: (e.currentTarget.value || undefined) as LabelLayer | undefined})}>
                  <option value="">기존 분류</option>
                  {#each Object.entries(LABEL_LAYERS).filter(([, meta]) => meta.kind === current.kind) as [layer, meta]}
                    <option value={layer}>{meta.title}</option>
                  {/each}
                </select>
              </label>
              <div class="review-instructions">
                <span>구간을 듣고 아래에서 결정하세요.</span>
                <button
                  data-testid="review-edit-toggle"
                  aria-expanded={editingTags}
                  onclick={() => (editId = editingTags ? '' : current?.id ?? '')}
                >{editingTags ? '태그 수정 닫기' : '태그 수정'}</button>
              </div>
              <div class="bar">
                <button data-testid="review-timing" aria-expanded={timingId === current.id}
                  onclick={() => (timingId = timingId === current?.id ? '' : current?.id ?? '')}>시간 조정</button>
                {#if current.draftOrigin}
                  <button data-testid="review-time-original-play" onclick={() => current?.draftOrigin && listen(current.draftOrigin)}>원안 듣기</button>
                  <button data-testid="review-time-current-play" onclick={() => current && listen(current)}>수정본 듣기</button>
                {/if}
              </div>
              {#if timingId === current.id}
                {@const row = current}
                <div class="bar">
                  <label>{row.kind === 'point' ? '시점(초)' : '시작(초)'}
                    <input type="number" step="0.001" min="0" max={audio.duration}
                      title="초 단위" data-testid="review-time-start" value={row.start}
                      onchange={(event) => changeTiming(row, 'start', event.currentTarget)} />
                  </label>
                  {#if row.kind === 'interval'}
                    <label>끝(초)
                      <input type="number" step="0.001" min="0" max={audio.duration}
                        title="초 단위" data-testid="review-time-end" value={row.end}
                        onchange={(event) => changeTiming(row, 'end', event.currentTarget)} />
                    </label>
                  {/if}
                </div>
              {/if}
              {#if editingTags}
                <VocalInspector
                  mode={current.kind}
                  rawLabel={current.edited}
                  onChange={(v) => change({ edited: v })}
                />
              {/if}
              <label
                >검수 답변 · 메모
                <input
                  type="text"
                  maxlength="500"
                  placeholder="수정하거나 보류한 이유"
                  value={current.note}
                  oninput={(e) => change({ note: e.currentTarget.value })}
                />
              </label>
            </div>
          {/if}
        {:else}
          <p class="empty">
            {!rows.length
              ? '후보 찾기로 음량·피치와 기존 티어를 확인하거나 MCP로 AI 제안을 받아 보세요.'
              : !remaining
                ? '검수가 끝났습니다. 승인한 항목만 학습용 파일에 담깁니다.'
                : labels[filter] + ' 항목이 없습니다.'}
          </p>
        {/if}
      {:else}
        {#if visible.length}
          <div class="list">
            {#each visible.slice(page * size, page * size + size) as row (row.id)}
              <button
                aria-pressed={current?.id === row.id}
                onclick={() => {
                  show(row);
                  panel = 'tags';
                }}><time>{row.start.toFixed(2)}s</time>{titleFor(row)}</button
              >
            {/each}
          </div>
          {#if visible.length > size}
            <div class="bar">
              <button disabled={!page} onclick={() => show(visible[(page - 1) * size])}>이전</button
              >
              {page + 1} / {Math.ceil(visible.length / size)}
              <button
                disabled={(page + 1) * size >= visible.length}
                onclick={() => show(visible[(page + 1) * size])}>다음</button
              >
            </div>
          {/if}
        {/if}
        {#if !visible.length}<p>{labels[filter]} 항목이 없습니다.</p>{/if}
      {/if}
      {#if info && panel !== 'chat'}<span class="caption" role="status">{info}</span>{/if}
    </div>
    <footer>
      {#if activeLabel}
        {@const label = activeLabel}
        <div class="active-source-label" data-testid="review-active-label">
          <strong title={label.tierName + ' · ' + label.label}>
            선택 라벨 · {label.tierName} · {label.label || '빈 라벨'}
          </strong>
          <span class="caption">{markText(labelMark(label))}</span>
          <div class="bar">
            <button type="button" data-testid="review-active-label-play" onclick={() => listenLabel(label)}>▶ 라벨 듣기</button>
            <button type="button" data-testid="review-active-label-attach" onclick={() => attachLabel(label)}>＋ 라벨 첨부</button>
            <button type="button" data-testid="review-active-label-queue" disabled={locked || !label.label.trim()}
              onclick={() => queueSourceLabel(label)}>검수에 추가</button>
          </div>
        </div>
      {/if}
      {#if !draft.mark && !selection && !activeLabel}<div class="caption tip">
          파형 클릭으로 시점, 드래그로 구간이나 주파수 박스를 선택하세요.
        </div>{/if}
      {#if draft.mark}
        <div class="bar attached">
          <button data-testid="review-attached" onclick={() => draft.mark && onRecall(draft.mark)}
            >◎ {markText(draft.mark)}</button
          ><button aria-label="첨부 해제" onclick={() => updateDraft({ mark: undefined })}>✕</button
          >
        </div>
      {:else}
        <div
          class="attach"
          title="파형 클릭은 시점, 드래그는 구간, 스펙트로그램 드래그는 박스를 첨부합니다."
        >
          <button
            data-testid="review-pin"
            onclick={() => updateDraft({ mark: { type: 'point', time_sec: cursorTime } })}
            >＋ 시점 {cursorTime.toFixed(3)}초</button
          >
          <button data-testid="review-box" disabled={!selection} onclick={attachSelection}>
            ＋ {selection?.mode === 'box' ? '주파수 박스' : '선택 구간'}
          </button>
        </div>
      {/if}
      <form
        onsubmit={(e) => {
          e.preventDefault();
          sendMessage();
        }}
      >
        <input
          aria-label="AI에게 보낼 내용"
          data-testid="review-input"
          placeholder="AI에게 질문하거나 답변하세요"
          maxlength="1000"
          value={draft.text}
          oninput={(e) => updateDraft({ text: e.currentTarget.value })}
        />
        <button
          class="primary"
          data-testid="review-send"
          disabled={locked || (!draft.text.trim() && !draft.mark)}
        >
          {connection === 'on' ? '보내기' : '기록'}
        </button>
      </form>
      {#if connection !== 'on'}<div class="caption">
          오프라인 · 지금 남긴 대화는 다음 연결에서 공유됩니다.
        </div>{/if}

      {#if current && (filter === 'pending' || filter === 'deferred')}
        <p class="caption key-hints" data-testid="review-key-hints">
          <kbd>A</kbd> {$t('Approve')} · <kbd>X</kbd> {$t('Reject')} · <kbd>D</kbd> {$t('Defer')} ·
          <kbd>J</kbd>/<kbd>K</kbd> {$t('Next/previous')} · <kbd>L</kbd> {$t('Listen')}
        </p>
        <div class="actions" role="group" aria-label="사람 검수 결과">
          <button disabled={locked} data-testid="review-reject" onclick={() => decide('rejected')}
            >반려</button
          >
          <button disabled={locked} data-testid="review-defer" onclick={() => decide('deferred')}
            >보류</button
          >
          <button
            disabled={locked}
            class="primary"
            data-testid="review-approve"
            onclick={() => decide('approved')}
            >{current.edited === current.raw ? '승인' : '수정 승인'}</button
          >
        </div>
      {/if}
      <div class="bar">
        <button type="button" data-testid="review-preflight" aria-expanded={trainingOpen}
          onclick={() => (trainingOpen = !trainingOpen)}>학습용 검사</button>
        {#if trainingOpen}
          <button type="button" aria-label="DiffSinger CSV 내려받기" data-testid="review-training-export"
            disabled={!training.ready} onclick={saveTraining}>DiffSinger CSV</button>
        {/if}
      </div>
      {#if trainingOpen}
        <ul class="preflight-issues" data-testid="review-preflight-issues">
          {#each training.issues.slice(0,6) as issue}
            <li>
              {#if issue.time_sec !== null && issue.time_sec >= 0 && issue.time_sec <= audio.duration}
                <button type="button" onclick={() => onRecall({type:'point',time_sec:issue.time_sec!})}>
                  {issue.time_sec.toFixed(3)}초</button>
              {/if}
              {issue.explanation}
            </li>
          {:else}
            <li>승인 음소 {training.phone_count}개 · 길이와 순서 확인 완료</li>
          {/each}
          {#if training.issues.length > 6}<li>외 {training.issues.length - 6}건</li>{/if}
        </ul>
      {/if}
      <div class="bar downloads" class:showCounts={panel === 'list' || !remaining}>
        <button
          disabled={!rows.length && !messages.length}
          data-testid="review-log"
          onclick={() => download(false)}>검수 기록</button
        >
        <button
          disabled={locked || !!remaining || !count.approved}
          data-testid="review-export"
          onclick={() => download(true)}
          >승인본 JSONL {remaining ? '· ' + remaining + '건 남음' : ''}</button
        >
      </div>
    </footer>
  </aside>
{/if}

<style>
  button,
  input {
    font: inherit;
    color: inherit;
    border: 1px solid var(--chrome-strong);
    border-radius: var(--radius-sm);
    background: var(--panel);
    padding: 0.4rem 0.6rem;
  }
  button {
    cursor: pointer;
    white-space: nowrap;
  }
  button:hover:not(:disabled),
  button[aria-pressed='true'],
  .live {
    color: var(--accent);
    border-color: var(--accent);
    background: var(--accent-tint);
  }
  button:disabled {
    opacity: 0.52;
    cursor: default;
  }
  .entry {
    flex: none;
    padding: 0.27rem 0.5rem;
    font-size: 0.77rem;
    font-weight: 600;
  }
  .entry b {
    margin-left: 0.4rem;
    color: var(--accent);
  }
  .entry-dot {
    display: inline-block;
    width: 0.5rem; height: 0.5rem;
    border-radius: 50%;
    background: var(--muted);
    margin-right: 0.35rem;
    vertical-align: baseline;
  }
  .entry-dot.on { background: var(--accent); }
  .entry-progress {
    margin-left: 0.4rem;
    color: var(--muted);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
  }
  .progress {
    margin: 0.5rem 0.7rem 0;
    display: grid;
    gap: 0.3rem;
  }
  .progress-line {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.7rem;
    font-size: 0.74rem;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .progress-line b { color: var(--text); }
  .progress-track {
    height: 0.35rem;
    border-radius: 999px;
    background: var(--panel-soft);
    overflow: hidden;
  }
  .progress-fill {
    height: 100%;
    background: var(--accent);
    transition: width 0.2s ease;
  }
  .key-hints { margin: 0 0 0.35rem; }
  .key-hints kbd {
    font: inherit;
    border: 1px solid var(--chrome-strong);
    border-bottom-width: 2px;
    border-radius: 0.25rem;
    padding: 0 0.28rem;
    background: var(--panel);
  }

  .review-desk {
    position: absolute;
    z-index: 90;
    right: 0;
    top: 2.75rem;
    bottom: 0;
    width: var(--desk-size);
    box-sizing: border-box;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    text-align: left;
    background: var(--panel);
    color: var(--text);
    border: 1px solid var(--chrome-strong);
    box-shadow: -3px 0 12px #0001;
    white-space: normal;
    font-size: 0.8rem;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }
  header,
  footer,
  .scroll {
    padding: 0.55rem 0.8rem;
  }
  header,
  .bar,
  .actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.35rem;
  }
  header {
    border-bottom: 1px solid var(--chrome-strong);
    font-size: 0.79rem;
  }
  .notice {
    padding: 0 0.8rem;
    max-height: 5rem;
    overflow: auto;
  }
  .scroll {
    overflow: auto;
    flex: 1;
    min-height: 0;
    overscroll-behavior: contain;
  }
  .primary {
    background: var(--accent);
    color: var(--on-accent);
    border-color: var(--accent);
    font-weight: 600;
  }
  .caption,
  details,
  .empty,
  time {
    color: var(--muted);
    font-size: 0.74rem;
  }
  p {
    margin: 0.55rem 0;
  }
  .counts {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 0.22rem;
    margin: 0.5rem 0.7rem;
  }
  .counts button {
    padding: 0.42rem 0.1rem;
    font-size: 0.74rem;
  }
  .focus {
    background: var(--panel-soft);
    padding: 0.55rem 0.7rem;
    margin: 0 0.7rem 0.4rem;
    border-radius: var(--radius-md);
    border-left: 3px solid #edac36;
    max-height: 29vh;
    overflow: auto;
    flex-shrink: 0;
  }
  .focus:not(.needsReview) {
    border-left-color: var(--chrome-strong);
  }
  .preflight-issues { font-size: .75rem; max-height: 5rem; overflow-y: auto; margin: 0; padding-inline-start: 1.3rem; }
  .control-request {
    display: grid; gap: 0.25rem; padding: 0.4rem 0.6rem;
    border: 1px solid var(--accent); border-radius: var(--radius-sm);
    font-size: 0.8rem; overflow-wrap: anywhere;
  }
  .conversation .opinion { border-inline-start: 3px solid var(--accent); }
  .request-preview {
    margin: 0.3rem 0.7rem 0;
    flex-shrink: 0;
    min-width: 0;
    text-align: left;
    border-color: var(--accent);
    background: var(--accent-tint);
    display: grid;
    gap: 0.12rem;
  }
  .request-meta,
  .task-heading,
  .task-label,
  .review-instructions {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.4rem;
  }
  .request-meta {
    font-size: 0.73rem;
  }
  .request-summary {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .task-heading b {
    color: var(--accent);
  }
  .task-state,
  .task-label span {
    font-size: 0.7rem;
    color: var(--muted);
  }
  .task-label {
    justify-content: flex-start;
    margin-bottom: 0.24rem;
  }
  .task-label span {
    flex-shrink: 0;
  }
  .task-label strong {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .task-controls {
    justify-content: flex-start;
    flex-wrap: wrap;
  }
  .task-controls > strong {
    flex-shrink: 0;
  }
  .review-instructions {
    color: var(--muted);
    font-size: 0.74rem;
    margin-bottom: 0.4rem;
  }
  .review-edit label,
  input {
    display: block;
    width: 100%;
  }
  input {
    margin-top: 0.25rem;
  }
  .list {
    display: grid;
    gap: 0.2rem;
    margin: 0.8rem 0;
    grid-template-columns: minmax(0, 1fr);
  }
  .list button {
    overflow: hidden;
    text-overflow: ellipsis;
    text-align: left;
  }
  time {
    display: inline-block;
    width: 4.7rem;
    font-variant-numeric: tabular-nums;
  }
  .active-source-label {
    display: grid;
    gap: 0.25rem;
    min-width: 0;
    padding: 0.35rem 0.5rem;
    border: 1px solid var(--chrome-strong);
    border-radius: var(--radius-sm);
  }
  .active-source-label strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.77rem;
  }
  footer {
    border-top: 1px solid var(--chrome-strong);
    background: var(--chrome);
    border-radius: 0 0 var(--radius-lg) var(--radius-lg);
  }
  footer > .bar:not(.attached) button,
  .actions button {
    flex: 1;
  }
  .actions {
    margin-bottom: 0.45rem;
  }
  [role='alert'] {
    color: var(--warn);
  }
  .tip {
    margin-bottom: 0.3rem;
  }
  .tabs,
  .attach,
  form {
    display: flex;
    align-items: center;
    gap: 0.32rem;
  }
  .tabs {
    padding: 0 0.7rem 0.4rem;
    border-bottom: 1px solid var(--chrome-strong);
  }
  .tabs button {
    flex: 1;
    font-weight: 600;
  }
  .attach button,
  .attached button {
    padding: 0.24rem 0.42rem;
    font-size: 0.74rem;
  }
  .attached button:first-child {
    white-space: normal;
    color: var(--accent);
  }
  form {
    margin: 0.4rem 0 0.55rem;
  }
  form input {
    min-width: 0;
    margin: 0;
    flex: 1;
  }
  .conversation {
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
  }
  article {
    background: var(--panel-soft);
    padding: 0.55rem 0.75rem;
    max-width: 90%;
    align-self: flex-start;
    border-radius: 0.7rem;
    white-space: pre-wrap;
  }
  article.mine {
    align-self: flex-end;
    background: var(--accent-tint);
  }
  article b {
    font-size: 0.72rem;
    color: var(--accent);
  }
  article q {
    display: block;
    font-size: 0.72rem;
    color: var(--muted);
    max-height: 3rem;
    overflow: auto;
  }
  article button {
    font-size: 0.74rem;
    color: var(--accent);
    margin-top: 0.3rem;
    white-space: normal;
  }
  .focus .bar strong {
    font-variant-numeric: tabular-nums;
  }
  .focus .bar button {
    padding: 0.22rem 0.48rem;
  }
  .question {
    font-size: 0.88rem;
    line-height: 1.45;
    margin: 0.45rem 0 0.2rem;
    color: var(--text);
  }
  details code {
    display: block;
  }
  summary {
    cursor: pointer;
  }
  .review-edit :global(.vocal-inspector) {
    padding: 0 0 0.55rem;
    border: 0;
    gap: 0.48rem;
  }
  .review-edit :global(.vi-head) {
    display: none;
  }
  @media (max-height: 780px), (max-width: 900px) {
    header,
    footer,
    .scroll {
      padding: 0.35rem 0.55rem;
    }
    .counts {
      margin: 0.3rem 0.5rem;
    }
    button,
    .counts button,
    input {
      padding: 0.28rem 0.38rem;
    }
    .focus {
      margin: 0 0.5rem 0.25rem;
      padding: 0.35rem 0.45rem;
      max-height: 16vh;
    }
    .question {
      margin: 0.18rem 0;
      font-size: 0.8rem;
    }
    .tabs {
      padding: 0 0.5rem 0.28rem;
    }
    form {
      margin: 0.25rem 0;
    }
    .actions {
      margin-bottom: 0.25rem;
    }
  }
  @media (max-width: 900px) {
    .review-desk {
      top: auto;
      width: 100%;
      height: var(--desk-height);
      overflow: auto;
    }
    .review-desk > * {
      flex-shrink: 0;
    }
    .scroll {
      min-height: 5rem;
      flex: 1 1 auto;
    }
    .tip,
    .counts:not(.showCounts),
    .downloads:not(.showCounts) {
      display: none;
    }
    .focus {
      margin-top: 0.2rem;
    }
    .actions {
      margin-bottom: 0;
    }
    .actions button {
      min-height: 2.05rem;
    }
    .notice {
      max-height: 2.5rem;
    }
    .focus {
      max-height: 9rem;
    }
    .request-preview {
      margin-inline: 0.5rem;
    }
    .review-instructions {
      margin-bottom: 0.2rem;
    }
    .focus details:not([open]) {
      max-height: 1.2rem;
      overflow: hidden;
    }
    .notice {
      margin: 0.2rem 0;
    }
  }
</style>
