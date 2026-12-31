import { TAU, clamp, wrapAngle } from '../core/MathUtils';
import { el } from './dom';

export interface CompassMark { bearing: number; distance: number | null; color: string; shape: 'beacon' | 'altar' | 'creature' }

const WIDTH = 620;
const HEIGHT = 74;
const LINE_Y = 32;
/** Metade do arco visível. */
const SPAN = 1.25;
const CARDINALS = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];

/** Bússola horizontal desenhada em canvas. */
export class Compass {
  readonly root = el('canvas', 'compass', [], { 'aria-hidden': 'true' });
  private readonly ctx: CanvasRenderingContext2D;
  private ratio = 0;

  constructor() {
    this.ctx = this.root.getContext('2d')!;
  }

  draw(bearing: number, marks: readonly CompassMark[]): void {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    if (ratio !== this.ratio) {
      this.ratio = ratio;
      this.root.width = WIDTH * ratio;
      this.root.height = HEIGHT * ratio;
    }
    const g = this.ctx;
    const mid = WIDTH / 2;
    const reach = mid - 26;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, WIDTH, HEIGHT);
    g.textAlign = 'center';
    g.shadowColor = 'rgba(0,0,0,.65)';
    g.shadowBlur = 5;

    const line = g.createLinearGradient(0, 0, WIDTH, 0);
    line.addColorStop(0, 'rgba(240,236,224,0)');
    line.addColorStop(0.2, 'rgba(240,236,224,.75)');
    line.addColorStop(0.8, 'rgba(240,236,224,.75)');
    line.addColorStop(1, 'rgba(240,236,224,0)');
    g.fillStyle = line;
    g.fillRect(0, LINE_Y, WIDTH, 1.4);

    for (let i = 0; i < 24; i++) {
      const d = wrapAngle((i / 24) * TAU - bearing);
      if (Math.abs(d) > SPAN) continue;
      const x = mid + (d / SPAN) * reach;
      g.globalAlpha = clamp((1 - Math.abs(d) / SPAN) * 2.2, 0, 1);
      g.fillStyle = '#f0ece0';
      if (i % 3 === 0) {
        g.font = `${i % 6 === 0 ? 17 : 12}px "Iowan Old Style", Palatino, Georgia, serif`;
        g.fillText(CARDINALS[i / 3]!, x, LINE_Y - 9);
      }
      g.fillRect(x - 0.5, LINE_Y, 1, i % 3 === 0 ? 6 : 4);
    }

    g.globalAlpha = 1;
    g.strokeStyle = '#fff';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(mid - 7, LINE_Y + 6);
    g.lineTo(mid, LINE_Y - 1);
    g.lineTo(mid + 7, LINE_Y + 6);
    g.stroke();

    for (const m of marks) {
      const d = wrapAngle(m.bearing - bearing);
      const off = Math.abs(d) > SPAN * 0.93;
      const x = mid + clamp(d / SPAN, -0.93, 0.93) * reach;
      g.globalAlpha = off ? 0.75 : 1;
      this.icon(m, x, off ? Math.sign(d) : 0);
      if (m.distance !== null) {
        g.font = '600 13px ui-sans-serif, system-ui, sans-serif';
        g.fillStyle = '#f6f3ea';
        g.fillText(`${Math.round(m.distance)} m`, x, LINE_Y + 34);
      }
    }
  }

  private icon(m: CompassMark, x: number, arrow: number): void {
    const g = this.ctx;
    const y = LINE_Y + 0.5;
    g.save();
    g.translate(x, y);
    g.shadowColor = m.color;
    g.shadowBlur = 11;
    g.fillStyle = 'rgba(14,18,18,.82)';
    g.strokeStyle = m.color;
    g.lineWidth = 2;
    const r = m.shape === 'creature' ? 8 : 12;
    g.beginPath();
    g.moveTo(0, -r);
    g.lineTo(r, 0);
    g.lineTo(0, r);
    g.lineTo(-r, 0);
    g.closePath();
    g.fill();
    g.stroke();
    g.beginPath();
    if (m.shape === 'altar') {
      g.moveTo(-3.5, 5); g.lineTo(-3.5, -4);
      g.moveTo(3.5, 5); g.lineTo(3.5, -4);
    } else if (m.shape === 'beacon') {
      g.moveTo(0, 6); g.lineTo(0, -6);
      g.moveTo(-3.5, 5); g.lineTo(3.5, 5);
    } else {
      g.moveTo(-4, -1); g.lineTo(0, 2); g.lineTo(4, -1);
    }
    g.stroke();
    if (arrow !== 0) {
      g.beginPath();
      g.moveTo(arrow * (r + 5), -5);
      g.lineTo(arrow * (r + 10), 0);
      g.lineTo(arrow * (r + 5), 5);
      g.stroke();
    }
    g.restore();
  }
}
