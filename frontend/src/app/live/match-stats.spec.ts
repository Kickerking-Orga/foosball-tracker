import { describe, it, expect } from 'vitest';
import { TABLE } from '../vision/active-table';
import { Scouting } from '../vision/scouting';
import type { FrameResult } from '../vision/frame-analyzer';
import type { ShotEvent } from '../vision/shot-detector';
import { assignSlot, MatchStats, relativeFrame } from './match-stats';
import { VideoIndex } from './video-index';
import { mediaUrl, twitchPlayer, youtubeVideo } from './stream-source';
import { editGameData } from '../games/game-review';

const five = TABLE.rods[4]!;
function frame(time: number, extras: Partial<FrameResult> = {}): FrameResult {
  return {
    time,
    ball: null,
    tracked: null,
    rods: [],
    measured: null,
    speed: 0,
    straightOpen: false,
    event: null,
    goal: null,
    positions: null,
    lanes: null,
    ...extras,
  };
}
function at(time: number, index: number, delta = 0) {
  const rod = TABLE.rods[index]!;
  return frame(time, { ball: { x: rod.x + delta, y: 260 }, lanes: { rod, lanes: [] } });
}
const event: ShotEvent = {
  kind: 'pass',
  time: 4,
  rod: five,
  bank: false,
  speedKmh: 8,
  from: { x: five.x, y: 260 },
  to: { x: five.x - 180, y: 257 },
};

describe('reviewing possession and movement', () => {
  it('distinguishes an intercepted five-to-three pass from a goal attempt', () => {
    const s = new Scouting(TABLE);
    s.add(frame(4.1, { event }));
    s.add(at(4.2, 3));
    s.add(frame(5, { event: { ...event, kind: 'shot', time: 4.9 } }));
    expect(s.snapshot().passes).toMatchObject([
      { receivedBy: 'midfield', outcome: 'intercepted', success: false },
    ]);
    expect(s.snapshot().shots).toHaveLength(1);
  });
  it('counts a sharp release and its blurred arrival as one scored shot', () => {
    const stats = new MatchStats(TABLE);
    const shot = { ...event, kind: 'shot' as const, rod: TABLE.rods[2]!, speedKmh: 20 };
    stats.add(frame(4.03, { event: shot }));
    stats.add(
      frame(4.07, {
        event: {
          ...shot,
          speedKmh: 16,
          trail: [
            { p: shot.from, t: 4 },
            { p: shot.to, t: 4.07 },
          ],
        },
      }),
    );
    stats.add(frame(4.5, { goal: 'away' }));
    expect(stats.snapshot().away.shots).toMatchObject([{ scored: true, speedKmh: 20, time: 4 }]);
  });

  it('does not count a sideways pull or an unseen reception as a lost pass', () => {
    const s = new Scouting(TABLE);
    s.add(frame(4, { event: { ...event, to: { x: five.x - 15, y: 590 } } }));
    expect(s.snapshot().passes).toHaveLength(0);
    s.add(frame(4.1, { event }));
    s.add(
      frame(5, {
        tracked: { x: TABLE.rods[2]!.x, y: 260 },
        lanes: { rod: TABLE.rods[2]!, lanes: [] },
      }),
    );
    s.add(frame(6.5));
    expect(s.snapshot().passes[0]?.outcome).toBe('unseen');
    expect(s.report().passes).toBe(0);
  });
  it('labels inferred transfers and waits for manual confirmation for player statistics', () => {
    const s = new MatchStats(TABLE);
    for (const f of [at(0, 4), at(0.1, 4), at(0.34, 2), at(0.44, 2), at(0.52, 2)]) s.add(f);
    const data = { teams: s.snapshot() };
    const p = data.teams.away.passes[0]!;
    expect(p).toMatchObject({ inferred: true, success: true, time: 0.1 });
    const revised = editGameData(
      data,
      { time: p.time!, team: 'away', kind: 'pass' },
      { action: 'success', success: true },
    );
    expect(revised.teams.away.passes[0]?.inferred).toBeUndefined();
  });
  it('requires control, no pause or shot and sustained contact to infer an interception', () => {
    for (const samples of [
      [at(0.3, 3), at(0.36, 3)],
      [at(0.3, 3), at(0.4, 3, 33), at(0.45, 3, 48)],
      [at(5, 3), at(5.1, 3), at(5.2, 3)],
      [frame(0.2, { event: { ...event, kind: 'shot' } }), at(0.3, 3), at(0.4, 3), at(0.5, 3)],
    ]) {
      const s = new Scouting(TABLE);
      for (const f of [at(0, 4), at(0.1, 4), ...samples]) s.add(f);
      expect(s.snapshot().passes).toHaveLength(0);
    }
    const s = new Scouting(TABLE);
    for (const f of [at(0, 4), at(0.1, 4), at(0.3, 3), at(0.4, 3), at(0.5, 3)]) s.add(f);
    expect(s.snapshot().passes).toMatchObject([{ inferred: true, outcome: 'intercepted' }]);
    expect(s.report().passes).toBe(0);
  });
  it('excludes a central restart after a gap and distinguishes a rebound at the three', () => {
    const s = new Scouting(TABLE);
    for (const f of [at(0, 4), at(0.16, 4), at(0.69, 3), at(0.79, 3), at(0.89, 3)]) s.add(f);
    expect(s.snapshot().passes).toHaveLength(0);
    for (const f of [at(2, 4), at(2.15, 4), at(2.42, 2), at(2.52, 2), at(2.64, 3), at(2.74, 3)])
      s.add(f);
    expect(s.snapshot().passes).toMatchObject([
      { success: false, returnedFromAttack: true, outcome: 'intercepted' },
    ]);
  });

  it('resumes a stopped scan without counting previous events twice', () => {
    const first = new MatchStats(TABLE),
      second = new MatchStats(TABLE);
    const shot = frame(5, { event: { ...event, kind: 'shot' } });
    first.add(shot);
    second.resume(first.snapshot(), 5);
    second.add(shot);
    second.add(frame(9, { event: { ...event, kind: 'shot', time: 8 } }));
    expect(second.snapshot().away.shots?.map((s) => s.time)).toEqual([4, 8]);
  });
});

