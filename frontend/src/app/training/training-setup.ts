import {
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  afterRenderEffect,
  viewChild,
  type ElementRef,
} from '@angular/core';
import { ActivatedRoute, type ParamMap } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { ScoutingStore } from '../core/scouting-store';
import { gameScenes, sceneClock } from '../games/scenes';
import { clockLabel } from '../live/goal-chapters';
import type { VideoIndex } from '../live/video-index';
import { LIVE_PROFILE } from '../live/examples';
import { Icon } from '../shared/icon';
import { TEAM_LABELS, type Team } from '../vision/table';
import type { Calibration } from '../vision/calibration';
import { PASS_LINE_LABELS, ZONE_LABELS, ZONES, type Zone } from '../vision/scouting';
import {
  attemptsFor,
  configOf,
  DRILLS,
  DEFENCES,
  RESULTS,
  type TrainingConfig,
  type Drill,
} from './training';
import type { TrainingRun } from './training-run';
import { localGermanVoice } from './target-voice';

export interface SeriesRequest {
  config: TrainingConfig;
  beep: boolean;
  voice: SpeechSynthesisVoice | null;
  start: number;
  end: number;
}

@Component({
  selector: 'app-training-setup',
  imports: [Icon],
  templateUrl: './training-setup.html',
  styleUrl: './training-setup.css',
})
export class TrainingSetup {
  readonly run = input.required<TrainingRun>();
  readonly index = input.required<VideoIndex>();
  readonly ready = input.required<boolean>();
  readonly calibration = input<Calibration | null>(null);
  readonly videoKey = input<string | null>(null);
  readonly time = input(0);
  readonly duration = input(0);
  readonly factor = input(1);
  readonly begin = output<SeriesRequest>();
  readonly finish = output<void>();
  protected readonly store = inject(ScoutingStore);
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap);
  protected readonly drills = Object.entries(DRILLS);
  protected readonly defences = Object.entries(DEFENCES);
  protected readonly names = DRILLS;
  protected readonly results = RESULTS;
  protected readonly labels = TEAM_LABELS;
  protected readonly teams: Team[] = ['home', 'away'];
  protected readonly zones = ZONES;
  protected readonly zoneLabel = ZONE_LABELS;
  protected readonly clock = clockLabel;
  protected readonly config = signal<TrainingConfig>({
    team: 'home',
    drill: '5-3',
    target: 'middle',
    playerId: null,
    partnerId: null,
    count: 10,
    defence: 'none',
    table: inject(LIVE_PROFILE).name,
  });
  protected readonly beep = signal(false);
  protected readonly random = computed(
    () => !this.videoKey() && this.config().drill === 'shot' && !!this.config().randomTargets,
  );
  protected readonly voice = signal<SpeechSynthesisVoice | null>(null);
  protected readonly speak = signal(false);
  protected readonly start = signal(0);
  protected readonly stop = signal<number | null>(null);
  protected readonly end = computed(
    () => this.stop() ?? (this.duration() || Math.max(this.index().progress(), this.time())),
  );
  protected readonly paired = computed(() => this.config().drill.startsWith('2-'));
  protected readonly valid = computed(() => {
    const { count, playerId, partnerId } = this.config();
    return (
      Number.isInteger(count) &&
      count >= 1 &&
      count <= 500 &&
      (!playerId || !!this.store.player(playerId)) &&
      (!partnerId || !!this.store.player(partnerId))
    );
  });
  protected readonly countInFile = computed(() => {
    const c = this.config(),
      stats = this.index().teams()?.[c.team];
    return stats
      ? attemptsFor(stats, c, this.factor()).filter(
          (a) => a.time >= this.start() && a.time <= this.end(),
        ).length
      : 0;
  });
  protected readonly adding = signal(false);
  protected readonly addError = signal('');
  protected readonly repeated = signal(false);
  protected readonly example = signal('');
  private readonly cueDisplay = viewChild<ElementRef<HTMLElement>>('cueDisplay');
  constructor() {
    // The setup pane may still be scrolled to its start button. Reveal the
    // target once when the counter appears, without scrolling after every shot.
    afterRenderEffect(() =>
      this.cueDisplay()?.nativeElement.scrollIntoView?.({ block: 'nearest' }),
    );
    effect((cleanup) => {
      if (!this.random()) return;
      const update = () => this.voice.set(localGermanVoice());
      update();
      const speech = globalThis.speechSynthesis;
      speech?.addEventListener('voiceschanged', update);
      cleanup(() => speech?.removeEventListener('voiceschanged', update));
    });
    effect(() => {
      this.videoKey();
      this.start.set(0);
      this.stop.set(null);
    });
    let generation = 0;
    effect(() => {
      const params = this.params();
      const seq = ++generation;
      void this.store.ready.then(() => {
        if (seq !== generation || this.run().session()) return;
        const id = params?.get('player');
        const game = this.store.game(params?.get('game') ?? '');
        const prior = this.store.trainingSessions().find((s) => s.id === params?.get('repeat'));
        this.example.set('');
        if (prior) {
          this.config.set(configOf(prior));
          this.repeated.set(true);
          window.scrollTo({ top: 0 });
        } else if (game && params) {
          const scene = gameScenes(game).find(
            (s) =>
              s.time === Number(params.get('at')) &&
              s.team === params.get('team') &&
              s.kind === params.get('kind'),
          );
          if (!scene?.practice || !scene.team) return;
          const { drill, partner, target, line } = scene.practice;
          this.patch({
            playerId: scene.playerId,
            partnerId: partner ?? null,
            team: scene.team,
            drill,
            randomTargets: false,
            target: target ?? 'middle',
          });
          this.example.set(
            game.title +
              ' · ' +
              sceneClock(game, scene.time) +
              (line ? ' · ' + PASS_LINE_LABELS[line] : ''),
          );
          this.repeated.set(false);
          window.scrollTo({ top: 0 });
        } else if (id && this.store.player(id)) {
          const partner = params?.get('partner');
          this.patch({
            ...preset(params!),
            randomTargets: false,
            playerId: id,
            partnerId: partner && this.store.player(partner) ? partner : null,
          });
          this.repeated.set(false);
          window.scrollTo({ top: 0 });
        }
      });
    });
  }

  protected color(team: Team) {
    const c = this.calibration();
    const rgb = team === 'home' ? c?.homeColor : c?.awayColor;
    return rgb ? 'rgb(' + [rgb.r, rgb.g, rgb.b].join(',') + ')' : null;
  }

  protected patch(update: Partial<TrainingConfig>) {
    this.config.update((old) => {
      const c = { ...old, ...update };
      if (!c.drill.startsWith('2-') || c.partnerId === c.playerId) c.partnerId = null;
      return c;
    });
  }

  protected drill(id: string) {
    if (this.config().drill !== id) this.example.set('');
    this.patch({ drill: id as Drill });
  }

  protected async add(field: HTMLInputElement) {
    const name = field.value.trim();
    if (!name || this.adding()) return;
    this.adding.set(true);
    this.addError.set('');
    const partner = this.paired() && !!this.config().playerId;
    try {
      const p = await this.store.addPlayer(name, this.paired() && !partner ? 'defense' : 'attack');
      this.patch(partner ? { partnerId: p.id } : { playerId: p.id });
      field.value = '';
    } catch {
      this.addError.set('Spieler konnte nicht angelegt werden.');
    } finally {
      this.adding.set(false);
    }
  }

  protected submit() {
    const config = configOf(this.config());
    // Imported files have no live cue timeline. Use the fixed target shown in the form.
    if (!this.random()) delete config.randomTargets;
    this.begin.emit({
      config,
      voice: this.random() && this.speak() ? this.voice() : null,
      beep: this.beep(),
      start: this.start(),
      end: this.end(),
    });
  }
}

/** A recommendation can prefill the exercise. Starting the camera still requires a click. */
export function preset(params: ParamMap): Partial<TrainingConfig> {
  const patch: Partial<TrainingConfig> = {};
  const drill = params.get('drill'),
    defence = params.get('defence'),
    team = params.get('team');
  const target = params.get('target'),
    count = Number(params.get('count'));
  if (drill && Object.hasOwn(DRILLS, drill)) patch.drill = drill as Drill;
  if (defence && Object.hasOwn(DEFENCES, defence))
    patch.defence = defence as TrainingConfig['defence'];
  if (team === 'home' || team === 'away') patch.team = team;
  if (target && ZONES.includes(target as Zone)) patch.target = target as Zone;
  if (Number.isInteger(count) && count >= 1 && count <= 500) patch.count = count;
  return patch;
}
