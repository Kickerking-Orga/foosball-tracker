import {describe, expect, it} from 'vitest';
import {distinctTeamColors, FigureLocator} from './figure-detector';
import {LEONHART_PRO_TOURNAMENT as table} from './leonhart';
import type {Rgb} from './color';
import type {Point} from './geometry';
import type {Rod} from './table';

const field = {r: 91, g: 109, b: 97};
const colors = {home: {r: 25, g: 25, b: 20}, away: {r: 140, g: 170, b: 70}};
const metal = {r: 162, g: 161, b: 162};

function scene(project: (point: Point, z: number) => Point) {
  const width = 720;
  const height = 720;
  const data = new Uint8ClampedArray(width * height * 4);
  const rectangle = (x: number, y: number, w: number, h: number, color: Rgb) => {
    for (let j = Math.round(y - h / 2); j < y + h / 2; j++) {
      for (let i = Math.round(x - w / 2); i < x + w / 2; i++) {
        data.set([color.r, color.g, color.b, 255], (j * width + i) * 4);
      }
    }
  };
  rectangle(width / 2, height / 2, width, height, field);
  const locator = new FigureLocator(table, project, width, height);
  return {
    rectangle,
    drawRod(rod: Rod, angle: number, highlight = false) {
      const radians = (angle * Math.PI) / 180;
      for (const y of rod.figures) {
        for (let d = -table.figure.headAbovePivot; d <= table.figure.pivotToFoot; d++) {
          const strip = project(
            {x: rod.x + d * Math.sin(radians), y},
            table.rodHeight - d * Math.cos(radians),
          );
          const color = d > 12 && highlight ? {r: 62, g: 62, b: 62} : colors[rod.team];
          rectangle(strip.x, strip.y, table.figure.footWidth, 2, color);
        }
      }
    },
    locate: (ball: Point | null = null) =>
      locator.locate({width, height, data}, colors, field, ball),
  };
}

