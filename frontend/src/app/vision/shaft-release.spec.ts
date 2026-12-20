import { describe, expect, it } from 'vitest';
import { TABLE } from './active-table';
import { TableProjection } from './frame-analyzer';
import { ShaftRelease } from './shaft-release';
import { attackDirection, type Team } from './table';

function fixture(team: Team = 'away') {
  const width = 560,
    height = 340;
  const projection = new TableProjection(
    TABLE,
    {
      corners: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
        { x: 0, y: 1 },
      ],
    },
    width,
    height,
  );
  const attack = TABLE.rods.find((r) => r.role === 'attack' && r.team === team)!;
  const defense = TABLE.rods.find((r) => r.role === 'defense' && r.team !== team)!;
  const direction = attackDirection(team);
  const ball = { x: attack.x + direction * 36, y: TABLE.width / 2 };
  const source = projection.ballToImage(ball);
  const shaft = projection.rodToImage({ x: defense.x, y: ball.y });
  const radius = (TABLE.ballDiameter / 2) * projection.pixelsPerMm(ball);
  const release = new ShaftRelease(TABLE, projection);
  function frame(shape = 'none', held = false) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const dx = (x + 0.5 - shaft.x) / radius,
          dy = (y + 0.5 - shaft.y) / radius;
        const u = direction * dx - 0.5;
        const bright =
          shape === 'circle'
            ? Math.hypot(u, dy) < 1
            : shape === 'flash'
              ? Math.abs(u) < 1 && Math.abs(dy) < 0.95
              : shape === 'line'
                ? Math.abs(u) < 0.5
                : false;
        const white =
          (held && Math.hypot(source.x - x, source.y - y) < radius) ||
          (bright && Math.abs(dx) > TABLE.rodDiameter / TABLE.ballDiameter);
        if (white) data.fill(230, (y * width + x) * 4, (y * width + x) * 4 + 3);
      }
    }
    return { width, height, data };
  }
  function arm(shape = 'none', contact = true) {
    const image = frame(shape, true);
    for (let i = 0; i <= 6; i++) release.arm(image, ball, i / 30, contact ? attack : null);
  }
  return { arm, frame, release, attack };
}

describe('measured half-disc at the defending shaft', () => {
  it.each(['home', 'away'] as const)(
    'confirms a transient contour for %s with the actual arrival time',
    (team) => {
      const { arm, frame, release, attack } = fixture(team);
      arm();
      expect(release.missing(frame('circle'), 7 / 30)).toBeNull();
      const event = release.missing(frame(), 8 / 30)?.event;
      expect(event?.rod).toBe(attack);
      expect(event?.trail?.at(-1)?.t).toBe(7 / 30);
      expect(event?.kind).toBe('shot');
    },
  );
  it.each(['none', 'line', 'flash'])('rejects a missing or non-round exposure (%s)', (shape) => {
    const { arm, frame, release } = fixture();
    arm();
    expect(release.missing(frame(shape), 7 / 30)).toBeNull();
    expect(release.missing(frame(), 8 / 30)).toBeNull();
  });
  it.each(['static', 'persists', 'held', 'no contact'])('rejects %s', (scenario) => {
    const { arm, frame, release } = fixture();
    arm(scenario === 'static' ? 'circle' : 'none', scenario !== 'no contact');
    expect(release.missing(frame('circle', scenario === 'held'), 7 / 30)).toBeNull();
    expect(release.missing(frame(scenario === 'persists' ? 'circle' : 'none'), 8 / 30)).toBeNull();
  });
});
