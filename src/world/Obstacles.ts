import { closestOnSegment } from '../core/MathUtils';

export type ObstacleKind = 'tree' | 'pillar' | 'rock';

export interface Obstacle {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  /** Altura absoluta do topo, para saltos e para a corda passar por cima. */
  readonly top: number;
  readonly kind: ObstacleKind;
}

const CELL = 24;
const key = (i: number, j: number): number => (i + 512) * 1024 + (j + 512);

/** Hitboxes cilíndricas em uma grade espacial. */
export class Obstacles {
  private readonly cells = new Map<number, Obstacle[]>();

  add(o: Obstacle): void {
    const k = key(Math.floor(o.x / CELL), Math.floor(o.z / CELL));
    const list = this.cells.get(k);
    if (list) list.push(o);
    else this.cells.set(k, [o]);
  }

  /** Percorre obstáculos cujo centro está perto da caixa dada (raio máximo de um obstáculo < CELL). */
  private forEachIn(x0: number, z0: number, x1: number, z1: number, visit: (o: Obstacle) => void): void {
    const pad = 5;
    for (let i = Math.floor((x0 - pad) / CELL); i <= Math.floor((x1 + pad) / CELL); i++) {
      for (let j = Math.floor((z0 - pad) / CELL); j <= Math.floor((z1 + pad) / CELL); j++) {
        this.cells.get(key(i, j))?.forEach(visit);
      }
    }
  }

  /** Obstáculo com maior penetração em um círculo, ou null. */
  hit(x: number, z: number, radius: number, feetY: number): Obstacle | null {
    let best: Obstacle | null = null;
    let depth = 0;
    this.forEachIn(x - radius, z - radius, x + radius, z + radius, (o) => {
      const d = radius + o.radius - Math.hypot(x - o.x, z - o.z);
      if (d > depth && feetY < o.top) {
        depth = d;
        best = o;
      }
    });
    return best;
  }

  /** Primeiro tronco ou pilar que a corda atravessa, com o ponto de contato. */
  ropeHit(
    ax: number, ay: number, az: number, bx: number, by: number, bz: number,
  ): { obstacle: Obstacle; t: number } | null {
    let found: { obstacle: Obstacle; t: number } | null = null;
    this.forEachIn(Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz), (o) => {
      if (found || o.kind === 'rock') return;
      const c = closestOnSegment(o.x, o.z, ax, az, bx, bz);
      if (c.dist < o.radius && ay + (by - ay) * c.t < o.top) found = { obstacle: o, t: c.t };
    });
    return found;
  }

  isClear(x: number, z: number, radius: number): boolean {
    return this.hit(x, z, radius, -Infinity) === null;
  }
}