describe('live sources and archive', () => {
  it('shifts shots, movement, pin and goal chapters together at record start', () => {
    const index = new VideoIndex();
    index.startLive(TABLE, 3);
    const shot: ShotEvent = { ...event, kind: 'shot', trail: [{ p: event.from, t: 4 }] };
    index.observe(frame(2, { goal: 'home' }));
    index.observe(
      frame(3.9, { estimatedPin: true, tracked: shot.from, holding: { rod: 4, tilt: 0.6 } }),
    );
    index.observe(frame(4.05, { event: shot }));
    index.observe(frame(4.5, { goal: 'away' }));
    const g = index.goals()[0]!;
    expect(g.shot?.time).toBe(1);
    expect(g.shot?.trail?.[0]?.t).toBe(1);
    expect(g.poses[0]?.holding?.tilt).toBe(0.6);
    expect(g.at).toBeCloseTo(1.05);
    expect(index.snapshot()?.away.shots?.[0]).toMatchObject({ time: 1, scored: true });
    expect(relativeFrame(frame(5, { event: shot }), 4.5).event).toBeNull();
    index.startLive(TABLE, 10);
    expect(index.goals()).toHaveLength(0);
  });
  it('moves a player between sides without duplicating them', () => {
    const previous = {
      homeAttackId: 'x',
      homeDefenseId: null,
      awayAttackId: null,
      awayDefenseId: 'y',
    };
    const next = assignSlot(previous, 'awayAttackId', 'x');
    expect(next).toEqual({ ...previous, homeAttackId: null, awayAttackId: 'x' });
    expect(previous.homeAttackId).toBe('x');
  });
  it('requires direct media and rejects credentials and platform pages', () => {
    for (const url of [
      'https://twitch.tv/game/videos',
      'https://youtu.be/abcd',
      'https://www.youtube.com/watch?v=12',
      'https://x:y@video.example.org/stream',
      'file:///movie',
      'data:,test',
    ])
      expect(() => mediaUrl(url)).toThrow();
    expect(mediaUrl(' https://example.org/a.m3u8?x=3 ').pathname).toBe('/a.m3u8');
  });

  it('finds the video and its start in every kind of YouTube link', () => {
    const id = 'I62p3YHm1-o';
    for (const [link, start] of [
      [`https://www.youtube.com/watch?v=${id}`, 0],
      [`https://m.youtube.com/watch?list=x&v=${id}&t=90s`, 90],
      [` youtu.be/${id}?si=abc&t=1h2m3s `, 3723],
      [`https://www.youtube.com/live/${id}?start=45`, 45],
      [`https://youtube.com/shorts/${id}?t=bald`, 0],
    ] as const)
      expect(youtubeVideo(link)).toEqual({ id, start });
    for (const link of [
      'https://www.youtube.com/@ITSF',
      'https://www.youtube.com/playlist?list=PL1234567890',
      `https://youtu.be/${id}"><script>`,
      `https://youtube.com.example.org/watch?v=${id}`,
      `https://example.org/watch?v=${id}`,
      '',
    ])
      expect(youtubeVideo(link)).toBeNull();
  });

  it('finds the channel, video or clip in every kind of Twitch link', () => {
    const player = 'https://player.twitch.tv/?';
    const clip = 'https://clips.twitch.tv/embed?clip=Nice-Goal_1&parent=example.org';
    for (const [link, address] of [
      ['https://www.twitch.tv/some_club', player + 'channel=some_club&parent=example.org'],
      [' twitch.tv/some_club/?x=1 ', player + 'channel=some_club&parent=example.org'],
      ['https://m.twitch.tv/some_club/home', player + 'channel=some_club&parent=example.org'],
      ['https://m.twitch.tv/videos/123?t=1h2m3s', player + 'video=v123&time=1h2m3s&parent=example.org'],
      ['https://www.twitch.tv/some_club/video/123?t=a%26b', player + 'video=v123&parent=example.org'],
      ['https://clips.twitch.tv/Nice-Goal_1', clip],
      ['https://www.twitch.tv/some_club/clip/Nice-Goal_1?filter=clips', clip],
    ])
      expect(twitchPlayer(link!, 'example.org')).toBe(address);
    for (const link of [
      'https://www.twitch.tv/',
      'https://www.twitch.tv/some_club/videos',
      'https://www.twitch.tv/some_club"><script>',
      'https://twitch.tv.example.org/some_club',
      'https://youtu.be/I62p3YHm1-o',
      '',
    ])
      expect(twitchPlayer(link, 'example.org')).toBeNull();
  });
});
