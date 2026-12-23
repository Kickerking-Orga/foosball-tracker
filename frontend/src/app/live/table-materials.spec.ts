import {TestBed} from '@angular/core/testing';
import {describe, expect, it} from 'vitest';
import {TableChoice} from './examples';
import {TableMaterials} from './table-materials';
import {TABLE_STYLES} from './table-styles';

describe('table materials', () => {
  it('names the dimensions and goal figures of the active table', () => {
    TestBed.inject(TableChoice).style.set('tornado');
    const fixture = TestBed.createComponent(TableMaterials);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toMatch(/1219 × 686 mm und 3\s+Figuren im Tor/);
  });

  it('applies suggested styles on selection and omits custom colour controls', () => {
    const fixture = TestBed.createComponent(TableMaterials);
    fixture.componentRef.setInput('suggestion', 'ullrich');
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const appearance = fixture.componentInstance.appearance;
    fixture.componentInstance.chosen.subscribe((style) => appearance.set(TABLE_STYLES[style]));
    expect(root.querySelector('summary')?.textContent).toContain('Farbvorschlag · Ullrich');
    expect(appearance()).toEqual(TABLE_STYLES.leonhart);
    const buttons = Array.from(root.querySelectorAll('button'));
    const ullrich = buttons.find((button) => button.textContent?.includes('Ullrich'))!;
    ullrich.click();
    fixture.detectChanges();
    expect(ullrich.getAttribute('aria-pressed')).toBe('true');
    expect(appearance()).toEqual(TABLE_STYLES.ullrich);
    expect(root.querySelectorAll('input[type="color"]')).toHaveLength(0);
    expect(buttons.some((button) => button.textContent?.includes('zurücksetzen'))).toBe(false);
  });
});
