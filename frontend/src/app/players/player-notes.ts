import {Component, computed, inject, input, signal} from '@angular/core';
import {formatDate} from '../core/format';
import type {GameVideo, NoteKind, StoredNote} from '../core/models';
import {SceneService} from '../core/scene-service';
import {playerShares} from '../core/player-data';
import {ScoutingStore} from '../core/scouting-store';
import {sceneClock} from '../games/scenes';
import {Icon} from '../shared/icon';
import {insightEvidence, type Certainty, type Insight} from './insights';

const KIND_LABELS: Record<NoteKind, string> = {strength: 'Stärke', weakness: 'Schwäche'};
/** Areas to choose from for notes written by hand; the automatic ones use the first four. */
const AREAS = [
  'Schuss',
  'Pass 5→3',
  'Torwart',
  'Abwehr',
  'Ballkontrolle',
  'Taktik',
  'Kopf',
  'Allgemein',
];
/** A finding from games none of the player's last this many games showed is out of date. */
const RECENT_GAMES = 3;

/** A scene that shows a finding, in one of the player's games. */
interface FindingScene {
  key: string;
  gameId: string;
  game: string;
  clock: string;
  label: string;
  time: number;
  video: GameVideo | undefined;
}

/** One automatic finding: from all data so far and/or from single games, shown once. */
interface Finding {
  key: string;
  kind: NoteKind;
  area: string;
  /** From all data if it shows there, else from the latest game. */
  text: string;
  overall: boolean;
  certainty: Certainty | null;
  n: number | null;
  games: number;
  /** Shown in earlier games, but not in the latest ones. */
  stale: boolean;
  /** The saved findings of single games. */
  notes: StoredNote[];
  scenes: FindingScene[];
}

/**
 * Strengths and weaknesses of a player: the picture from all data so far, what single games
 * showed – with the scenes it rests on –, and notes written by hand.
 */
@Component({
             selector: 'app-player-notes',
             imports: [Icon],
             template: `
               <section class="card stack">
                 <h2>Stärken & Schwächen</h2>
                 @for (kind of kinds; track kind) {
                   <div class="stack">
                     <h3 class="note-heading" [class]="'note-' + kind">{{ kindLabels[kind] }}n</h3>
                     <ul class="note-list">
                       @for (found of findings(); track found.key + found.kind) {
                         @if (found.kind === kind) {
                           <li [class]="'note-' + kind" [class.stale]="found.stale">
                  <span class="note-area">
                    {{ found.area }}
                    @if (found.certainty) {
                      <span
                        class="certainty"
                        [class]="found.certainty"
                        [attr.title]="'aus ' + found.n + ' Szenen'"
                      >
                        {{ found.certainty }}
                      </span>
                    }
                  </span>
                             <span>{{ found.text }}</span>
                             <span class="row">
                    <span class="muted small">{{ origin(found) }}</span>
                               @if (found.notes.length > 0) {
                                 <button
                                   type="button"
                                   class="icon-btn ghost"
                                   aria-label="In Spielen Erkanntes verwerfen"
                                   (click)="dismiss(found)"
                                 >
                        <app-icon name="trash" [size]="16"/>
                      </button>
                               }
                  </span>
                             @if (found.scenes.length > 0) {
                               <details>
                                 <summary class="small">Szenen ({{ found.scenes.length }})</summary>
                                 <ul class="scene-list">
                                   @for (scene of found.scenes; track scene.key) {
                                     <li>
                                       <span class="muted">{{ scene.clock }}</span>
                                       <span
                                       >{{ scene.label }}
                                         <span class="muted small">· {{ scene.game }}</span></span
                                       >
                                       @if (scenes.canShow(scene.gameId, scene.time, scene.video)) {
                                         <button type="button" class="link small" (click)="show(scene)">
                                           ansehen
                                         </button>
                                       } @else {
                                         <span class="muted small">live</span>
                                       }
                                     </li>
                                   }
                                 </ul>
                               </details>
                             }
                           </li>
                         }
                       }
                       @for (note of manual(); track note.id) {
                         @if (note.kind === kind) {
                           <li [class]="'note-' + kind">
                             <span class="note-area">{{ note.area }}</span>
                             <span>{{ note.text }}</span>
                             <span class="row">
                    <span class="muted small">notiert {{ date(note.createdAt) }}</span>
                    <button
                      type="button"
                      class="icon-btn ghost"
                      aria-label="Notiz löschen"
                      (click)="store.deleteNote(note.id)"
                    >
                      <app-icon name="trash" [size]="16"/>
                    </button>
                  </span>
                           </li>
                         }
                       }
                     </ul>
                     @if (empty()[kind]) {
                       <p class="muted small">Noch keine.</p>
                     }
                   </div>
                 }
                 <p class="muted small">
                   „deutlich“, „wahrscheinlich“ oder „unsicher“: wie gut die Szenen die Aussage tragen. Blasse
                   Einträge zeigten die letzten {{ recentGames }} Spiele nicht mehr.
                 </p>

                 <div class="stack note-form">
                   <strong class="small">Notiz hinzufügen</strong>
                   <div class="segmented">
                     @for (kind of kinds; track kind) {
                       <button type="button" [class.active]="newKind() === kind"
                         [attr.aria-pressed]="newKind() === kind" (click)="newKind.set(kind)">
                         {{ kindLabels[kind] }}
                       </button>
                     }
                   </div>
                   <select aria-label="Bereich" (change)="newArea.set(value($event))">
                     @for (area of areas; track area) {
                       <option [value]="area" [selected]="area === newArea()">{{ area }}</option>
                     }
                   </select>
                   <input
                     type="text"
                     maxlength="500"
                     placeholder="z. B. Zieht fast immer zur Bande"
                     aria-label="Notiz"
                     [value]="newText()"
                     (input)="newText.set(value($event))"
                     (keydown.enter)="add()"
                   />
                   <button type="button" class="primary" [disabled]="!newText().trim()" (click)="add()">
                     Hinzufügen
                   </button>
                 </div>
               </section>
             `,
           })
