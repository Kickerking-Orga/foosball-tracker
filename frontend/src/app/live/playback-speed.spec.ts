import {TestBed} from '@angular/core/testing';
import {describe, expect, it} from 'vitest';
import {PlaybackSpeed} from './playback-speed';

describe('player speed', () => {
  it('offers the four media rates, including one tenth, and shows the chosen value', () => {
    const fixture = TestBed.createComponent(PlaybackSpeed);
    fixture.componentRef.setInput('rate', 1);
    const changes: number[] = [];
    fixture.componentInstance.changed.subscribe((rate) => {
      changes.push(rate);
      fixture.componentRef.setInput('rate', rate);
    });
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const buttons = Array.from(root.querySelectorAll('button'));
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(['0,1×', '0,25×', '0,5×', '1×']);
    for (const button of buttons) {
      button.click();
      fixture.detectChanges();
      expect(root.querySelectorAll('[aria-pressed=true]')).toHaveLength(1);
      expect(button.getAttribute('aria-pressed')).toBe('true');
    }
    expect(changes).toEqual([0.1, 0.25, 0.5, 1]);
  });
});
