import { type Calibration, withTableHandedness } from '../vision/calibration';

const CALIBRATION_KEY = 'foosball.calibration';
const VIDEO_CALIBRATIONS_KEY = 'foosball.videoCalibrations';
/** Calibrations of this many videos are kept, the least recently used are dropped. */
const MAX_VIDEO_CALIBRATIONS = 50;
const SETTINGS_KEY = 'foosball.liveSettings';
const SHORTCUTS_KEY = 'foosball.shortcuts';
const READER_KEY = 'foosball.tableReader';

/** Which lines are drawn, and the analysis resolution. */
export interface LiveSettings {
  shots: boolean;
  bankShots: boolean;
  passes: boolean;
  /** Show where to carry the ball along the rod for the widest gaps. */
  bestPositions: boolean;
  /** How many best positions per kind of play, each through another gap. */
  bestPositionCount: number;
  /** Path of the ball over the last frames. */
  trail: boolean;
  /** Master switch for lanes and best positions; the kinds above stay as chosen. */
  lines: boolean;
  /** Draw circles around detected figures and the ball over the video. */
  showDetectionCircles: boolean;
  /** Recognise other cameras of the same recording and return to known ones after a cut. */
  followCameras: boolean;
  /** Width of the analysed frame; larger finds the ball more reliably but costs time. */
  processingWidth: number;
}

export const DEFAULT_SETTINGS: LiveSettings = {
  shots: true,
  bankShots: true,
  passes: true,
  bestPositions: true,
  bestPositionCount: 3,
  trail: true,
  lines: true,
  showDetectionCircles: false,
  followCameras: true,
  processingWidth: 480,
};

/** Access to the vision model. The key stays in this browser and is never synchronised. */
export interface ReaderSettings {
  key: string;
  model: string;
  automatic: boolean;
}

export function loadReaderSettings(): ReaderSettings | null {
  return read<ReaderSettings>(READER_KEY);
}

export function saveReaderSettings(settings: ReaderSettings): void {
  localStorage.setItem(READER_KEY, JSON.stringify(settings));
}

/** Only the default camera can take over the old calibration that had no device ID. */
export function loadCalibration(deviceId?: string, migrateLegacy = false): Calibration | null {
  const calibration = read<Calibration>(cameraCalibrationKey(deviceId));
  if (calibration) {
    return withTableHandedness(calibration);
  }
  if (!deviceId || !migrateLegacy) {
    return null;
  }

  const legacy = loadCalibration();
  if (!legacy) {
    return null;
  }
  saveCalibration(legacy, deviceId);
  localStorage.removeItem(CALIBRATION_KEY);
  return legacy;
}

export function saveCalibration(calibration: Calibration, deviceId?: string): void {
  localStorage.setItem(cameraCalibrationKey(deviceId), JSON.stringify(calibration));
}

function cameraCalibrationKey(deviceId?: string): string {
  return deviceId ? `${CALIBRATION_KEY}.${deviceId}` : CALIBRATION_KEY;
}

/** Every video or photo may be taken from somewhere else, so each keeps its own calibration. */
export function videoKey(file: File): string {
  return `${file.name}|${file.size}`;
}

type VideoCalibrations = Record<string, { calibration: Calibration; usedAt: number }>;

export function loadVideoCalibration(key: string): Calibration | null {
  const calibration = read<VideoCalibrations>(VIDEO_CALIBRATIONS_KEY)?.[key]?.calibration;
  return calibration ? withTableHandedness(calibration) : null;
}

export function saveVideoCalibration(key: string, calibration: Calibration): void {
  const all = read<VideoCalibrations>(VIDEO_CALIBRATIONS_KEY) ?? {};
  all[key] = { calibration, usedAt: Date.now() };
  const kept = Object.entries(all)
    .sort(([, a], [, b]) => b.usedAt - a.usedAt)
    .slice(0, MAX_VIDEO_CALIBRATIONS);
  localStorage.setItem(VIDEO_CALIBRATIONS_KEY, JSON.stringify(Object.fromEntries(kept)));
}

export function loadSettings(): LiveSettings {
  const settings = read<Partial<LiveSettings> & { gapSignal?: boolean }>(SETTINGS_KEY);
  if (!settings || typeof settings !== 'object') return { ...DEFAULT_SETTINGS };
  // Older installs persisted this removed sound toggle.
  delete settings.gapSignal;
  return { ...DEFAULT_SETTINGS, ...settings };
}

export function saveSettings(settings: LiveSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export function loadShortcuts(): boolean {
  return read<boolean>(SHORTCUTS_KEY) !== false;
}

export function saveShortcuts(enabled: boolean): void {
  localStorage.setItem(SHORTCUTS_KEY, JSON.stringify(enabled));
}

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
