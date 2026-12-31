import type { QualityLevel } from './Config';

export interface SettingsData {
  quality: QualityLevel;
  volume: number;
  muted: boolean;
  /** true: PointerLock; false: clicar e arrastar. */
  pointerLock: boolean;
}

const KEY = 'nimian.settings.v1';
const DEFAULTS: SettingsData = { quality: 'media', volume: 0.8, muted: false, pointerLock: true };

export function loadSettings(): SettingsData {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    const s = { ...DEFAULTS, ...(raw as Partial<SettingsData>) };
    if (!['baixa', 'media', 'alta'].includes(s.quality)) s.quality = DEFAULTS.quality;
    if (typeof s.volume !== 'number' || !(s.volume >= 0 && s.volume <= 1)) s.volume = DEFAULTS.volume;
    return s;
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(settings: SettingsData): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Armazenamento bloqueado (aba privada): o jogo segue sem salvar.
  }
}
