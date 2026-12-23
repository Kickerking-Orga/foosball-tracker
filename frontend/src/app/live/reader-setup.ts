import { Component, type ElementRef, inject, output, viewChild } from '@angular/core';
import { Icon } from '../shared/icon';
import { READER_MODELS, TableReader } from './table-reader';

/** Asks for the API key and the model that reads the table. */
@Component({
  selector: 'app-reader-setup',
  imports: [Icon],
  template: `
    <dialog #dialog class="replay-dialog" aria-labelledby="reader-title">
      <div class="row spread">
        <h2 id="reader-title">Tisch mit KI erkennen</h2>
        <button type="button" class="icon-btn ghost" aria-label="Schließen" (click)="dialog.close()">
          <app-icon name="close" />
        </button>
      </div>
      <p class="muted small">
        Ein Modell von Mistral liest aus einem Standbild Hersteller, Spielfeld, Stangen, Teamfarben
        und Ballfarbe. Das Bild geht dafür an Mistral, auch wenn Personen darauf zu sehen sind.
      </p>
      <form
        class="reader-form"
        method="dialog"
        (submit)="save(key.value.trim(), model.value, automatic.checked)"
      >
        <label class="field">
          API-Key von Mistral
          <input
            #key
            type="password"
            autocomplete="off"
            spellcheck="false"
            [placeholder]="
              reader.devKey()
                ? 'Auf diesem Rechner schon hinterlegt'
                : reader.serverKey()
                  ? 'Mit deinem Konto schon freigeschaltet'
                  : ''
            "
            [value]="reader.settings().key"
          />
        </label>
        <p class="muted small">
          Mit Anmeldung unter „Konto“ brauchst du keinen eigenen Schlüssel. Sonst erstellst du ihn unter
          <a href="https://console.mistral.ai/api-keys" target="_blank" rel="noopener"
            >console.mistral.ai</a
          >. Er bleibt unverschlüsselt in diesem Browser und geht nur an Mistral. Richte ihn auf
          fremden Geräten nicht ein. Ein leeres Feld löscht ihn.
        </p>
        <label class="field">
          Modell
          <select #model>
            @for (item of models; track item.id) {
              <option [value]="item.id" [selected]="item.id === reader.settings().model">
                {{ item.name }}
              </option>
            }
          </select>
        </label>
        <label class="switch">
          <input #automatic type="checkbox" [checked]="reader.settings().automatic" />
          Neue Aufnahmen ohne Nachfrage erkennen
        </label>
        <button type="submit" class="primary">Speichern</button>
      </form>
    </dialog>
  `,
})
export class ReaderSetup {
  /** The key was missing before, so the reading the user asked for can start now. */
  readonly completed = output<void>();
  protected readonly reader = inject(TableReader);
  protected readonly models = READER_MODELS;
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  open(): void {
    this.dialog().nativeElement.showModal();
  }

  protected save(key: string, model: string, automatic: boolean): void {
    const before = this.reader.ready();
    this.reader.save({ key, model, automatic });
    if (!before && this.reader.ready()) this.completed.emit();
  }
}
