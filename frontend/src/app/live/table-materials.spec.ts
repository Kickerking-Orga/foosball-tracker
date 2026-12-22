import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { TableMaterials } from './table-materials';
import { TABLE_STYLES } from './table-styles';

describe('table materials', () => {
  it('opens geometry changes in a new tab and preserves the chosen recording', () => {
    const previous = location.href;
    try {
      history.replaceState(null, '', '?example=gar');
      const fixture = TestBed.createComponent(TableMaterials);
      fixture.detectChanges();
      const root: HTMLElement = fixture.nativeElement;
      const select = root.querySelector('select')!;
      const link = root.querySelector('a')!;
      expect(select.value).toBe('garlando');
      expect(link.target).toBe('_blank');
      expect(link.rel).toContain('noopener');
      select.value = 'tornado';
      select.dispatchEvent(new Event('change'));
      fixture.detectChanges();
      const params = new URL(link.href).searchParams;
      expect(params.get('example')).toBe('gar');
      expect(params.get('table')).toBe('tornado');
      expect(root.textContent).toContain('Hier aktiv · Garlando');
      expect(fixture.componentInstance.appearance()).toEqual(TABLE_STYLES.leonhart);
    } finally {
      history.replaceState(null, '', previous);
    }
  });

  it('applies suggested styles on selection and omits custom colour controls', () => {
    const fixture = TestBed.createComponent(TableMaterials);
    fixture.componentRef.setInput('suggestion', 'ullrich');
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const appearance = fixture.componentInstance.appearance;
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
