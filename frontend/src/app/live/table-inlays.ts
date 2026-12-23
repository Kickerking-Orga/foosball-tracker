import type {Point} from '../vision/geometry';
import type {TableProfile} from '../vision/table';
import type {TableStyle} from './table-styles';

/** Unbranded decorative panels in field millimetres, shared by both renderers. */
export function fieldInlays({length: L, width: W, cabinet}: TableProfile, style: TableStyle) {
  const panels: {points: Point[]; color: string}[] = [];
  const {cornerRamp} = cabinet;
  if (style === 'garlando' && cornerRamp) {
    // White edge rails with bevelled corner inserts and an opening at each goal.
    const edge = 42;
    for (const side of [0, W]) {
      const dy = side === 0 ? 1 : -1;
      const at = (x: number, inset: number) => ({x, y: side + dy * inset});
      panels.push({
        color: '#f8f6ec',
        points: [at(0, 0), at(L, 0), at(L, edge), at(0, edge)],
      });
      for (const x of [0, L]) {
        const inner = x === 0 ? cornerRamp - edge : L - cornerRamp + edge;
        panels.push({
          color: '#e5e6df',
          points: [at(x, edge), at(inner, edge), at(x, cornerRamp)],
        });
      }
    }
  }
  if (style === 'tornado') {
    // A two-tone, rotationally symmetric centre badge. No text tied to a camera angle.
    for (const sign of [-1, 1]) {
      const at = (x: number, y: number) => ({x: L / 2 + sign * x, y: W / 2 + sign * y});
      panels.push(
        {
          color: '#f1ede0',
          points: [at(-100, -62), at(80, -62), at(52, -12), at(-48, -12)],
        },
        {
          color: '#b63e32',
          points: [at(-88, -57), at(71, -57), at(49, -19), at(-46, -19)],
        },
        {
          color: '#233330',
          points: [at(-83, -71), at(87, -71), at(83, -65), at(-77, -65)],
        },
      );
    }
    for (const [radius, color] of [
      [49, '#253731'],
      [45, '#ebece6'],
      [36, '#34453e'],
    ] as const) {
      const points = Array.from({length: 40}, (_, i) => {
        const a = (2 * Math.PI * i) / 40;
        return {x: L / 2 + radius * Math.cos(a), y: W / 2 + radius * Math.sin(a)};
      });
      panels.push({points, color});
    }
  }
  return panels;
}
