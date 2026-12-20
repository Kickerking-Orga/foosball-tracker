import {TestBed} from '@angular/core/testing';
import {describe, expect, it, vi} from 'vitest';
import {TABLE} from '../vision/active-table';
import {OVERVIEW} from './simulator-camera';
import {SimulatorPanel} from './simulator-panel';
import {CAMERA_PRESETS, TableSimulator} from './table-simulator';

describe('simulator camera selection', () => {
  it('reflects presets and manual camera changes and can restore the starting view', () => {
    const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const simulator = new TableSimulator(TABLE, OVERVIEW);
    const fixture = TestBed.createComponent(SimulatorPanel);
    try {
      fixture.componentRef.setInput('simulator', simulator);
      fixture.componentRef.setInput('profile', TABLE);
      fixture.detectChanges();
      const root: HTMLElement = fixture.nativeElement;
      const select = root.querySelector('select')!;
      const selected = () => select.selectedOptions[0]!;
      const choose = (label: string) => {
        select.value = Array.from(select.options).find((o) => o.label === label)!.value;
        select.dispatchEvent(new Event('change'));
        fixture.detectChanges();
      };

      expect(selected().label).toBe('Übersicht');
      for (const preset of CAMERA_PRESETS) {
        choose(preset.label);
        const view = preset.view(TABLE);
        expect(simulator.view().azimuth).toBeCloseTo(view.azimuth);
        expect(simulator.view().elevation).toBe(view.elevation);
        expect(selected().label).toBe(preset.label);
      }

      simulator.setView({...simulator.view(), zoom: 2});
      fixture.detectChanges();
      expect(selected().label).toBe('Freie Ansicht');
      expect(selected().disabled).toBe(true);
      choose('Übersicht');
      expect(simulator.view()).toEqual(OVERVIEW);
    } finally {
      fixture.destroy();
      simulator.stop();
      context.mockRestore();
    }
  });
});
