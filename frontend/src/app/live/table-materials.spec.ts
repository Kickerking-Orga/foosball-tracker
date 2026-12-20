import {TestBed} from '@angular/core/testing';
import {describe, expect, it} from 'vitest';
import {TableMaterials} from './table-materials';
import {TABLE_STYLES} from './table-styles';

describe('table materials', () => {
  it('applies a suggested style only on selection and resets edited colours within that style', () => {
    const fixture = TestBed.createComponent(TableMaterials);
    fixture.componentRef.setInput('suggestion', 'leonhart');
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const appearance = fixture.componentInstance.appearance;
    expect(root.querySelector('summary')?.textContent).toContain('Leonhart');
    expect(appearance()).toEqual(TABLE_STYLES.classic);
    const buttons = Array.from(root.querySelectorAll('button'));
    const leonhart = buttons.find((button) => button.textContent?.includes('Leonhart'))!;
    leonhart.click();
    fixture.detectChanges();
    expect(leonhart.getAttribute('aria-pressed')).toBe('true');
    expect(appearance()).toEqual(TABLE_STYLES.leonhart);
    const input = root.querySelector('input')!;
    input.value = '#beec11';
    input.dispatchEvent(new Event('change'));
    fixture.componentRef.setInput('suggestion', 'ullrich');
    fixture.detectChanges();
    expect(appearance().wood).toBe('#beec11');
    buttons.find((button) => button.textContent?.includes('zurücksetzen'))!.click();
    expect(appearance()).toEqual(TABLE_STYLES.leonhart);
  });
});
