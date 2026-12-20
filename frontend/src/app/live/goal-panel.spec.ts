import {TestBed} from '@angular/core/testing';
import {describe, expect, it, vi} from 'vitest';
import type {GoalChapter} from './goal-chapters';
import {GoalPanel} from './goal-panel';
import {VideoIndex} from './video-index';

const first: GoalChapter = {
  team: 'home',
  start: 5,
  release: 9,
  at: 9.2,
  confirmed: 9.4,
  end: 10,
  poses: [],
  shot: null,
};
const second: GoalChapter = {
  team: 'away',
  start: 21,
  release: 25,
  at: 25.3,
  confirmed: 25.5,
  end: 26,
  poses: [],
  shot: null,
};

function setup() {
  const fixture = TestBed.createComponent(GoalPanel);
  const component = fixture.componentInstance;
  const index = new VideoIndex();
  index.goals.set([first, second]);
  const inputs = {
    index,
    goal: second,
    duration: 25.85,
    current: 21,
    paused: false,
    factor: 1,
    wholePlay: false,
  };
  for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
  fixture.detectChanges();
  const root: HTMLElement = fixture.nativeElement;
  const button = (text: string) =>
    Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.trim() === text)!;
  const timeline = root.querySelector<HTMLInputElement>('[aria-label="Position im Tor-Replay"]')!;
  return {fixture, component, root, button, timeline};
}

describe('goal review controls', () => {
  it('switches between a short clip and the entire interval, keeping the raw media clock', () => {
    const {fixture, component, root, button, timeline} = setup();
    expect(timeline.min).toBe('21');
    expect(timeline.max).toBe('25.85');
    const changes = vi.fn();
    component.scope.subscribe(changes);
    button('Ganzer Spielzug').click();
    expect(changes).toHaveBeenLastCalledWith(true);
    fixture.componentRef.setInput('goal', {...second, start: first.at});
    fixture.componentRef.setInput('wholePlay', true);
    fixture.componentRef.setInput('factor', 4);
    fixture.detectChanges();
    expect(timeline.min).toBe(String(first.at));
    expect(root.textContent).toContain('Ab Tor 1');
    expect(button('Ganzer Spielzug').getAttribute('aria-pressed')).toBe('true');
    button('Kurzreplay').click();
    expect(changes).toHaveBeenLastCalledWith(false);
    fixture.componentRef.setInput('goal', {...first, start: 0});
    fixture.detectChanges();
    expect(timeline.min).toBe('0');
    expect(root.textContent).toContain('Ab Videobeginn');
  });

  it('pauses, inspects, resumes and restarts the selected range', () => {
    const {fixture, component, button, timeline} = setup();
    const toggle = vi.fn();
    const inspect = vi.fn();
    const restart = vi.fn();
    component.togglePlayback.subscribe(toggle);
    component.inspect.subscribe(inspect);
    component.play.subscribe(restart);
    button('Pause').click();
    fixture.componentRef.setInput('paused', true);
    fixture.detectChanges();
    expect(toggle).toHaveBeenCalledOnce();
    timeline.value = '21.456';
    timeline.dispatchEvent(new Event('input'));
    expect(inspect).toHaveBeenLastCalledWith(21.456);
    button('Weiter').click();
    expect(toggle).toHaveBeenCalledTimes(2);
    button('Von vorn').click();
    expect(restart).toHaveBeenCalledOnce();
    button('Aufstellung').click();
    expect(inspect).toHaveBeenLastCalledWith(second.release - 0.15 + 0.002);
  });
});
