import type { InputManager } from '../core/InputManager';
import { clamp } from '../core/MathUtils';
import { el } from './dom';

const RADIUS = 52;

/** Direcional e botões virtuais; só existem em telas de toque. */
export class TouchControls {
  readonly root = el('div', 'touch');
  static readonly supported = (): boolean => matchMedia('(pointer: coarse)').matches;
  private readonly knob = el('i');
  private readonly action: HTMLElement;
  private stickId: number | null = null;

  constructor(private readonly input: InputManager, onPause: () => void) {
    const stick = el('div', 'stick', [this.knob]);
    stick.addEventListener('pointerdown', (e) => {
      this.stickId = e.pointerId;
      stick.setPointerCapture(e.pointerId);
      this.moveStick(stick, e);
    });
    stick.addEventListener('pointermove', (e) => { if (e.pointerId === this.stickId) this.moveStick(stick, e); });
    for (const type of ['pointerup', 'pointercancel'] as const) stick.addEventListener(type, () => this.resetStick());

    const hold = (label: string, cls: string, set: (on: boolean) => void): HTMLElement => {
      const b = el('div', `touch-button ${cls}`, [label]);
      b.addEventListener('pointerdown', (e) => { b.setPointerCapture(e.pointerId); b.classList.add('down'); set(true); });
      for (const type of ['pointerup', 'pointercancel'] as const) b.addEventListener(type, () => { b.classList.remove('down'); set(false); });
      return b;
    };
    this.action = hold('Laço', 'lasso', (on) => {
      input.setTouchPrimary(on);
      if (on) input.press('lasso');
    });
    this.root.append(
      stick,
      this.action,
      hold('Saltar', 'jump', (on) => { if (on) input.press('jump'); }),
      hold('Disparar', 'sprint', (on) => input.setTouchSprint(on)),
      hold('Ver', 'look', (on) => input.setTouchLookBack(on)),
      hold('II', 'pause', (on) => { if (on) onPause(); }),
    );
  }

  /** O mesmo botão serve ao arco e ao laço. */
  set label(text: string) { if (this.action.textContent !== text) this.action.textContent = text; }

  set visible(on: boolean) {
    this.root.classList.toggle('on', on);
    if (!on) {
      this.resetStick();
      this.input.setTouchPrimary(false);
      this.input.setTouchSprint(false);
      this.input.setTouchLookBack(false);
    }
  }

  private moveStick(stick: HTMLElement, e: PointerEvent): void {
    const box = stick.getBoundingClientRect();
    let x = (e.clientX - box.left - box.width / 2) / RADIUS;
    let y = (e.clientY - box.top - box.height / 2) / RADIUS;
    const m = Math.hypot(x, y);
    if (m > 1) { x /= m; y /= m; }
    this.knob.style.transform = `translate(${x * RADIUS}px, ${y * RADIUS}px)`;
    this.input.setTouchStick(clamp(x * 1.15, -1, 1), clamp(-y * 1.25, -1, 1));
  }

  private resetStick(): void {
    this.stickId = null;
    this.knob.style.transform = '';
    this.input.setTouchStick(0, 0);
  }
}
