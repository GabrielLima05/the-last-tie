/** Todas as constantes de jogo ficam aqui. Unidades: 1 = 1 metro, tempo em segundos. */

export const GAME_TITLE = 'THE LAST TIE';
export const GAME_SUBTITLE = 'A terra que você desfez';

export const MAX_DT = 0.05;

export const WORLD = {
  SIZE: 1200,
  /** Células por lado da malha do terreno (4 m por célula). */
  GRID: 300,
  SEED: 20061,
  FOG_RING_RADIUS: 520,
  EDGE_RADIUS: 540,
  EDGE_HARD_RADIUS: 575,
  EDGE_FORCE: 26,
  ALTAR_HEIGHT: 7,
  WATER_LEVEL: -0.3,
  RIVER_BED: -1.15,
} as const;

export const PLAYER_START = { x: 0, z: 118, yaw: Math.PI } as const;

export const ALTAR = {
  DELIVERY_RADIUS: 18,
  MONOLITH_OFFSET: 9.5,
  MONOLITH_HEIGHT: 36,
  MONOLITH_RADIUS: 3.6,
} as const;

/** Centros das 4 zonas de farol verde, entre 250 e 480 m do altar. */
export const ZONES = [
  { x: 150, z: -200 },
  { x: -290, z: -160 },
  { x: -280, z: 330 },
  { x: 400, z: 260 },
] as const;

export const HORSE = {
  TROT_SPEED: 11,
  GALLOP_SPEED: 24,
  SPRINT_SPEED: 33,
  REVERSE_SPEED: 3.5,
  ACCEL_TROT: 11,
  ACCEL_GALLOP: 7.5,
  ACCEL_SPRINT: 13,
  BRAKE: 26,
  COAST: 7,
  TURN_SLOW: 2.3,
  TURN_FAST: 1.25,
  TURN_RESPONSE: 5,
  GRIP: 5.5,
  BANK: 0.3,
  JUMP_VELOCITY: 8.4,
  GRAVITY: 21,
  RADIUS: 1,
  STAMINA_MAX: 100,
  STAMINA_DRAIN: 26,
  STAMINA_REGEN: 15,
  STAMINA_MIN_TO_START: 18,
  WATER_SLOWDOWN: 0.72,
} as const;

export const CAMERA = {
  DISTANCE: 7.6,
  HEIGHT: 3.5,
  LOOK_HEIGHT: 2.6,
  FOV: 58,
  FOV_GALLOP: 66,
  FOV_SPRINT: 75,
  FOLLOW: 7,
  YAW_FOLLOW: 3.4,
  MOUSE_SENSITIVITY: 0.0022,
  RECENTER_DELAY: 1.6,
  RECENTER_SPEED: 1.7,
  PITCH_MIN: -0.75,
  PITCH_MAX: 0.7,
  GROUND_CLEARANCE: 1.1,
  FAR: 1900,
} as const;

export const LASSO_MAX_RANGE = 65;
export const TETHER_REST_LENGTH = 26;
export const TETHER_MAX_LENGTH = 45;
export const TENSION_MAX = 100;

export const LASSO = {
  /** Meio-ângulo (rad) do cone em que a trava magnética funciona. */
  LOCK_CONE: 0.5,
  /** Cone usado para manter uma trava já conseguida. */
  LOCK_KEEP_CONE: 0.66,
  LOCK_TIME: 0.3,
  THROW_SPEED: 120,
  MISS_REACH: 30,
  COOLDOWN: 0.7,
} as const;

