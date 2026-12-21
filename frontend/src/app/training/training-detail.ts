import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ScoutingStore } from '../core/scouting-store';
import { TrainingEditor } from './training-editor';

@Component({
  imports: [TrainingEditor, RouterLink],
  template: `
    @if (loaded()) {
      @if (session(); as series) {
        <app-training-editor
          [stored]="true"
          [session]="series"
          [file]="file()"
          (saved)="!$event.hasVideo && file.set(null)"
          (closed)="back()"
        />
      } @else {
        <section class="page narrow stack">
          <h1>Serie nicht verfügbar</h1>
          <p>Öffne die Serie auf dem Gerät und in dem Browser, in dem du sie gespeichert hast.</p>
          <a class="button" routerLink="/training">Zurück zum Training</a>
        </section>
      }
    } @else {
      <p class="page" role="status">Serie wird geladen …</p>
    }
  `,
})
export class TrainingDetail {
  private readonly store = inject(ScoutingStore);
  private readonly router = inject(Router);
  private readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id')!;
  private readonly editor = viewChild(TrainingEditor);
  protected readonly session = computed(() =>
    this.store.trainingSessions().find((s) => s.id === this.id),
  );
  protected readonly file = signal<File | null>(null);
  protected readonly loaded = signal(false);
  constructor() {
    void this.store
      .trainingVideo(this.id)
      .then((file) => this.file.set(file ?? null))
      .catch(() => {})
      .finally(() => this.loaded.set(true));
  }
  protected back() {
    void this.router.navigate(['/training']);
  }
  canLeave() {
    return !this.editor()?.dirty() || confirm('Ungespeicherte Änderungen verwerfen?');
  }
}
