import { expect, test } from 'bun:test';
import { checkApproval, finalRecord, type Review } from './review';
import { matchVocalRecord, parseVocalJsonl, trainingPreflight, validateVocalRecord } from './vocalExport';

const row = (layer: Review['layer'], id: string, text = '가', start = 0, end = 1): Review => ({
  id, start, end, layer, kind: 'interval', raw: text, edited: text,
  status: 'approved', source: 'test', reason: 'verified', note: ''
});
const file = (audio_path: string, duration_sec = 2) => ({
  audio_path, clip_id: audio_path.split('.')[0], duration_sec, intervals: [], points: [], qc_flags: []
});

test('different label layers coexist and are preserved in the approved record', () => {
  const phone = row('phoneme', 'a');
  const register = row('phonation', 'b');
  expect(() => checkApproval([phone], register)).not.toThrow();
  expect(() => checkApproval([phone], row('phoneme','c'))).toThrow(/겹/);
  expect(() => checkApproval([phone], row('phoneme','d','나',1,1.5))).not.toThrow();
  expect(finalRecord([phone, register], 'take.wav', 2).intervals.map(x => x.layer))
    .toEqual(['phoneme', 'phonation']);
});

test('an explicit breath cannot overlap a written phoneme, but may be adjacent', () => {
  const phone = row('phoneme', 'a');
  const breath = row('nonverbal', 'b', ' :: nv=breath_in');
  expect(() => checkApproval([phone], breath)).toThrow(/호흡|들숨/);
  expect(() => checkApproval([phone], {...breath, start: 1, end: 1.1})).not.toThrow();
});

test('JSONL matches the open recording, not the first row', () => {
  const records = parseVocalJsonl([file('other.wav'),file('folder/take.wav')].map(x => JSON.stringify(x)).join('\n'));
  expect(matchVocalRecord(records,'take.wav',2,16000).audio_path).toBe('folder/take.wav');
  expect(() => matchVocalRecord(records,'missing.wav',2,16000)).toThrow();
  expect(() => matchVocalRecord([...records, file('take.wav')], 'take.wav',2,16000)).toThrow();
  expect(() => matchVocalRecord(records,'take.wav',2.1,16000)).toThrow();
});

test('preflight detects wrong timing, padding and same-tier overlaps without editing', () => {
  const bad = {...file('take.wav'), intervals: [
    {start_sec:0,end_sec:0.8,text:'<PAD>',attrs:{},layer:'phoneme'},
    {start_sec:0.5,end_sec:1.2,text:'가',attrs:{},layer:'phoneme'},
    {start_sec:1.5,end_sec:1.4,text:'나',attrs:{},layer:'phoneme'}
  ]};
  expect(validateVocalRecord(bad).map(x=>x.code)).toEqual(expect.arrayContaining(['range','same_layer_overlap','reserved_phone']));
});

test('DiffSinger CSV requires approved complete coverage and exports durations', () => {
  const base = {...file('take.wav'), intervals: [
    {start_sec:0,end_sec:0.5,text:'SP',attrs:{},layer:'phoneme'},
    {start_sec:0.5,end_sec:2,text:'a',attrs:{},layer:'phoneme'}
  ]};
  expect(trainingPreflight(base,true).csv).toContain('"SP a","0.500000 1.500000"');
  expect(trainingPreflight(base,false).csv).toBeNull();
  base.intervals[1].start_sec = 0.51;
  const bad = trainingPreflight(base,true);
  expect(bad.csv).toBeNull();
  expect(bad.issues.some(i=>i.code==='phone_gap')).toBe(true);
});
