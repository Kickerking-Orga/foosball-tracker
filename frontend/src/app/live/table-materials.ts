import {afterNextRender, Component, ElementRef, inject, input, model, output} from '@angular/core';
import {LIVE_PROFILE, TableChoice} from './examples';
import {DEFAULT_APPEARANCE, type TableAppearance} from './table-renderer';
import {TABLE_NAMES, TABLE_STYLES, type TableStyle} from './table-styles';

@Component({
  selector: 'app-table-materials',
  template: ` <details
    #details
    class="card"
    [open]="choice.panelOpen()"
    (toggle)="choice.panelOpen.set(details.open)"
  >
    <summary>
      3D-Tisch gestalten
      @if (suggestion(); as hint) {
        <span>
          {{ hint === appearance().style ? 'Aktiv' : 'Farbvorschlag' }} · {{ names[hint] }}
        </span>
      } @else {
        <span>{{ names[appearance().style] }}</span>
      }
    </summary>
    <p>
      Der Tisch bestimmt Farben, Maße und Figuren für Simulator und Analyse. Aktiv sind
      {{ active.length }} × {{ active.width }} mm und {{ goalFigures }}
      {{ goalFigures === 1 ? 'Figur' : 'Figuren' }} im Tor.
      @if (suggestion()) {
        Der Vorschlag beruht auf den Bildfarben.
      }
    </p>
    <div class="styles" role="group" aria-label="Tisch">
      @for (id of styles; track id) {
        <button type="button" [attr.aria-pressed]="appearance().style === id" (click)="choose(id)">
          <i
            aria-hidden="true"
            [style.background-color]="presets[id].surface"
            [style.border-color]="presets[id].trim"
            [style.border-bottom-color]="presets[id].wood"
          ></i>
          {{ names[id] }}
        </button>
      }
    </div>
    <div class="materials">
      @for (item of parts; track item.id) {
        <label>
          <input type="color" [value]="appearance()[item.id]" (change)="change(item.id, $event)" />
          {{ item.label }}
        </label>
      }
      <button
        type="button"
        class="link small"
        (click)="appearance.set(presets[appearance().style])"
      >
        Stilfarben zurücksetzen
      </button>
    </div>
  </details>`,
  styles: `
    :host {
      display: block;
      margin: 0.75rem 0;
    }
    summary span {
      display: inline-block;
      margin-left: 0.5rem;
      color: var(--accent-strong);
      font-size: 0.82rem;
    }
    .materials,
    .styles {
      display: flex;
      gap: 0.65rem;
      flex-wrap: wrap;
      padding-top: 1rem;
    }
    .styles button {
      flex: 1 1 6rem;
      padding: 0.5rem;
      font-size: 0.88rem;
    }
    .styles button[aria-pressed='true'] {
      border-color: var(--accent);
      background: var(--accent-soft);
      color: var(--accent-strong);
    }
    i {
      display: inline-block;
      width: 30px;
      height: 22px;
      border: 3px solid;
      border-bottom-width: 6px;
      border-radius: 4px;
      outline: 1px solid var(--border-strong);
    }
    p {
      margin: 0.65rem 0 0;
      color: var(--text-secondary);
      font-size: 0.82rem;
    }
    label {
      display: flex;
      align-items: center;
      gap: 0.45rem;
      font-size: 0.86rem;
    }
    input[type='color'] {
      height: 38px;
      width: 42px;
      cursor: pointer;
      background: var(--surface-raised);
      border-radius: var(--radius-sm);
      padding: 3px;
      border: 1px solid var(--border-strong);
    }
  `,
})
export class TableMaterials {
  readonly appearance = model<TableAppearance>(DEFAULT_APPEARANCE);
  readonly suggestion = input<TableStyle | null>(null);
  readonly chosen = output<TableStyle>();
  protected readonly active = inject(LIVE_PROFILE);
  protected readonly goalFigures = this.active.rods[0]!.figures.length;
  protected readonly choice = inject(TableChoice);
  protected readonly presets = TABLE_STYLES;
  protected readonly names = TABLE_NAMES;
  protected readonly styles = Object.keys(TABLE_STYLES) as TableStyle[];
  protected readonly parts = [
    {id: 'wood', label: 'Korpus'},
    {id: 'trim', label: 'Rahmen'},
    {id: 'surface', label: 'Spielfeld'},
  ] as const;

  constructor() {
    if (!this.choice.refocus) return;
    this.choice.refocus = false;
    const host: HTMLElement = inject(ElementRef).nativeElement;
    afterNextRender(() => {
      if (document.activeElement !== document.body) return;
      host.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
    });
  }

  protected choose(style: TableStyle) {
    this.chosen.emit(style);
    this.choice.refocus = this.choice.reopen !== null;
  }

  protected change(id: Exclude<keyof TableAppearance, 'style'>, event: Event) {
    this.appearance.update((s) => ({...s, [id]: (event.target as HTMLInputElement).value}));
  }
}
