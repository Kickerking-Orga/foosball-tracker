import {TestBed} from '@angular/core/testing';
import {describe, expect, it, vi} from 'vitest';
import {TABLE} from '../vision/active-table';
import type {FrameResult} from '../vision/frame-analyzer';
import {framePose, type GoalChapter} from './goal-chapters';
import {LiveTable} from './live-table';
import {situationFrom, type Situation} from './situation';
import {TableSimulator} from './table-simulator';

it('takes over measured angles from a picture until a rod is turned by hand', () => {
  const rods = TABLE.rods.map((rod) => ({
    rod,
    figures: rod.figures,
    seen: rod.figures.map(() => true),
    raised: false,
    tilt: rod.index === 5 ? 0.4 : 0,
  }));
  const pose = situationFrom({rods, ball: null} as unknown as FrameResult, TABLE, 'live');
  const simulator = new TableSimulator(TABLE, {azimuth: 90, elevation: 30, zoom: 1});
  simulator.setSituation(pose);
  const turn = () => simulator['targetTurn'](TABLE.rods[5]!);
  expect(turn()).toBeCloseTo(-0.4);
  simulator.toggleRaised(5);
  expect(Math.abs(turn())).toBe(1);
  simulator.toggleRaised(5);
  expect(turn()).toBeCloseTo(0);
});

describe('paused 3D playback', () => {
  it('uses the displayed frame time and applies late seek corrections even at the same timestamp', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const render = vi
      .spyOn(TableSimulator.prototype, 'renderSituation')
      .mockImplementation(() => {});
    const fixture = TestBed.createComponent(LiveTable);
    try {
      const video = document.createElement('video');
      video.currentTime = 12.013;
      const sample = vi.fn<() => Situation | null>().mockReturnValue(null);
      const calibration = {
        corners: [
          {x: 0, y: 0},
          {x: 0, y: 1},
          {x: 1, y: 1},
          {x: 1, y: 0},
        ],
      };
      fixture.componentRef.setInput('calibration', calibration);
      fixture.componentRef.setInput('aspect', 16 / 9);
      fixture.componentRef.setInput('clockRate', 0);
      fixture.componentRef.setInput('factor', 4);
      fixture.componentRef.setInput('video', video);
      fixture.componentRef.setInput('index', {sample});
      fixture.detectChanges();

      const frame: FrameResult = {
        time: 3,
        rods: [],
        ball: null,
        tracked: null,
        goal: null,
        event: null,
        speed: 0,
        lanes: null,
        measured: null,
        positions: null,
        straightOpen: false,
      };
      fixture.componentInstance.show(frame);
      expect(render.mock.lastCall![0].offsets[4]).toBe(0);
      const corrected = {
        ...frame,
        ball: {x: 540, y: 300},
        rods: TABLE.rods.map((rod) => ({
          rod,
          figures: rod.figures.map((y) => y - 53),
          seen: rod.figures.map(() => true),
          raised: rod.index === 4,
        })),
      };
      const pose = situationFrom(corrected, TABLE, 'live');
      sample.mockReturnValue(pose);
      fixture.componentInstance.show(corrected);
      expect(sample).toHaveBeenLastCalledWith(12);
      expect(render).toHaveBeenLastCalledWith(pose, calibration, undefined);
      expect(render.mock.lastCall![0].tilts![4]).not.toBe(0);

      // An active replay has its own confirmed flight, even if the global scan has a different pose.
      const goal: GoalChapter = {
        start: 8,
        release: 12,
        at: 12.2,
        confirmed: 12.6,
        end: 13,
        shot: null,
        team: 'home',
        poses: [framePose({...corrected, ball: {x: 720, y: 310}}, 12)],
      };
      fixture.componentRef.setInput('goal', goal);
      fixture.detectChanges();
      fixture.componentInstance.show(corrected);
      expect(render.mock.lastCall![0].ball).toEqual({x: 720, y: 310});
    } finally {
      fixture.destroy();
      vi.restoreAllMocks();
    }
  });
});