describe('figure positions against difficult backgrounds', () => {
  it('distinguishes opposing kits from a single kit in sun and shade', () => {
    const blue = {r: 12, g: 66, b: 164};
    expect(distinctTeamColors({home: blue, away: {r: 72, g: 126, b: 224}})).toBe(false);
    expect(distinctTeamColors({home: blue, away: colors.home})).toBe(true);
    expect(distinctTeamColors(colors)).toBe(true);
  });

  it.each([30, 40, -30, -40])('measures a partial %i° turn in each attack direction', (angle) => {
    for (const index of [2, 5]) {
      const project = ({x, y}: Point, z: number) => ({
        x: y + 20,
        y: 55 + x * 0.51 - 0.06 * (z - table.rodHeight),
      });
      const {drawRod, locate} = scene(project);
      drawRod(table.rods[index]!, index === 2 ? -angle : angle);
      const observation = locate()[index]!;
      expect(observation.raised).toBe(false);
      expect(Math.abs(observation.tilt! * 90 - angle)).toBeLessThan(12);
    }
  });

  it('finds a dark goalie in front of a dark goal by the interruption of the silver rod', () => {
    // Camera behind the opposite goal. At rod height the goalie is above the field outline.
    const project = ({x, y}: Point, z: number) => ({x: y, y: 120 + 0.5 * x - z * 0.8});
    const {rectangle, locate} = scene(project);
    const goalie = table.rods[0]!;
    const pivot = project({x: goalie.x, y: 392}, table.rodHeight);
    rectangle(340, pivot.y, table.goalWidth, 100, colors.home);
    rectangle(340, pivot.y, table.width, 12, metal);
    rectangle(pivot.x, pivot.y, 30, 75, colors.home);
    const result = locate()[0]!;
    expect(result.seen).toEqual([true]);
    expect(Math.abs(result.figures[0]! - pivot.x)).toBeLessThan(6);
  });

  it('infers a hidden goalie from both stops and marks the position as indirect', () => {
    const {rectangle, locate} = scene(({x, y}) => ({x: x / 2 + 20, y}));
    const x = table.rods[0]!.x / 2 + 20;
    rectangle(x, 340, 9, table.width, metal);
    rectangle(x, 130, 12, 24, colors.home);
    expect(locate()[0]!.figures).toEqual([]);
    rectangle(x, 620, 12, 24, colors.home);
    const result = locate()[0]!;
    expect(result.seen).toEqual([false]);
    expect(Math.abs(result.figures[0]! - 375)).toBeLessThan(6);
  });

  it('uses the remaining keeper stop to choose between a partial keeper and a similar post', () => {
    const {rectangle, locate} = scene(({x, y}) => ({x: x / 2 + 20, y}));
    const keeper = table.rods[7]!;
    const x = keeper.x / 2 + 20;
    rectangle(x, 340, 9, table.width, metal);
    // Two fragments match the team. The slightly wider one is a goal post.
    rectangle(x, 280, 8, 24, colors.away);
    rectangle(x, 402, 10, 24, colors.away);
    rectangle(x, 525, 16, 24, colors.home);
    expect(Math.abs(locate()[7]!.figures[0]! - 280)).toBeLessThan(6);
  });

  it('keeps the pivot when only the outer probes touch a keeper in the same colour', () => {
    const project = ({x, y}: Point, z: number) => ({
      x: y + 20,
      y: 80 + 0.5 * x - 0.65 * (z - table.rodHeight),
    });
    const {rectangle, locate} = scene(project);
    const keeper = table.rods[0]!;
    const defence = table.rods[1]!;
    const shift = 180;
    const keeperPivot = project({x: keeper.x, y: defence.figures[0]! + shift}, table.rodHeight);
    rectangle(keeperPivot.x, keeperPivot.y, 29, 53, colors.home);
    for (const y of defence.figures) {
      const pivot = project({x: defence.x, y: y + shift}, table.rodHeight);
      rectangle(pivot.x, pivot.y, 29, 48, colors.home);
    }
    const result = locate()[1]!;
    expect(result.seen).toEqual([true, true]);
    expect(Math.abs(result.figures[0]! - defence.figures[0]! - shift)).toBeLessThan(5);
  });

  it.each([45, 60, 75])('accounts for body height from the long side at %i degrees', (angle) => {
    const radians = (angle * Math.PI) / 180;
    const project = ({x, y}: Point, z: number) => ({
      x: 30 + x * 0.55,
      y: 125 + 0.55 * (y * Math.sin(radians) - z * Math.cos(radians)),
    });
    const {rectangle, locate} = scene(project);
    const rod = table.rods[1]!;
    const shifted = rod.figures.map((y) => y + 30);
    for (const y of shifted) {
      const head = project({x: rod.x, y: y - 17}, 126);
      const foot = project({x: rod.x, y: y + 17}, 12);
      rectangle(head.x, (head.y + foot.y) / 2, 13, foot.y - head.y, colors.home);
    }
    const result = locate()[1]!;
    expect(result.seen).toEqual([true, true]);
    result.figures.forEach((y, i) => expect(Math.abs(y - shifted[i]!)).toBeLessThan(6));
    expect(result.raised).toBe(false);
  });

  it('rejects a shadow along the whole rod, and recovers the shifted figures beside it', () => {
    const {rectangle, locate} = scene(({x, y}) => ({x: x / 2 + 20, y}));
    const defense = table.rods[1]!;
    const x = defense.x / 2 + 20;
    rectangle(x, 340, 5, table.width, colors.home);
    expect(locate()[1]!.figures).toEqual([]);
    const shifted = defense.figures.map((y) => y + 145);
    for (const y of shifted) {
      rectangle(x, y, 13, table.figure.chestWidth, colors.home);
    }
    const result = locate()[1]!;
    expect(result.seen).toEqual([true, true]);
    result.figures.forEach((y, i) => expect(Math.abs(y - shifted[i]!)).toBeLessThan(5));
  });

  it('keeps both black defenders when their outer edges touch black bumpers', () => {
    const {rectangle, locate} = scene(({x, y}) => ({x: x / 2 + 20, y}));
    const rod = table.rods[1]!;
    const x = rod.x / 2 + 20;
    const expected = rod.figures.map((y) => y + 106);
    for (const [k, y] of expected.entries()) {
      rectangle(x, y, 14, table.figure.chestWidth, colors.home);
      rectangle(x, y + (k === 0 ? -25 : 25), 14, 18, colors.home);
    }
    const result = locate()[rod.index]!;
    expect(result.seen).toEqual([true, true]);
    result.figures.forEach((y, i) => expect(Math.abs(y - expected[i]!)).toBeLessThan(5));
  });

  it('uses the visible end stop to resolve which of three identical players is hidden', () => {
    const {rectangle, locate} = scene(({x, y}) => ({x: x / 2 + 20, y}));
    const rod = table.rods[2]!;
    const x = rod.x / 2 + 20;
    const expected = rod.figures.map((y) => y - 112);
    // Both visible figures also fit a shift by one whole spacing towards the centre.
    for (const y of expected.slice(1)) rectangle(x, y, 14, table.figure.chestWidth, colors.away);
    rectangle(x, expected.at(-1)! + 25, 12, 16, colors.home);
    const result = locate()[rod.index]!;
    expect(result.seen).toEqual([false, true, true]);
    expect(Math.abs(result.figures[0]! - expected[0]!)).toBeLessThan(5);
  });

  it('does not turn a standing attacker towards the camera because of a short shadow', () => {
    const project = ({x, y}: Point, z: number) => ({
      x: 20 + y,
      y: 80 + x / 2 - 0.35 * (z - table.rodHeight),
    });
    const {rectangle, locate} = scene(project);
    const rod = table.rods[5]!;
    for (const y of rod.figures) {
      const pivot = project({x: rod.x, y}, table.rodHeight);
      rectangle(pivot.x, pivot.y + 5, 25, 52, colors.home);
      rectangle(pivot.x, pivot.y + 35, 18, 8, colors.home);
    }
    expect(locate()[rod.index]!.raised).toBe(false);
  });

  it.each([1, -1])(
    'distinguishes a turned leg from an upright one with the same highlight from camera end %i',
    (end) => {
      const project = ({x, y}: Point, z: number) => {
        const along = end * (x - table.length / 2);
        const above = z - table.rodHeight;
        return {
          x: 360 + end * (y - table.width / 2) * (1 + (along + above) / 1000),
          y: 360 + along * 0.5 - above * 0.4,
        };
      };
      const position = (angle: number, highlight = true, rod = table.rods[3]!) => {
        const {drawRod, locate} = scene(project);
        drawRod(rod, end * angle, highlight);
        return locate()[rod.index]!;
      };
      expect(position(0).raised).toBe(false);
      expect(position(90)).toMatchObject({raised: true, raisedForward: end === 1});
      expect(position(90, false)).toMatchObject({raised: true, raisedForward: end === 1});
      expect(position(-60, false)).toMatchObject({raised: true, raisedForward: end === -1});

      const bright = table.rods[4]!;
      expect(position(0, false, bright).raised).toBe(false);
      // At 45° the foot can still pin the ball against the field.
      expect(position(-45, false, bright).raised).toBe(false);
      expect(position(120, false, bright)).toMatchObject({raised: true, raisedForward: end === -1});
      expect(position(-60, false, bright)).toMatchObject({raised: true, raisedForward: end === 1});
    },
  );

  it.each([1, -1])('keeps dark defenders facing the lens past horizontal from end %i', (end) => {
    const rod = table.rods[1]!;
    const project = ({x, y}: Point, z: number) => {
      const along = end * (x - rod.x);
      const above = z - table.rodHeight;
      return {
        x: 360 + end * (y - table.width / 2) * (1 + (along + above) / 1000),
        y: 360 + along * 0.5 - above * 0.4,
      };
    };
    const {drawRod, rectangle, locate} = scene(project);
    const turn = (angle: number) => {
      rectangle(360, 360, 720, 720, field);
      drawRod(rod, end * angle);
      return locate()[rod.index]!;
    };
    expect(turn(0).raised).toBe(false);
    expect(turn(-60)).toMatchObject({raised: true, raisedForward: end === -1});
    for (const angle of [100, 110]) {
      expect(turn(angle)).toMatchObject({raised: true, raisedForward: end === 1});
    }
  });

  it.each([1, -1])('finds a compact, dark figure with an indistinct toe from end %i', (end) => {
    const project = ({x, y}: Point, z: number) => ({
      x: 360 + end * (y - table.width / 2),
      y: 360 + (end * (x - table.length / 2)) / 2 - 0.35 * (z - table.rodHeight),
    });
    const {rectangle, locate} = scene(project);
    const rod = table.rods[5]!;
    for (const y of rod.figures) {
      // The end-on silhouette stops before the projected standing toe.
      const pivot = project({x: rod.x, y}, table.rodHeight);
      rectangle(pivot.x, pivot.y, table.figure.footWidth, 28, colors.home);
    }
    expect(locate()[rod.index]).toMatchObject({raised: true, raisedForward: end === -1});
  });

  it.each([1, -1])('distinguishes a raised leg from a possible pin in end-on view %i', (end) => {
    const rod = table.rods[6]!;
    const position = (angle: number, heightScale: number) => {
      const project = ({x, y}: Point, z: number) => {
        const along = end * (x - rod.x) + 300;
        const above = z - table.rodHeight;
        return {
          x: 360 + end * (y - table.width / 2) * (1 + (along + above) / 1000),
          y: 360 + along * 0.5 - above * heightScale,
        };
      };
      const {drawRod, locate} = scene(project);
      drawRod(rod, end * angle);
      return (ball: Point | null = null) => locate(ball)[rod.index]!;
    };
    const y = rod.figures[0]!;
    const close = {x: rod.x - end * 40, y};
    const far = {x: rod.x - end * 150, y};
    const folded = position(-60, 0.3);
    expect(folded().raised).toBe(false);
    expect(folded(close).raised).toBe(false);
    expect(folded(far)).toMatchObject({raised: true, raisedForward: end === 1});

    // The visible gap underneath a lifted foot is stronger evidence.
    const swing = position(-70, 0.5);
    expect(swing()).toMatchObject({raised: true, raisedForward: end === 1});
    expect(swing(close).raised).toBe(false);

    // Past horizontal the foreshortened leg can point the other way.
    const over = position(115, 0.55);
    expect(over(far)).toMatchObject({raised: true, raisedForward: end === -1});
  });

  it.each([1, -1])('keeps the direction relative to each team from camera end %i', (end) => {
    const project = ({x, y}: Point, z: number) => ({
      x: 360 + end * (y - table.width / 2),
      y: 360 + (end * (x - table.length / 2)) / 2 - 0.22 * (z - table.rodHeight),
    });
    const {rectangle, locate} = scene(project);
    for (const i of [1, 2, 5, 6]) {
      const rod = table.rods[i]!;
      // Both attack rows point into the field. The defenders point at their own goals.
      const toward = i === 1 || i === 2 ? -1 : 1;
      for (const y of rod.figures) {
        const centre = project({x: rod.x + toward * 15, y}, table.rodHeight);
        rectangle(centre.x, centre.y, 26, 57, colors[rod.team]);
      }
    }
    const result = locate();
    for (const i of [1, 2, 5, 6]) {
      expect(result[i]!.raised).toBe(true);
      expect(result[i]!.raisedForward).toBe(i === 2 || i === 5);
    }
  });

  it('does not break a tie between two equally plausible raised directions arbitrarily', () => {
    const {rectangle, locate} = scene(({x, y}) => ({x: x / 2 + 20, y}));
    const rod = table.rods[5]!;
    for (const y of rod.figures) rectangle(rod.x / 2 + 20, y, 80, 24, colors.home);
    const result = locate()[rod.index]!;
    expect(result.seen).toEqual([true, true, true]);
    expect(result.raised).toBe(false);
  });

  it.each([1, -1])('recognises repeated coloured boots beyond white shorts from end %i', (end) => {
    const rod = table.rods[2]!;
    const project = ({x, y}: Point) => ({x: y, y: 360 + (end * (x - rod.x)) / 2});
    const {rectangle, locate} = scene(project);
    for (const y of rod.figures) {
      rectangle(y, 360, 28, 16, colors.away);
      rectangle(y, 360 - end * 17, 22, 20, {r: 230, g: 230, b: 230});
      rectangle(y, 360 - end * 32, 22, 12, colors.away);
    }
    expect(locate()[rod.index]).toMatchObject({raised: true, raisedForward: true});
  });

  it('rejects a painted line across a row and a single isolated boot', () => {
    const rod = table.rods[2]!;
    const {rectangle, locate} = scene(({x, y}) => ({x: y, y: 360 + (x - rod.x) / 2}));
    const white = {r: 230, g: 230, b: 230};
    for (const y of rod.figures) {
      rectangle(y, 360, 28, 16, colors.away);
      rectangle(y, 328, 22, 12, colors.away);
    }
    rectangle(340, 343, table.width, 20, white);
    expect(locate()[rod.index]!.raised).toBe(false);
    rectangle(340, 343, table.width, 20, field);
    rectangle(rod.figures[0]!, 343, 22, 20, white);
    expect(locate()[rod.index]!.raised).toBe(false);
  });

  it('keeps the direction when overhead light changes the saturation of the boots', () => {
    const rod = table.rods[2]!;
    const {rectangle, locate} = scene(({x, y}) => ({x: y, y: 360 + (x - rod.x) / 2}));
    for (const y of rod.figures) {
      rectangle(y, 360, 24, 42, colors.away);
      rectangle(y, 388, 22, 18, {r: 206, g: 253, b: 43});
    }
    expect(locate()[rod.index]).toMatchObject({raised: true, raisedForward: false});
  });

  it.each([1, -1])(
    'uses an inclined dark leg when a flat boot overlaps the body from end %i',
    (end) => {
      const rod = table.rods[1]!;
      const project = ({x, y}: Point, z: number) => ({
        x: y,
        y: 360 + end * (x - rod.x) * 0.5 - (z - table.rodHeight) * 0.45,
      });
      const {drawRod, locate} = scene(project);
      drawRod(rod, end * 60);
      expect(locate()[rod.index]).toMatchObject({raised: true, raisedForward: end === 1});
    },
  );

  it('recognises raised feet pointing towards either goal', () => {
    const {rectangle, locate} = scene(({x, y}) => ({x: x / 2 + 20, y}));
    for (const index of [1, 5]) {
      const rod = table.rods[index]!;
      const sign = index === 1 ? 1 : -1;
      for (const y of rod.figures) {
        rectangle(rod.x / 2 + 20 + sign * 7.5, y, 57, 25, colors.home);
      }
    }
    const result = locate();
    expect(result[1]!.raised).toBe(true);
    expect(result[1]!.raisedForward).toBe(true);
    expect(result[5]!.raised).toBe(true);
    expect(result[5]!.raisedForward).toBe(false);
  });
});
