// The picture's input view under a hidden chrome on TV (chrome.tsx): the focus target that tells
// the remote router a press landed on the picture. On hosts that attach the focused view to each
// press (Apple TV), a step from the hidden picture reveals the controls and used to unmount that view
// while it still had focus, so a second quick press could begin on a view no longer in the window.
// The hold keeps it through the reveal:
//   idle -> held: the wake is a timeline reveal from the hidden picture and the view has focus.
//     Mounted, focusable, not preferred, hidden from accessibility.
//   held -> releasing: the view loses focus, the timeline takes focus, or the cap passes (the
//     timeline is asked to take focus first if the view still has it). Mounted, not focusable.
//   releasing -> idle: after STAGE_RELEASE_MS, so a press that began just before still has an
//     attached view. Unmounted while the controls show.
//   any -> idle: the controls hide (the view is mounted again as the hidden chrome's target).
import type { Reveal } from './bars';

export type StagePhase = 'idle' | 'held' | 'releasing';

/** A hold that focus never leaves ends after this long. */
export const STAGE_HOLD_MS = 1000;
/** How long a released view stays mounted, not focusable, before it unmounts. */
export const STAGE_RELEASE_MS = 200;

/** Whether this wake may hold the view: a timeline reveal from the hidden chrome on a press-focus
 * system host. The hold also needs the view to have focus (StageHold). */
export function holdsStageOnWake(focus: Reveal | undefined, visible: boolean, systemFocus: boolean, pressFocus: boolean): boolean {
  return focus === 'timeline' && !visible && systemFocus && pressFocus;
}

/** Whether the input view is mounted: always off TV, otherwise while the chrome is hidden or the hold lasts. */
export function stageInputMounted(state: { tv: boolean; visible: boolean; phase: StagePhase; upNext: boolean; failed: boolean }): boolean {
  return !state.upNext && !state.failed && (!state.tv || !state.visible || state.phase !== 'idle');
}

/** Whether a TV focus host may focus the view: under a hidden chrome, or while held. */
export function stageInputFocusable(visible: boolean, phase: StagePhase): boolean {
  return !visible || phase === 'held';
}

export interface StageTimers {
  set(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

/** The hold's lifecycle. The chrome feeds it focus and wake events and renders its phase. */
export class StageHold {
  phase: StagePhase = 'idle';
  private focused = false;
  private timer: unknown;

  constructor(
    private readonly timers: StageTimers,
    private readonly changed: (phase: StagePhase) => void,
    private readonly focusTimeline: () => void,
  ) {}

  /** The input view gained or lost native focus. */
  stageFocus(focused: boolean): void {
    this.focused = focused;
    if (!focused && this.phase === 'held') this.release();
  }

  /** The chrome woke; `eligible` is holdsStageOnWake for this wake. */
  wake(eligible: boolean): void {
    if (!eligible || !this.focused || this.phase === 'held') return;
    this.enter('held', STAGE_HOLD_MS, () => this.cap());
  }

  /** The timeline took focus. */
  timelineFocus(): void {
    if (this.phase === 'held') this.release();
  }

  /** The view unmounted (a toggle reveal, Up Next, a failure, the end of a release): it may never
   * report a blur, so its focus is forgotten and any hold ends. */
  unmounted(): void {
    this.focused = false;
    this.hidden();
  }

  /** The controls hid. */
  hidden(): void {
    if (this.phase !== 'idle') this.enter('idle');
  }

  dispose(): void {
    if (this.timer !== undefined) this.timers.clear(this.timer);
    this.timer = undefined;
  }

  private cap(): void {
    if (this.focused) this.focusTimeline();
    this.release();
  }

  private release(): void {
    this.enter('releasing', STAGE_RELEASE_MS, () => this.enter('idle'));
  }

  private enter(phase: StagePhase, ms?: number, then?: () => void): void {
    this.dispose();
    if (ms !== undefined && then) this.timer = this.timers.set(then, ms);
    this.phase = phase;
    this.changed(phase);
  }
}