export class PlayerNotes {
  readonly playerId = input.required<string>();
  /** Found in all games and recordings added up. */
  readonly overall = input<Insight[]>([]);

  protected readonly store = inject(ScoutingStore);
  protected readonly scenes = inject(SceneService);
  protected readonly kinds: NoteKind[] = ['strength', 'weakness'];
  protected readonly kindLabels = KIND_LABELS;
  protected readonly areas = AREAS;
  protected readonly recentGames = RECENT_GAMES;
  protected readonly newKind = signal<NoteKind>('weakness');
  protected readonly newArea = signal(AREAS[0]!);
  protected readonly newText = signal('');
  protected readonly date = (iso: string) => formatDate(iso.slice(0, 10));

  private readonly notes = computed(() => {
    this.store.notes();
    return this.store.notesOf(this.playerId());
  });
  private readonly games = computed(() => {
    this.store.games();
    return this.store.gamesOf(this.playerId());
  });
  protected readonly manual = computed(() => this.notes().filter((n) => n.source === 'manual'));
  protected readonly findings = computed<Finding[]>(() => {
    const groups = new Map<string, Finding>();
    // Fresh lists per group: notes are pushed into them below.
    const fresh = () => ({games: 0, stale: false, notes: [] as StoredNote[], scenes: []});
    for (const insight of this.overall()) {
      groups.set(`${insight.key}|${insight.kind}`, {...insight, ...fresh(), overall: true});
    }
    // Newest first, so a group without the overall finding shows the latest game's text.
    for (const note of this.notes().filter((n) => n.source === 'auto')) {
      const key = note.insightKey ?? note.text;
      const group = groups.get(`${key}|${note.kind}`) ?? {
        key,
        kind: note.kind,
        area: note.area,
        text: note.text,
        overall: false,
        certainty: null,
        n: null,
        ...fresh(),
      };
      group.notes.push(note);
      group.games = new Set(group.notes.map((n) => n.gameId)).size;
      groups.set(`${key}|${note.kind}`, group);
    }
    const recent = new Set(
      this.games()
        .slice(0, RECENT_GAMES)
        .map((g) => g.id),
    );
    return [...groups.values()]
      .map((found) => ({
        ...found,
        stale:
          !found.overall &&
          this.games().length >= RECENT_GAMES &&
          !found.notes.some((n) => n.gameId && recent.has(n.gameId)),
        scenes: this.scenesOf(found.key, found.kind),
      }))
      .sort((a, b) => Number(a.stale) - Number(b.stale) || b.games - a.games);
  });
  protected readonly empty = computed(() => {
    const has = (kind: NoteKind) =>
      this.findings().some((f) => f.kind === kind) || this.manual().some((n) => n.kind === kind);
    return {strength: !has('strength'), weakness: !has('weakness')};
  });

  protected origin(found: Finding): string {
    const games =
      found.games > 0 ? `in ${found.games} ${found.games === 1 ? 'Spiel' : 'Spielen'} erkannt` : '';
    const stale = found.stale ? 'zuletzt nicht mehr' : '';
    return [found.overall ? 'aus allen Daten' : '', games, stale].filter(Boolean).join(' · ');
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }

  protected async add(): Promise<void> {
    const text = this.newText().trim();
    if (!text) {
      return;
    }
    await this.store.addNote(this.playerId(), this.newKind(), this.newArea(), text);
    this.newText.set('');
  }

  protected async dismiss(found: Finding): Promise<void> {
    for (const note of found.notes) {
      await this.store.deleteNote(note.id);
    }
  }

  protected show(scene: FindingScene): void {
    void this.scenes.show(scene);
  }

  /** The scenes of all the player's games that show a finding, newest game first. */
  private scenesOf(key: string, kind: NoteKind): FindingScene[] {
    return this.games().flatMap((game) =>
                                  playerShares(game, this.playerId())
                                    .flatMap((share) =>
                                               insightEvidence(key, kind, share.own, share.positions.defense ? share.opponent : null),
                                    )
                                    .map((e) => ({
                                      key: `${game.id}-${e.time}`,
                                      gameId: game.id,
                                      game: game.title,
                                      clock: sceneClock(game, e.time),
                                      label: e.opponent ? `Gegner: ${e.label}` : e.label,
                                      time: e.time,
                                      video: game.data.video,
                                    })),
    );
  }
}
