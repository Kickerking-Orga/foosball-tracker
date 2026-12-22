import {Component, computed, inject, input, model, signal} from '@angular/core';
import {GARLANDO, TABLE, TORNADO, tableForStyle} from '../vision/active-table';
import {exampleFrom, LIVE_PROFILE} from './examples';
import {DEFAULT_APPEARANCE, type TableAppearance} from './table-renderer';
import {DEFAULT_TABLE_STYLE, TABLE_STYLES, type TableStyle} from './table-styles';

@Component({
  selector: 'app-table-materials',
  template: ` <details class="card">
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
    <div class="geometry">
      <label for="table-profile"> Tischprofil für Analyse und Simulator </label>
      <div>
        <select id="table-profile" #profile (change)="selected.set(profile.value)">
          @for (item of profiles; track item.id) {
            <option [value]="item.id" [selected]="selected() === item.id">
              {{ item.table.name }} · {{ item.table.rods[0]!.figures.length }}
              {{ item.table.rods[0]!.figures.length === 1 ? 'Figur' : 'Figuren' }} im Tor
            </option>
          }
        </select>
        <a [href]="profileLink()" target="_blank" rel="noopener">In neuem Tab öffnen ↗</a>
      </div>
      <p>Hier aktiv · {{ active.name }} · {{ active.length }} × {{ active.width }} mm</p>
    </div>
    <p>
      Der Stil ändert die Optik. Die Maße und die Anzahl der Figuren folgen dem Tischprofil.
      @if (suggestion()) {
        Der Vorschlag beruht auf den Bildfarben.
      }
    </p>
    <div class="styles" role="group" aria-label="Tischstil">
      @for (id of styles; track id) {
        <button type="button" [attr.aria-pressed]="appearance().style === id" (click)="select(id)">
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
    .styles,
    .geometry div {
      display: flex;
      gap: 0.65rem;
      flex-wrap: wrap;
      padding-top: 1rem;
    }
    .geometry {
      padding: 1rem 0 0.75rem;
      border-bottom: 1px solid var(--border);
    }
    .geometry div {
      align-items: center;
      padding-top: 0.5rem;
      font-size: 0.84rem;
    }
    select {
      flex: 1;
      min-width: min(100%, 12rem);
      font-size: inherit;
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
  protected readonly active = inject(LIVE_PROFILE);
  protected readonly profiles = [
    {id: DEFAULT_TABLE_STYLE, table: TABLE},
    {id: 'garlando', table: GARLANDO},
    {id: 'tornado', table: TORNADO},
  ];
  protected readonly selected = signal(
    this.profiles.find((p) => p.table === this.active)?.id ?? DEFAULT_TABLE_STYLE,
  );
  protected readonly profileLink = computed(() => {
    const example = exampleFrom(location.search);
    const style = this.appearance().style;
    const choice = this.selected();
    const params = new URLSearchParams({
      table: tableForStyle(choice) === tableForStyle(style) ? style : choice,
    });
    if (example) params.set('example', example.id);
    return '?' + params;
  });
  protected readonly presets = TABLE_STYLES;
  protected readonly names = {
    leonhart: 'Leonhart',
    ullrich: 'Ullrich',
    garlando: 'Garlando',
    tornado: 'Tornado',
  };
  protected readonly styles = Object.keys(TABLE_STYLES) as TableStyle[];
  protected readonly parts = [
    {id: 'wood', label: 'Korpus'},
    {id: 'trim', label: 'Rahmen'},
    {id: 'surface', label: 'Spielfeld'},
  ] as const;
  protected select(style: TableStyle) {
    if (style !== this.appearance().style) this.appearance.set(TABLE_STYLES[style]);
    this.selected.set(this.profiles.find((p) => p.table === tableForStyle(style))!.id);
  }
  protected change(id: Exclude<keyof TableAppearance, 'style'>, event: Event) {
    this.appearance.update((s) => ({...s, [id]: (event.target as HTMLInputElement).value}));
  }
}
