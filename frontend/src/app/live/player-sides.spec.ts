import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {describe, it, expect} from 'vitest';
import {ScoutingStore} from '../core/scouting-store';
import {GameAnalysis} from './game-analysis';
import {PlayerSides} from './player-sides';
import {TABLE} from '../vision/active-table';

describe('video player assignments', () => {
  it('writes to the same lineup slots as the archive and renders both handle sides', () => {
    const players = signal([{id: 'a', name: 'Alex'}]);
    TestBed.configureTestingModule({
      providers: [{provide: ScoutingStore, useValue: {players, player: () => players()[0]}}],
    });
    const f = TestBed.createComponent(PlayerSides);
    const game = new GameAnalysis(TABLE);
    f.componentRef.setInput('game', game);
    f.componentRef.setInput('calibration', {
      corners: [
        {x: 0, y: 0},
        {x: 0, y: 1},
        {x: 1, y: 1},
        {x: 1, y: 0},
      ],
    });
    f.detectChanges();
    const root: HTMLElement = f.nativeElement;
    const tags = root.querySelectorAll<HTMLButtonElement>('.tag');
    expect(tags).toHaveLength(2);
    expect(parseFloat(tags[0]!.style.left)).toBeLessThan(parseFloat(tags[1]!.style.left));
    tags[1]!.click();
    f.detectChanges();
    const defense = root.querySelectorAll('label select')[1] as HTMLSelectElement;
    defense.value = 'a';
    defense.dispatchEvent(new Event('change'));
    f.detectChanges();
    expect(game.lineup().awayDefenseId).toBe('a');
    expect(tags[1]?.textContent).toContain('Alex');
  });
});
