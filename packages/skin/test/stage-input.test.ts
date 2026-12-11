import { expect, test } from 'bun:test';
import { holdsStageOnWake, STAGE_HOLD_MS, STAGE_RELEASE_MS, StageHold, stageInputFocusable, stageInputMounted, type StagePhase } from '../src/widgets/player/stage-input';

function fakeHold() {
  let clock = 0;
  const pending = new Map<number, { at: number; run: () => void }>();
  let next = 0;
  const phases: StagePhase[] = [];
  const asks: number[] = [];
  const hold = new StageHold(
    { set: (run, ms) => { next += 1; pending.set(next, { at: clock + ms, run }); return next; }, clear: handle => { pending.delete(handle as number); } },
    phase => phases.push(phase),
    () => asks.push(clock),
  );
  const advance = (ms: number) => {
    const until = clock + ms;
    for (;;) {
      const due = [...pending.entries()].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      pending.delete(due[0]);
      clock = due[1].at;
      due[1].run();
    }
    clock = until;
  };
  return { hold, phases, asks, advance, timers: () => pending.size };
}

test('only a timeline reveal from the hidden picture on a press-focus system host may hold the view', () => {
  expect(holdsStageOnWake('timeline', false, true, true)).toBe(true);
  expect(holdsStageOnWake('timeline', true, true, true)).toBe(false);
  expect(holdsStageOnWake('toggle', false, true, true)).toBe(false);
  expect(holdsStageOnWake(undefined, false, true, true)).toBe(false);
  // Guided focus (Android TV) and hosts without press focus keep today's behaviour.
  expect(holdsStageOnWake('timeline', false, false, true)).toBe(false);
  expect(holdsStageOnWake('timeline', false, true, false)).toBe(false);
});

test('the view mounts and takes focus as before unless the hold keeps it', () => {
  const base = { tv: true, visible: false, phase: 'idle' as StagePhase, upNext: false, failed: false };
  expect(stageInputMounted(base)).toBe(true);
  expect(stageInputMounted({ ...base, visible: true })).toBe(false);
  expect(stageInputMounted({ ...base, visible: true, phase: 'held' })).toBe(true);
  expect(stageInputMounted({ ...base, visible: true, phase: 'releasing' })).toBe(true);
  expect(stageInputMounted({ ...base, tv: false, visible: true })).toBe(true);
  expect(stageInputMounted({ ...base, visible: true, phase: 'held', upNext: true })).toBe(false);
  expect(stageInputMounted({ ...base, phase: 'held', failed: true })).toBe(false);
  expect(stageInputFocusable(false, 'idle')).toBe(true);
  expect(stageInputFocusable(true, 'idle')).toBe(false);
  expect(stageInputFocusable(true, 'held')).toBe(true);
  expect(stageInputFocusable(true, 'releasing')).toBe(false);
});

test('no hold unless the view had focus when the step revealed the controls', () => {
  const { hold, phases } = fakeHold();
  hold.wake(true);
  hold.stageFocus(false);
  hold.wake(true);
  hold.stageFocus(true);
  hold.wake(false);
  expect(phases).toEqual([]);
  expect(hold.phase).toBe('idle');
});

test('the timeline taking focus releases the view, which unmounts a moment later', () => {
  const { hold, phases, asks, advance, timers } = fakeHold();
  hold.stageFocus(true);
  hold.wake(true);
  expect(hold.phase).toBe('held');
  hold.wake(true);
  advance(100);
  hold.timelineFocus();
  expect(hold.phase).toBe('releasing');
  advance(STAGE_RELEASE_MS - 1);
  expect(hold.phase).toBe('releasing');
  advance(1);
  expect(phases).toEqual(['held', 'releasing', 'idle']);
  expect(asks).toEqual([]);
  expect(timers()).toBe(0);
});

test('a blur releases the view but keeps it mounted briefly for a press already on its way', () => {
  const { hold, phases, advance } = fakeHold();
  hold.stageFocus(true);
  hold.wake(true);
  hold.stageFocus(false);
  expect(hold.phase).toBe('releasing');
  advance(STAGE_RELEASE_MS);
  expect(phases).toEqual(['held', 'releasing', 'idle']);
  // The later timeline focus changes nothing.
  hold.timelineFocus();
  expect(phases).toEqual(['held', 'releasing', 'idle']);
});

test('at the cap a still-focused view asks the timeline for focus before it is released', () => {
  const { hold, phases, asks, advance } = fakeHold();
  hold.stageFocus(true);
  hold.wake(true);
  advance(STAGE_HOLD_MS - 1);
  expect(hold.phase).toBe('held');
  advance(1);
  expect(asks).toEqual([STAGE_HOLD_MS]);
  expect(hold.phase).toBe('releasing');
  advance(STAGE_RELEASE_MS);
  expect(phases).toEqual(['held', 'releasing', 'idle']);
});

test('a view that unmounted without a blur cannot hold a later reveal', () => {
  const { hold, phases, timers } = fakeHold();
  hold.stageFocus(true);
  // A toggle reveal unmounts the focused view; no blur arrives.
  hold.unmounted();
  hold.wake(true);
  expect(phases).toEqual([]);
  // Unmounting under a hold (Up Next, a failure) ends it and its timer.
  hold.stageFocus(true);
  hold.wake(true);
  hold.unmounted();
  expect(phases).toEqual(['held', 'idle']);
  expect(timers()).toBe(0);
  hold.wake(true);
  expect(phases).toEqual(['held', 'idle']);
});

test('hiding the controls ends the hold at once and disposing clears its timer', () => {
  const { hold, phases, advance, timers } = fakeHold();
  hold.stageFocus(true);
  hold.wake(true);
  hold.hidden();
  expect(phases).toEqual(['held', 'idle']);
  expect(timers()).toBe(0);
  hold.hidden();
  expect(phases).toEqual(['held', 'idle']);
  hold.wake(true);
  hold.dispose();
  expect(timers()).toBe(0);
  advance(STAGE_HOLD_MS * 2);
  expect(phases).toEqual(['held', 'idle', 'held']);
});
