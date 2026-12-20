import { expect, test } from 'bun:test';
import { lowerBound, nearestSnap } from './labelTimeline';

test('large ordered tiers use binary bounds and preserve global indices', () => {
  const rows=Array.from({length:65536}, (_,i)=>({t:i/100}));
  let calls=0;
  expect(lowerBound(rows,501.125, row=>{calls++;return row.t;})).toBe(50113);
  expect(calls).toBeLessThan(20);
});
test('snapping respects neighbor bounds, prefers the cursor on a tie, and keeps distant positions', () => {
  expect(nearestSnap([2, 3, 4], 2, 2.5, 1, 5, 1)).toBe(2);
  expect(nearestSnap([2, 3, 4], 2, 2.5, 2, 5, 1)).toBe(3);
  expect(nearestSnap([2, 3, 4], 2, 2.5, 2, 3, 1)).toBe(2.5);
  expect(nearestSnap([2, 3, 4], 2, 2.5, 1, 5, 0.1)).toBe(2.5);
  expect(nearestSnap([1,2,3,4], 0, 1.5, 2, 5, 2)).toBe(3);
});