export const TETHER = {
  SEGMENTS: 16,
  SPRING: 3.1,
  DAMPING: 1.3,
  AIR_DRAG: 0.9,
  /** Quanto da força da corda chega ao cavalo. */
  HORSE_DRAG: 0.1,
  HORSE_SIDE_PULL: 0.16,
  BASE_TENSION: 14,
  STRETCH_TENSION: 62,
  OVERSTRETCH_TENSION: 9,
  BURST_TENSION: 40,
  RISE_RATE: 2.6,
  FALL_RATE: 1.5,
  /** Metros por segundo em que a corda solta no arremesso é recolhida. */
  REEL_IN: 6,
  SNAG_GRACE: 0.6,
  SNAG_TENSION_RATE: 85,
  HIT_TENSION_BASE: 26,
  HIT_TENSION_PER_SPEED: 2.1,
  ROCK_TENSION: 18,
  MIN_CLEARANCE: 3,
  ESCAPE_MIN: 5,
  ESCAPE_MAX: 8,
} as const;

export const PLAYER = {
  HEALTH: 100,
  /** Segundos sem levar dano até a vida começar a voltar. */
  REGEN_DELAY: 6,
  REGEN: 9,
  FALL_TIME: 4.2,
  RESPAWN: { x: 0, z: 40 },
} as const;

export const BOW = {
  RANGE: 95,
  DRAW_TIME: 0.75,
  REARM: 0.32,
  SPEED: 130,
  SPEED_MIN: 70,
  DAMAGE: 24,
  DAMAGE_MIN: 8,
  /** Meio-ângulo (rad) em que a mira ajuda a flecha. */
  LOCK_CONE: 0.17,
  LOCK_KEEP_CONE: 0.22,
  LOCK_TIME: 0.1,
  /** Curva máxima da flecha assistida, em rad/s. */
  HOMING: 0.9,
  HIT_RADIUS: 1.25,
  GRAVITY: 7,
  LIFE: 2.4,
  POOL: 24,
  ARROW_SCALE: 1.5,
} as const;

export const FIRE = {
  AGGRO: 62,
  /** Aviso, com a boca acesa, antes de cada sopro. */
  TELEGRAPH: 0.9,
  FIRST_DELAY: 1.2,
  RADIUS: 4.2,
  DAMAGE: 24,
  BURN_RADIUS: 2.8,
  BURN_DAMAGE: 9,
  BURN_TIME: 4,
  POOL: 9,
} as const;

export const WEAKNESS = {
  /** Abaixo desta fração da vida a criatura já pode ser laçada. */
  THRESHOLD: 0.3,
  /** Flechas nunca matam: a vida para aqui. */
  FLOOR: 0.06,
  /** Vida recuperada quando rompe a corda e foge. */
  ESCAPE_HEALTH: 0.55,
  SPEED: 0.62,
  ALTITUDE: 0.68,
} as const;

export type CreatureKind = 'menor' | 'agil';

export interface CreatureStats {
  readonly name: string;
  readonly scale: number;
  readonly cruiseSpeed: number;
  readonly orbitRadius: number;
  readonly altitude: number;
  readonly altitudeSwing: number;
  /** Amplitude lateral do voo sinuoso, em metros. */
  readonly weave: number;
  readonly weaveRate: number;
  /** Velocidade extra quando o cavaleiro chega perto. */
  readonly flee: number;
  readonly pull: number;
  readonly burst: number;
  readonly burstEvery: number;
  readonly burstLength: number;
  readonly voicePitch: number;
  readonly health: number;
  readonly fireEvery: number;
  readonly fireballs: number;
  readonly fireSpeed: number;
  /** 0 = mira onde o cavaleiro está, 1 = onde ele vai estar. */
  readonly fireLead: number;
}

export const CREATURES: Record<CreatureKind, CreatureStats> = {
  menor: {
    name: 'Criatura Alada Menor',
    scale: 1.55, cruiseSpeed: 12, orbitRadius: 34, altitude: 13, altitudeSwing: 2,
    weave: 0, weaveRate: 0, flee: 0,
    pull: 6, burst: 7, burstEvery: 6.5, burstLength: 1.3, voicePitch: 1.15,
    health: 260, fireEvery: 3.4, fireballs: 1, fireSpeed: 32, fireLead: 0.85,
  },
  agil: {
    name: 'Criatura Alada Ágil',
    scale: 1.7, cruiseSpeed: 18, orbitRadius: 46, altitude: 15, altitudeSwing: 4,
    weave: 13, weaveRate: 1.15, flee: 5,
    pull: 9, burst: 13, burstEvery: 4.6, burstLength: 1.6, voicePitch: 0.92,
    health: 380, fireEvery: 3.2, fireballs: 3, fireSpeed: 38, fireLead: 1,
  },
};

