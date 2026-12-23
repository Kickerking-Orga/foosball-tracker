import { describe, expect, it } from 'vitest';
import { readTableAnswer } from './ai-table';

const quad = (x: number) => ({
  topLeft: [x, 100],
  topRight: [900, 100],
  bottomRight: [900, 500],
  bottomLeft: [x, 500],
});

describe('answer of the vision model', () => {
  it('scales the points to the picture inside the square and accepts text around the JSON', () => {
    const answer = {
      brand: 'tornado',
      sideways: false,
      field: quad(100),
      rodEnds: quad(80),
      figures: { first: [300, 150], second: [310, 400] },
      ball: [500, 281.25],
    };
    const text = 'Here it is:\n```json\n' + JSON.stringify(answer) + '\n```';
    const reading = readTableAnswer(text, 16 / 9)!;
    expect(reading.brand).toBe('tornado');
    expect(reading.field![0]).toEqual({ x: 0.1, y: 100 / 562.5 });
    expect(reading.ball).toEqual({ x: 0.5, y: 0.5 });
    expect(reading.figures).toHaveLength(2);
    // An upright picture leaves the right side of the square empty.
    expect(readTableAnswer(text, 0.5)!.ball).toEqual({ x: 1, y: 0.28125 });
  });

  it('drops unusable values and points in the padding', () => {
    const reading = readTableAnswer(
      JSON.stringify({
        brand: 'ikea',
        field: { ...quad(100), bottomLeft: null },
        rodEnds: { ...quad(80), topLeft: [80, 700] },
        figures: null,
        ball: ['left', 3],
      }),
      16 / 9,
    );
    expect(reading).toEqual({
      brand: 'other',
      sideways: false,
      field: null,
      rodEnds: null,
      figures: null,
      ball: null,
    });
    expect(readTableAnswer('I cannot see a table.', 16 / 9)).toBeNull();
  });
});
