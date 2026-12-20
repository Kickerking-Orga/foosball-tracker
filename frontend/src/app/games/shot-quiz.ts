import {
  Component,
  computed,
  effect,
  type ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import type { Game } from '../core/models';
import { gameParts } from '../core/player-data';
import { ScoutingStore } from '../core/scouting-store';
import { clockLabel } from '../live/goal-chapters';
import { ZONE_LABELS, ZONES, type Zone } from '../vision/scouting';
import { ROD_NAMES, TEAM_LABELS, type RodRole, type Team } from '../vision/table';
import { playerAt } from './scenes';

interface Question {
  start: number;
  cut: number;
  release: number;
  end: number;
  role: RodRole;
  zone: Zone;
}

interface Shooter {
  team: Team;
  playerId: string | null;
  shots: Question[];
}

/** Like sceneClock, time in a file is absolute. The observation can begin mid-video. */
export function quizShooters(game: Game, duration = Infinity) {
  const groups = new Map<string, Shooter>();
  const video = game.data.video;
  if (!video || !(video.slowMotion > 0)) return [];
  const factor = video.slowMotion;
  const limit = Math.min(duration, video.duration || Infinity);
  for (const part of gameParts(game)) {
    for (const team of ['home', 'away'] as const) {
      for (const shot of part.teams[team].shots ?? []) {
        if (!shot.zone || shot.time === undefined || !Number.isFinite(shot.time)) continue;
        const release = shot.time * factor;
        const start = Math.max(game.data.start ?? 0, part.from, shot.time - 2.5) * factor;
        const cut = release - 0.18 * factor;
        const end = Math.min(limit, release + 1.25 * factor);
        if (cut - start < 0.75 * factor || end - release < 0.1 * factor) continue;
        const role = shot.role ?? 'attack';
        const playerId = playerAt(part.lineup, team, role);
        const key = team + '/' + (playerId ?? '');
        const group: Shooter = groups.get(key) ?? { team, playerId, shots: [] };
        group.shots.push({ start, cut, release, end, role, zone: shot.zone });
        groups.set(key, group);
      }
    }
  }
  return [...groups.values()];
}

type Stage = 'ready' | 'watching' | 'guess' | 'replay' | 'answered';

@Component({
  selector: 'app-shot-quiz',
  templateUrl: './shot-quiz.html',
  styles: `
    .field {
      flex: 1 1 12rem;
    }
    p {
      margin: 0;
    }
    canvas {
      width: 100%;
      max-height: 44vh;
      aspect-ratio: 16/9;
      object-fit: contain;
      border-radius: var(--radius-sm);
      background: #060b08;
    }
    .result {
      color: var(--accent-strong);
    }
    .choices button {
      flex: 1;
    }
  `,
})
export class ShotQuiz {
  readonly game = input.required<Game>();
  protected readonly store = inject(ScoutingStore);
  protected readonly teams = TEAM_LABELS;
  protected readonly rods = ROD_NAMES;
  protected readonly zones = ZONES;
  protected readonly labels = ZONE_LABELS;
  protected readonly clock = clockLabel;
  protected readonly url = signal('');
  protected readonly error = signal('');
  protected readonly stage = signal<Stage>('ready');
  protected readonly score = signal(0);
  protected readonly index = signal(0);
  protected readonly answer = signal<Zone | null>(null);
  private readonly duration = signal(Infinity);
  protected readonly shooters = computed(() => quizShooters(this.game(), this.duration()));
  protected readonly picked = signal(0);
  protected readonly opponent = computed(() => this.shooters()[this.picked()]);
  protected readonly round = signal<Question[]>([]);
  protected readonly question = computed(() => this.round()[this.index()]);
  private readonly video = viewChild<ElementRef<HTMLVideoElement>>('video');
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('picture');
  private frame = 0;
  private generation = 0;

  constructor() {
    effect((cleanup) => {
      const game = this.game();
      this.error.set('');
      this.url.set('');
      this.duration.set(Infinity);
      this.round.set([]);
      this.picked.set(0);
      if (!quizShooters(game).length) return;
      let active = true;
      let url = '';
      this.store
        .video(game.id)
        .then((file) => {
          if (!active) return;
          if (!file) throw new Error();
          url = URL.createObjectURL(file);
          this.url.set(url);
        })
        .catch(() => {
          if (active) this.failed();
        });
      cleanup(() => {
        active = false;
        this.stop();
        if (url) URL.revokeObjectURL(url);
      });
    });
  }

  protected ready(video: HTMLVideoElement) {
    this.duration.set(video.duration || Infinity);
    this.reset(0);
  }

  protected reset(index: number) {
    this.stop();
    this.picked.set(index);
    const shots = [...(this.opponent()?.shots ?? [])];
    for (let i = shots.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shots[i], shots[j]] = [shots[j], shots[i]];
    }
    this.round.set(shots);
    this.index.set(0);
    this.answer.set(null);
    this.score.set(0);
    this.stage.set('ready');
  }

  protected guess(zone: Zone) {
    if (this.stage() !== 'guess' || this.answer()) return;
    if (zone === this.question().zone) this.score.update((n) => n + 1);
    this.answer.set(zone);
    void this.play();
  }

  protected next() {
    this.index.update((n) => n + 1);
    this.answer.set(null);
    void this.play();
  }

  protected failed() {
    this.stop();
    this.error.set(
      'Das lokale Spielvideo lässt sich nicht abspielen. Öffne die Übung erneut oder prüfe die Videokopie.',
    );
  }

  private stop() {
    this.generation++;
    cancelAnimationFrame(this.frame);
    this.video()?.nativeElement.pause();
  }

  protected async play() {
    this.stop();
    const generation = this.generation;
    const q = this.question();
    const reveal = !!this.answer();
    const video = this.video()!.nativeElement;
    const canvas = this.canvas()!.nativeElement;
    this.stage.set(reveal ? 'replay' : 'watching');
    // Keep the source hidden. A delayed animation frame must never reveal the answer.
    canvas.width = Math.min(1280, video.videoWidth);
    canvas.height = Math.round((canvas.width * video.videoHeight) / video.videoWidth);
    const context = canvas.getContext('2d');
    if (!context) return this.failed();
    const end = reveal ? q.end : q.cut;
    const draw = () => {
      if (this.generation !== generation) return;
      if (video.ended || video.currentTime >= end) {
        this.stop();
        this.stage.set(reveal ? 'answered' : 'guess');
        return;
      }
      if (!video.seeking && video.readyState >= 2 && video.currentTime >= q.start) {
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
      }
      this.frame = requestAnimationFrame(draw);
    };
    try {
      video.currentTime = reveal
        ? Math.max(q.start, q.release - 0.65 * this.game().data.video!.slowMotion)
        : q.start;
      video.playbackRate = reveal && this.game().data.video!.slowMotion === 1 ? 0.5 : 1;
      await video.play();
      draw();
    } catch {
      if (generation === this.generation) this.failed();
    }
  }
}