export interface HuntDefinition {
  readonly zone: number;
  readonly creature: CreatureKind;
}

/** Caçadas implementadas. As fases seguintes acrescentam entradas aqui. */
export const HUNTS: readonly HuntDefinition[] = [
  { zone: 0, creature: 'menor' },
  { zone: 1, creature: 'agil' },
];
export const TOTAL_HUNTS = 4;

export const FOLIAGE = {
  PINES: 235,
  BROADLEAF: 85,
  ROCKS: 170,
  PILLARS: 46,
  DISTANT_PINES: 620,
  GRASS_RADIUS: 54,
  /** Fração da altura da árvore em que a corda ainda pode enroscar no tronco. */
  TRUNK_SNAG: 0.6,
} as const;

export type QualityLevel = 'baixa' | 'media' | 'alta';

export interface QualityPreset {
  readonly pixelRatio: number;
  readonly shadowSize: number;
  readonly grass: number;
}

export const QUALITY: Record<QualityLevel, QualityPreset> = {
  baixa: { pixelRatio: 1, shadowSize: 0, grass: 8000 },
  media: { pixelRatio: 1.35, shadowSize: 1024, grass: 27000 },
  alta: { pixelRatio: 2, shadowSize: 2048, grass: 60000 },
};

/** Direção em que o sol está (não precisa estar normalizada). */
export const SUN_DIRECTION = [-0.52, 0.31, -0.8] as const;

export interface AtmospherePreset {
  readonly horizon: number;
  readonly zenith: number;
  readonly sun: number;
  readonly sunGlow: number;
  readonly cloudLight: number;
  readonly cloudDark: number;
  readonly grassA: number;
  readonly grassB: number;
  readonly foliage: number;
  readonly sunIntensity: number;
  readonly ambient: number;
  readonly fogDensity: number;
  readonly cloudCover: number;
  readonly altarGlow: number;
}

/** Aparência do mundo conforme o número de criaturas entregues. */
export const ATMOSPHERE: readonly AtmospherePreset[] = [
  { // 0: devastado, cinzento
    horizon: 0x93a09f, zenith: 0x3f5362, sun: 0xffe2b8, sunGlow: 0xe8d2a6,
    cloudLight: 0xe9dfc9, cloudDark: 0x4c565e, grassA: 0x66693f, grassB: 0x938a5c, foliage: 0x99a08c,
    sunIntensity: 3.6, ambient: 3.0, fogDensity: 0.0031, cloudCover: 0.62, altarGlow: 0.75,
  },
  { // 1: a cor começa a voltar
    horizon: 0xa9b7b0, zenith: 0x4f7389, sun: 0xffdda6, sunGlow: 0xf3d79c,
    cloudLight: 0xf0e8d6, cloudDark: 0x5a6873, grassA: 0x5f7a3a, grassB: 0x8d8f51, foliage: 0xb3c49a,
    sunIntensity: 4.2, ambient: 3.1, fogDensity: 0.0026, cloudCover: 0.5, altarGlow: 1.05,
  },
  { // 2: vivo demais, quase bonito
    horizon: 0xb9c8bd, zenith: 0x457b9d, sun: 0xffd48f, sunGlow: 0xffd892,
    cloudLight: 0xfff3dc, cloudDark: 0x687985, grassA: 0x568a33, grassB: 0x93a04a, foliage: 0xc6e0a4,
    sunIntensity: 4.8, ambient: 3.2, fogDensity: 0.0021, cloudCover: 0.4, altarGlow: 1.4,
  },
];
