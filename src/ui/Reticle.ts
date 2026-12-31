import type { LockState } from '../core/HuntDirector';
import { el } from './dom';

export type ReticleMode = 'bow' | 'lasso';

/** Ponto central discreto e moldura dourada que acompanha a criatura travada. */
export class Reticle {
  readonly root = el('div', 'reticle-layer', [], { 'aria-hidden': 'true' });
  private readonly dot = el('div', 'reticle');
  private readonly ring = el('div', 'draw-ring');
  private readonly frame = el('div', 'lock-frame', [el('i'), el('i'), el('i'), el('i')]);

  constructor() {
    this.root.append(this.dot, this.ring, this.frame);
  }

  /** `screen` em pixels; null quando o alvo está fora da tela. */
  update(lock: LockState, screen: { x: number; y: number; size: number } | null, mode: ReticleMode, draw: number): void {
    this.root.dataset.mode = mode;
    this.ring.style.setProperty('--draw', draw.toFixed(3));
    this.ring.classList.toggle('on', draw > 0.02);
    this.ring.classList.toggle('full', draw >= 1);
    this.dot.dataset.lock = lock;
    const show = lock !== 'none' && screen !== null;
    this.frame.dataset.lock = show ? lock : 'none';
    if (show && screen) {
      this.frame.style.transform = `translate(${screen.x}px, ${screen.y}px) translate(-50%, -50%)`;
      this.frame.style.setProperty('--size', `${screen.size}px`);
    }
  }
}
