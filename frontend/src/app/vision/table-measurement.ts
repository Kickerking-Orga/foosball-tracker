import type {Rod, RodConfig, TableProfile} from './table';

/** Samples this close to a stop count for the figure positions there (mm). */
const AT_STOP = 3;
/**
 * A stop needs this many samples within AT_STOP: a rod rests there for a moment, while a single
 * misread position lies alone.
 */
const STOP_SUPPORT = 3;
/** A rod has been moved from stop to stop once its stroke reaches this share of the configured one. */
const FULL_STROKE = 0.8;

export interface RodMeasurement {
  rod: Rod;
  samples: number;
  /** Figure centres at the handle stop, from the wall on the handle side (mm). */
  figures: number[] | null;
  /** Way of the figures from stop to stop (mm). */
  stroke: number | null;
  /** The rod went far enough to trust the stroke. */
  complete: boolean;
}

/**
 * Collects free figure positions while the player slides every rod from stop to stop, and turns
 * them into the values of `table-config.ts`.
 */
export class TableMeasurement {
  private samples: number[][][];

  constructor(private readonly profile: TableProfile) {
    this.samples = profile.rods.map(() => []);
  }

  clear(): void {
    this.samples = this.profile.rods.map(() => []);
  }

  add(measured: (number[] | null)[]): void {
    measured.forEach((figures, i) => {
      if (figures && figures.length > 0) {
        this.samples[i]!.push(figures);
      }
    });
  }

  results(): RodMeasurement[] {
    const W = this.profile.width;
    return this.profile.rods.map((rod, i) => {
      const samples = this.samples[i]!;
      if (samples.length < 10) {
        return {rod, samples: samples.length, figures: null, stroke: null, complete: false};
      }
      const means = samples.map(mean).sort((a, b) => a - b);
      const lo = outermost(means);
      const hi = -outermost(means.map((m) => -m).reverse());
      // The handle stop: home handles are on the y = 0 side, away handles opposite.
      const stop = rod.team === 'home' ? lo : hi;
      const atStop = samples.filter((s) => Math.abs(mean(s) - stop) <= AT_STOP);
      const figures = rod.figures
        .map((_, k) => mean(atStop.map((s) => s[k]!)))
        .map((y) => (rod.team === 'home' ? y : W - y))
        .sort((a, b) => a - b);
      const stroke = hi - lo;
      return {
        rod,
        samples: samples.length,
        figures,
        stroke,
        complete: stroke >= FULL_STROKE * 2 * rod.travel,
      };
    });
  }

  /**
   * The `rods` block for `table-config.ts` in centimetres, measured values where available.
   * @param configured the rods as written in `table-config.ts` (centimetres)
   */
  configSnippet(configured: RodConfig[]): string {
    const results = this.results();
    // Measured in mm, written in cm to half a millimetre.
    const toCm = (mm: number) => Math.round(mm * 2) / 20;
    const lines = configured.map((rod, i) => {
      const result = results[i];
      const figures = result?.figures?.map(toCm) ?? rod.figures;
      const stroke =
        result?.stroke !== null && result?.stroke !== undefined ? toCm(result.stroke) : rod.stroke;
      return `    { team: '${rod.team}', role: '${rod.role}', x: ${rod.x}, length: ${rod.length}, figures: [${figures.join(', ')}], stroke: ${stroke} },`;
    });
    return `  rods: [\n${lines.join('\n')}\n  ],`;
  }
}

/** Smallest value of the sorted list that has enough neighbours to be a real stop. */
function outermost(sorted: number[]): number {
  for (let k = 0; k + STOP_SUPPORT - 1 < sorted.length; k++) {
    if (sorted[k + STOP_SUPPORT - 1]! - sorted[k]! <= AT_STOP) {
      return sorted[k]!;
    }
  }
  return sorted[0]!;
}

function mean(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}
