import {formatNumber} from '../core/format';
import type {PlayerPosition} from '../core/models';
import {PASS_LINE_LABELS, ZONE_LABELS, type ScoutingReport, type Zone} from '../vision/scouting';

export const POSITION_LABELS: Record<PlayerPosition, string> = {
  attack: 'Stürmer',
  defense: 'Abwehr',
};

/** "45 s" or "12 min" */
export function observedTime(seconds: number): string {
  return seconds < 60 ? `${formatNumber(seconds, 0)} s` : `${formatNumber(seconds / 60, 0)} min`;
}

const percent = (share: number) => `${formatNumber(share * 100, 0)} %`;
const where = (zone: Zone) => (zone === 'middle' ? 'in der Mitte' : ZONE_LABELS[zone]);

/** The most telling statistic of a player in one line, depending on the position. */
export function playerHeadline(report: ScoutingReport | null, position: PlayerPosition): string {
  if (!report) {
    return 'Noch keine Aufnahmen';
  }
  if (position === 'attack') {
    const zone = [...report.shotZones]
      .filter((z) => z.zone !== null)
      .sort((a, b) => b.count - a.count)[0];
    if (report.shots > 0 && zone) {
      return `Schießt meist ${where(zone.zone!)} (${percent(zone.share)}) · ${percent(report.goals / report.shots)} Tore`;
    }
    const pass = report.passOptions[0];
    if (pass) {
      return `Passt meist ${PASS_LINE_LABELS[pass.line]} ${ZONE_LABELS[pass.zone]}`;
    }
    return 'Noch keine Schüsse oder Pässe beobachtet';
  }
  const opening = [...report.gapOpenings].sort((a, b) => b.count - a.count)[0];
  if (report.seconds > 0 && opening && opening.count > 0) {
    const follows =
      report.followsBall === null
      ? ''
      : report.followsBall > 0.5
        ? ' · Torwart folgt dem Ball'
        : ' · Torwart folgt dem Ball kaum';
    return `Lücke geht meist ${where(opening.zone)} auf${follows}`;
  }
  return 'Noch keine Abwehr beobachtet';
}
