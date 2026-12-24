import { afterNextRender, Component, computed, DestroyRef, effect, type ElementRef, inject, Injector, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthStore } from '../core/auth';
import { formatNumber } from '../core/format';
import { SceneService, type VideoScene } from '../core/scene-service';
import { ScoutingStore } from '../core/scouting-store';
import { Icon, type IconName } from '../shared/icon';
import { attemptsFor, type TrainingSession } from '../training/training';
import { TrainingEditor } from '../training/training-editor';
import { TrainingHistory } from '../training/training-history';
import { TrainingRun } from '../training/training-run';
import { type SeriesRequest, TrainingSetup } from '../training/training-setup';
import { tableForStyle } from '../vision/active-table';
import { autoCalibrate } from '../vision/auto-calibration';
import { type Calibration, isComplete, swapSides } from '../vision/calibration';
import { type Rgb, sampleColor } from '../vision/color';
import { type FrameResult, pitchColor, TableProjection } from '../vision/frame-analyzer';
import { distance, type Point } from '../vision/geometry';
import { rodAlignment } from '../vision/rod-calibration';
import { forStatistics } from '../vision/scouting';
import { rodLabel, TEAM_LABELS } from '../vision/table';
import type { Located } from '../vision/table-net';
import { type RodMeasurement, TableMeasurement } from '../vision/table-measurement';
import { AnalysisClient } from './analysis-client';
import { AnalysisLoop, type LoopConfig } from './analysis-loop';
import { AnalysisPanel } from './analysis-panel';
import { CalibrationPanel } from './calibration-panel';
import { BALL_COLORS, CalibrationSession } from './calibration-session';
import { Calibrator } from './calibrator';
import { canRecordClips, PictureRecorder } from './clip-recorder';
import { exampleFrom, ExampleLibrary, type LibraryExample, LIVE_PROFILE, TableChoice } from './examples';
import { FrameStepper } from './frame-stepper';
import { GameAnalysis, saveAnalysedGame } from './game-analysis';
import { GamePanel } from './game-panel';
import { clockLabel, type GoalChapter } from './goal-chapters';
import { GoalPanel } from './goal-panel';

import { GoalPath } from './goal-path';
import { restorePose, reviewFrame } from './goal-review';
import { type LiveSettings, loadCalibration, loadSettings, loadShortcuts, loadVideoCalibration, saveCalibration, saveSettings, saveShortcuts, saveVideoCalibration, videoKey } from './live-storage';
import { LiveTable } from './live-table';
import { MatchVideo } from './match-video';
import { MeasurePanel } from './measure-panel';
import { LANE_CODES } from './overlay';
import { PlayPanel } from './play-panel';
import { PlaybackSpeed } from './playback-speed';
import { PlayerSides } from './player-sides';
import { ReplayRecorder } from './replay';
import { ReplayDialog } from './replay-dialog';
import { SceneClipper } from './scene-clipper';
import { type CameraView, OVERVIEW } from './simulator-camera';
import { SimulatorPanel } from './simulator-panel';
import { inSimulatorColors, situationFrom } from './situation';
import { type PointerPhase, StageGestures } from './stage-gestures';
import {
  canCaptureElement,
  mediaUrl,
  playStream,
  restrictTo,
  THIS_TAB,
  embeddedPlayer,
  playerUrl,
} from './stream-source';
import { TableMaterials } from './table-materials';
import { TableAi, TableAiDialog } from './table-ai';
import { simulatorColors, TableSimulator } from './table-simulator';
import { rateMake, suggestMake } from './table-make';
import { TABLE_NAMES, TABLE_STYLES, type TableStyle } from './table-styles';
import { TruthPanel } from './truth-panel';
import { VideoIndex } from './video-index';

/** A scene starts this long before its moment, so the play leading to it is seen (s). */
const SCENE_LEAD = 1.5;
/** A photo is painted into its stream this often, so the analysis keeps getting frames (ms). */
const PHOTO_REPAINT_MS = 100;
/** Larger photos are scaled down; the analysis works on a few hundred pixels anyway. */
const PHOTO_MAX_WIDTH = 1920;
/** A video without calibration is calibrated from its picture: tries, and the wait before each (ms). */
const AUTO_CALIBRATION = {attempts: 6, delayMs: 300};
/** Why the table in a picture cannot be used. */
const NOT_LOCATED = {
  none: 'Kein Tisch im Bild erkannt. Bitte ein anderes Bild wählen oder von Hand kalibrieren.',
  partial:
    'Der Tisch ist nicht ganz im Bild. Für die Analyse muss das komplette Spielfeld zu sehen sein.',
  unclear:
    'Tisch nicht vollständig erkannt. Bitte ein anderes Bild wählen oder von Hand kalibrieren.',
};
/** An embedded player has started after this many moving pictures in a row. */
const PLAYER_RUNS = 6;
/** Recordings of the picture are saved under this name and the time. */
const CLIP_NAME = 'kicker-clip';

type Source =
  | {
      kind: 'stream';
      stream: MediaStream | null;
      url?: string;
      /** Embedded player below the picture that is captured from it. */
      player?: HTMLElement;
      controller: AbortController;
    }
  | {kind: 'camera'; stream: MediaStream; deviceId: string | undefined}
  | {kind: 'file'; url: string; file: File | null}
  /** A still picture, painted again and again into a stream so the analysis runs as for a camera. */
  | {kind: 'photo'; stream: MediaStream; repaint: number; file: File}
  | {kind: 'simulator'; stream: MediaStream; simulator: TableSimulator};

/** Moving an embedded page keeps it running. Chrome 132 can only load it again. */
function movePlayer(player: HTMLElement, parent: HTMLElement, before: Node | null): void {
  if (player.isConnected && parent.moveBefore) parent.moveBefore(player, before);
  else parent.insertBefore(player, before);
}

export type LivePanel = 'analysis' | 'camera' | 'game' | 'table';

@Component({
  selector: 'app-live-page',
  viewProviders: [
    {provide: VideoIndex, useFactory: () => new VideoIndex()},
    {provide: LIVE_PROFILE, useFactory: () => inject(TableChoice).profile()},
  ],
  host: {
    '(window:beforeunload)': 'beforeUnload($event)',
    '(window:resize)': 'showPlayer()',
    '(document:keydown)': 'onKey($event)',
    '(document:pointerdown)': 'dismissSources($event.target)',
    '(document:focusin)': 'dismissSources($event.target)',
  },
  imports: [
    TrainingSetup,
    TrainingEditor,
    TrainingHistory,
    AnalysisPanel,
    RouterLink,
    PlayerSides,
    PlayPanel,
    PlaybackSpeed,
    LiveTable,
    GoalPath,
    TableMaterials,
    GoalPanel,
    Calibrator,
    CalibrationPanel,
    ReplayDialog,
    TableAiDialog,
    GamePanel,
    MeasurePanel,
    SimulatorPanel,
    TruthPanel,
    Icon,
  ],
  templateUrl: './live-page.html',
})
export class LivePage {
  protected readonly training = inject(ActivatedRoute).snapshot.data['training'] === true;
  protected readonly practice = new TrainingRun();
  protected readonly lastSeries = signal<string | null>(null);
  protected readonly profile = inject(LIVE_PROFILE);
  protected readonly choice = inject(TableChoice);
  private readonly router = inject(Router);
  // Align the YouTube link with the displayed frame time at whole-second boundaries.
  protected readonly seconds = (time: number) => Math.floor(time + 0.005);

  private nextTableCheck = 0;

  // Continue beyond short opening titles. Only sample a new, playing frame and
  // stop immediately once the user or the detector has calibrated this source.
  protected onTimeUpdate(): void {
    const source = this.source();
    if (
      !source ||
      source.kind === 'photo' ||
      source.kind === 'simulator' ||
      this.calibrating() ||
      this.autoCalibrating() ||
      this.paused()
    )
      return;
    this.watchCover();
    if (this.calibration() || performance.now() < this.nextTableCheck) return;
    this.nextTableCheck = performance.now() + 1500;
    void this.tryCalibration();
  }

  /** Pictures of the player in a row that moved, about four in a second. */
  private playerMoves = 0;
  private playerPicture: ImageData | null = null;

  /**
   * A player shows a still cover before it starts. It may be dimmed or come from another camera,
   * so a table read from it is forgotten as soon as the match runs.
   */
  private watchCover(): void {
    if (!this.player() || this.playerMoves >= PLAYER_RUNS) return;
    const last = this.playerPicture;
    const frame = (this.playerPicture = this.grabFrame());
    let changed = 0;
    if (frame && last)
      for (let i = 0; i < frame.data.length; i += 4) if (frame.data[i] !== last.data[i]) changed++;
    // While it loads, only a small symbol turns, or the whole picture changes once.
    this.playerMoves = frame && changed * 4 > frame.data.length * 0.02 ? this.playerMoves + 1 : 0;
    if (this.playerMoves === PLAYER_RUNS && this.unsavedCalibration()) this.calibration.set(null);
  }

  /** Still without a calibration, but a coming picture may show the table, see onTimeUpdate. */
  protected readonly searching = computed(() => {
    const kind = this.source()?.kind;
    if (kind === 'photo' || kind === 'simulator') return false;
    return !!this.videoSize() && !this.calibration() && !this.paused();
  });

  /** Only what is visible of a player is captured, so scroll all of it into view. */
  protected showPlayer(): void {
    if (this.player() && canCaptureElement())
      this.videoRef().nativeElement.parentElement!.scrollIntoView({block: 'nearest'});
  }

  /**
   * Finds the table in the current picture with the local network. Without it (not downloaded, old
   * browser) the edges of the field decide alone.
   */
  private async locateTable(): Promise<Located | null> {
    const source = this.source();
    const frame = this.grabFrame();
    if (!frame) return null;
    const located = await this.analysis.locate(frame);
    if (this.source() !== source) return null;
    if (located) return located;
    const calibration = autoCalibrate(frame, this.profile);
    return calibration
      ? { state: 'found', calibration: this.withPitch(calibration, frame) }
      : { state: 'unclear' };
  }

  private async tryCalibration(): Promise<boolean> {
    const located = await this.locateTable();
    // Calibrated by hand in the meantime.
    if (located?.state !== 'found' || this.calibration() || this.calibrating()) return false;
    const { calibration } = located;
    if (this.calibrationKey) saveVideoCalibration(this.calibrationKey, calibration);
    this.unsavedCalibration.set(!this.calibrationKey);
    this.calibration.set(calibration);
    this.autoCalibrated.set(true);
    this.error.set(null);
    return true;
  }

  protected onPlay() {
    this.paused.set(false);
    if (this.index.status() === 'queued') this.index.resume();
  }
  private readonly auth = inject(AuthStore);
  protected readonly library = inject(ExampleLibrary);
  protected readonly selectedExample = signal<LibraryExample | null>(null);
  protected readonly preparingFile = signal(false);
  private exampleRequest?: AbortController;

  private readonly videoRef = viewChild.required<ElementRef<HTMLVideoElement>>('video');
  private readonly overlayRef = viewChild.required<ElementRef<HTMLCanvasElement>>('overlay');
  private readonly frameCanvas = document.createElement('canvas');
  /** The frame analysis, in a worker where possible. */
  private readonly analysis = new AnalysisClient(this.profile);

  protected readonly source = signal<Source | null>(null);
  protected readonly videoSize = signal<{ width: number; height: number } | null>(null);
  protected readonly cameras = signal<MediaDeviceInfo[]>([]);
  protected readonly cameraOpening = signal(false);
  protected readonly selectedCamera = computed(() => {
    const source = this.source();
    return source?.kind === 'camera' && this.cameras().some((c) => c.deviceId === source.deviceId)
      ? source.deviceId
      : '';
  });
  private cameraRequest = 0;
  protected readonly calibration = signal<Calibration | null>(null);
  protected readonly calibrationSession = signal<CalibrationSession | null>(null);
  protected readonly calibrating = computed(() => this.calibrationSession() !== null);
  protected readonly compare = signal(false);
  protected readonly comparing = computed(
    () =>
      this.compare() &&
      !!this.source() &&
      !this.simulator() &&
      this.calibrated() &&
      !this.calibrating(),
  );
  private readonly liveTable = viewChild(LiveTable);
  protected readonly autoCalibrated = signal(false);
  protected readonly unsavedCalibration = signal(false);
  protected readonly autoCalibrating = signal(false);
  protected readonly ai = inject(TableAi);
  /** Video whose calibration is shown and saved; null for the camera. */
  private calibrationKey: string | null = null;
  /** The opened video file, for noting its shots by hand. */
  protected readonly videoFile = signal<{ key: string; name: string } | null>(null);
  protected readonly settings = signal<LiveSettings>(loadSettings());
  /** Keep display-only settings from restarting frame analysis and clearing replay history. */
  protected readonly analysisSettings = computed(
    () => {
      const s = this.settings();
      return {
        shots: s.shots,
        bankShots: s.bankShots,
        passes: s.passes,
        bestPositions: s.bestPositions,
        bestPositionCount: s.bestPositionCount,
        trail: s.trail,
        processingWidth: s.processingWidth,
        followCameras: s.followCameras,
        helpers: s.helpers,
      };
    },
    {
      equal: (a, b) =>
        a.shots === b.shots &&
        a.bankShots === b.bankShots &&
        a.passes === b.passes &&
        a.bestPositions === b.bestPositions &&
        a.bestPositionCount === b.bestPositionCount &&
        a.trail === b.trail &&
        a.processingWidth === b.processingWidth &&
        a.followCameras === b.followCameras &&
        a.helpers === b.helpers,
    },
  );
  protected readonly slowMotion = signal(1);
  protected readonly playbackRate = signal(1);
  protected readonly paused = signal(false);
  /** Frame-by-frame control of an opened video. */
  protected readonly frames = new FrameStepper();
  protected readonly frameNumber = computed(() => {
    const rate = this.frames.frameRate();
    return rate ? Math.round(this.frames.time() * rate) : null;
  });
  protected readonly error = signal<string | null>(null);
  /** Something to know about the current source, e.g. what a photo did not show. */
  protected readonly notice = signal<{ text: string; openVideo?: boolean } | null>(null);
  private readonly scenes = inject(SceneService);
  protected readonly panel = signal<LivePanel>('analysis');
  private readonly guide = viewChild.required<ElementRef<HTMLDialogElement>>('guide');
  private readonly fileInput = viewChild.required<ElementRef<HTMLInputElement>>('fileInput');
  private readonly photoInput = viewChild.required<ElementRef<HTMLInputElement>>('photoInput');
  private readonly injector = inject(Injector);
  private readonly sourceToggle = viewChild.required<ElementRef<HTMLButtonElement>>('sourceToggle');
  private readonly sourceOptions = viewChild.required<ElementRef<HTMLElement>>('sourceOptions');
  private readonly streamUrl = viewChild<ElementRef<HTMLInputElement>>('streamUrl');
  protected readonly sourcesOpen = signal(false);
  protected readonly laneCodes = LANE_CODES;
  protected readonly sources: { kind: Source['kind']; label: string; icon: IconName }[] = [
    { kind: 'camera', label: 'Kamera', icon: 'camera' },
    { kind: 'file', label: 'Video', icon: 'video' },
    { kind: 'photo', label: 'Foto', icon: 'image' },
    { kind: 'simulator', label: 'Simulator', icon: 'cube' },
    { kind: 'stream', label: 'Stream', icon: 'stream' },
  ];
  protected readonly availableSources = this.training
    ? this.sources.filter((option) => option.kind !== 'photo')
    : this.sources;
  protected readonly shortcuts = signal(loadShortcuts());
  protected readonly canChooseByKey = computed(
    () =>
      this.shortcuts() &&
      !this.practice.session() &&
      !this.source() &&
      !this.cameraOpening() &&
      !this.streamOpen(),
  );
  protected readonly monitorStatus = computed(() => {
    if (this.cameraOpening()) return 'Kamera startet …';
    const source = this.source();
    if (!source) return 'Standby';
    if (this.calibrating() || this.autoCalibrating()) return 'Kalibrierung';
    if (this.practice.live() || this.match.recording() || this.clip.recording())
      return 'Aufnahme läuft';
    if (this.cropped()) return 'Video nicht ganz sichtbar';
    if (source.kind === 'file' && this.paused()) return 'Pausiert';
    return this.sources.find((s) => s.kind === source.kind)!.label;
  });

  /** The last seconds of the picture, for the replay of the last shot and the scene clips. */
  protected readonly replay = new ReplayRecorder(this.profile);

  /** The game being analysed; saved into the player database, with clips of its scenes. */
  protected readonly game = new GameAnalysis(this.profile, new SceneClipper(this.replay));
  private readonly store = inject(ScoutingStore);
  protected readonly match = new MatchVideo(this.store, this.profile);
  protected readonly streamOpen = signal(false);
  protected readonly showSides = signal(false);
  protected readonly styleSuggestion = signal<TableStyle | null>(null);
  /** The picture looks like a table with other dimensions than the active ones. */
  protected readonly otherTable = computed(() => {
    const style = this.styleSuggestion();
    return style && tableForStyle(style) !== this.profile ? style : null;
  });
  protected readonly tableNames = TABLE_NAMES;
  /** The table that was set before the one in the picture was recognised and taken over. */
  protected readonly switchedFrom = signal<TableStyle | null>(null);
  /** This source got its table by hand or automatically and keeps it. */
  private tableSettled = false;
  protected readonly teamLabels = TEAM_LABELS;
  private readonly player = computed(() => {
    const source = this.source();
    return source?.kind === 'stream' ? source.player : undefined;
  });
  protected readonly cropped = signal(false);
  protected readonly liveInput = computed(
    () => this.source()?.kind === 'camera' || this.source()?.kind === 'stream',
  );
  protected readonly savedSource = signal<string | null>(null);
  protected readonly archived = computed(() => {
    const id = this.match.saved() ?? this.savedSource();
    return id ? this.store.game(id) : undefined;
  });
  protected readonly localVideo = computed(() =>
    this.store.videoIds().includes(this.archived()?.id ?? ''),
  );

  protected async keepVideo(id: string, file: File): Promise<void> {
    try {
      await this.store.attachVideo(id, file);
      this.error.set(null);
    } catch {
      this.error.set('Video konnte nicht gespeichert werden. Prüfe den freien Browserspeicher.');
    }
  }

  // Replay of the last shot and recording of the picture
  protected readonly materials = signal(TABLE_STYLES[this.choice.style()]);
  protected readonly index = inject(VideoIndex);
  protected readonly clock = clockLabel;
  private readonly shortGoal = signal<GoalChapter | null>(null);
  protected readonly wholePlay = signal(false);
  protected readonly reviewing = computed(() => {
    const goal = this.shortGoal();
    // The scan may find more goals while this one plays. Keep its long pose track stable.
    return goal && this.wholePlay() ? untracked(() => this.index.fullPlay(goal)) : goal;
  });
  // Show the shot path only near the selected goal, even during a long review.
  protected readonly replayPath = computed(() => {
    const goal = this.shortGoal();
    return goal && this.frames.time() >= goal.start ? goal : null;
  });
  protected readonly repeat = signal(false);
  protected readonly drawPath = signal(true);
  protected readonly originalCalibration = signal<Calibration | null>(null);
  protected readonly replayOpen = signal(false);
  protected readonly canRecord = canRecordClips();
  protected readonly clip = new PictureRecorder();

  // Measuring the table
  private readonly measurement = new TableMeasurement(this.profile);
  protected readonly measuring = signal(false);
  protected readonly measurements = signal<RodMeasurement[]>(this.measurement.results());
  protected readonly measureSnippet = signal(this.measurement.configSnippet());

  /** Analysis of every frame, the lines over the picture and the heads-up display. */
  protected readonly loop = new AnalysisLoop(this.profile, this.analysis, this.replay, {
    lanes: () => this.settings().lines,
    showDetectionCircles: () => this.settings().showDetectionCircles,
    review: (result) => {
      const review = this.reviewing();
      const goal = review ?? this.flightAt(result.time);
      if (!goal) {
        const pose =
          this.source()?.kind === 'file' && !this.measuring() ? this.index.pose(result.time) : null;
        return pose
          ? restorePose(result, pose, this.slowMotion(), this.profile, this.settings())
          : result;
      }
      const frame = reviewFrame(result, goal, this.slowMotion(), this.profile, this.settings());
      // An indexed flight can fill a skipped frame in the live display. Only real
      // playback events belong in the game and shot recorder.
      return review ? frame : { ...frame, event: result.event, goal: result.goal };
    },
    measuring: () => this.measuring(),
    analysed: (result, time) => this.analysed(result, time),
    refreshPanels: () => {
      if (this.game.active()) {
        this.game.refresh();
      }
      if (this.measuring()) {
        this.refreshMeasurement();
      }
    },
    frameShown: () => {
      // A busy detector can skip pictures. Replay boundaries use the player clock.
      this.advanceReview();
      this.clip.frame();
      this.match.frame();
      this.practice.capture.frame();
    },
  });

  // Simulator camera
  protected readonly cameraMode = signal(false);
  private readonly gestures = new StageGestures(() => this.cameraMode());

  /** The simulator brings its own calibration; the stored one belongs to the real camera. */
  protected readonly activeCalibration = computed(() => {
    const source = this.source();
    return source?.kind === 'simulator' ? source.simulator.calibration() : this.calibration();
  });
  protected readonly simulator = computed(() => {
    const source = this.source();
    return source?.kind === 'simulator' ? source.simulator : null;
  });
  protected readonly calibrated = computed(() => isComplete(this.activeCalibration()));
  protected readonly aspect = computed(() => {
    const size = this.videoSize();
    // The size of the player depends on the stage, not the other way round.
    return size && !this.player() ? size.width / size.height : 16 / 9;
  });
  protected readonly processingSize = computed(() => {
    const size = this.videoSize();
    if (!size) {
      return null;
    }
    const width = Math.min(this.analysisSettings().processingWidth, size.width);
    return { width, height: Math.round((width * size.height) / size.width) };
  });

  protected readonly formatNumber = formatNumber;

  constructor() {
    const {reopen} = this.choice;
    this.choice.reopen = null;
    if (reopen) afterNextRender(() => reopen(this));
    const destroyRef = inject(DestroyRef);
    afterNextRender(async () => {
      const wanted = reopen ? undefined : exampleFrom(location.search);
      const items = await this.library.load();
      if (!wanted || destroyRef.destroyed || this.source()) return;
      const item = items.find(({id}) => id === wanted.id);
      if (item) this.openExample(item);
      else
        this.notice.set({
          text: this.auth.user()
            ? 'Dieses Beispielvideo ist gerade nicht verfügbar.'
            : 'Beispielvideos öffnest du nach der Anmeldung unter „Konto“.',
        });
    });

    effect(() => {
      const sim = this.simulator(),
        appearance = this.materials();
      untracked(() => sim?.setAppearance(appearance));
    });
    // Restart the analysis loop whenever its inputs change.
    effect((onCleanup) => {
      const source = this.source();
      const size = this.processingSize();
      const { shots, bankShots, passes, bestPositions, bestPositionCount, trail } =
        this.analysisSettings();
      if (!source || !size) {
        return;
      }
      const cameraMoving = this.simulator()?.cameraMoving() ?? false;
      const config: LoopConfig = {
        source: source.kind === 'stream' ? 'camera' : source.kind,
        ...size,
        calibration: this.activeCalibration(),
        follow:
          this.analysisSettings().followCameras &&
          source.kind !== 'simulator' &&
          source.kind !== 'photo',
        helpers: this.analysisSettings().helpers,
        analyze: !this.calibrating() && !cameraMoving,
        shots,
        bankShots,
        passes,
        bestPositions,
        bestPositionCount,
        trail,
        slowMotion: this.slowMotion(),
        videoWidth: this.videoSize()!.width,
        videoHeight: this.videoSize()!.height,
      };
      onCleanup(
        untracked(() =>
          this.loop.start(config, this.videoRef().nativeElement, this.overlayRef().nativeElement),
        ),
      );
    });

    // Scan only when the file, timing or geometry changes, independently of display options.
    const scanWidth = computed(() => this.processingSize()?.width);
    const scanHeight = computed(() => this.processingSize()?.height);
    const follow = computed(() => this.settings().followCameras);
    // Scan again once the networks have arrived.
    const helpers = computed(() => (this.ai.complete() ? this.settings().helpers : undefined));
    effect((onCleanup) => {
      const source = this.source(),
        calibration = this.activeCalibration();
      const width = scanWidth(),
        height = scanHeight(),
        factor = this.slowMotion(),
        followCameras = follow(),
        chosenHelpers = helpers();
      if (source?.kind !== 'file' || !width || !height || !isComplete(calibration)) return;
      untracked(() =>
        this.index.start({
          file: source.file ?? source.url,
          training: this.training,
          profile: this.profile,
          calibration,
          follow: followCameras,
          helpers: chosenHelpers,
          width,
          height,
          factor,
        }),
      );
      onCleanup(() => {
        this.index.reset();
        this.exitReview();
      });
    });

    // A computed boolean avoids restarting the preview worker for each scan batch.
    const scanned = computed(() => this.index.hasScanned(this.frames.time()));
    effect((onCleanup) => {
      if (
        this.source()?.kind !== 'file' ||
        !this.paused() ||
        this.reviewing() ||
        this.calibrating()
      )
        return;
      // Seek context belongs to a particular file, calibration, resolution and media clock.
      this.activeCalibration();
      this.processingSize();
      this.slowMotion();
      if (scanned()) this.loop.refreshStill?.();
      else onCleanup(this.index.preview(this.frames.time(), () => this.loop.refreshStill?.()));
    });

    effect(() => {
      const source = this.source();
      if (!this.training && (source?.kind === 'camera' || source?.kind === 'stream')) {
        untracked(() => this.index.startLive(this.profile));
      }
    });
    effect((onCleanup) => {
      const source = this.source(),
        cal = this.activeCalibration();
      this.styleSuggestion.set(null);
      if (!source || source.kind === 'simulator' || !isComplete(cal)) return;
      const ratings: number[][] = [];
      let tries = 0;
      const timer = setInterval(() => {
        const frame = this.grabFrame();
        const rating = frame && rateMake(frame, cal.corners);
        if (rating) ratings.push(rating);
        this.styleSuggestion.set(suggestMake(ratings));
        if (++tries >= 20) clearInterval(timer);
        this.adoptTable();
      }, 250);
      onCleanup(() => clearInterval(timer));
    });

    // A paused frame has no upcoming callback when the comparison is opened.
    effect(() => {
      const table = this.liveTable();
      if (table && this.loop.latest) untracked(() => table.show(this.loop.latest!));
    });

    effect(() => this.game.setSlowMotion(this.slowMotion()));
    // Start the observation at the media clock even if the first analysed
    // picture arrives much later under load. A seek establishes a new start.
    effect(() => {
      this.observedFrame = this.observationStart();
    });

    // A scene picked on the games or players page.
    effect(() => {
      const request = this.scenes.pending();
      if (request) {
        untracked(() => this.showScene(request));
      }
    });

    // Display-only changes must show at once, also on a paused frame, without new analysis.
    effect(() => {
      this.settings().lines;
      this.settings().showDetectionCircles;
      untracked(() => this.loop.redraw());
    });

    // Keep the screen on while the camera is analysing.
    effect((onCleanup) => {
      if (!this.liveInput() || !('wakeLock' in navigator)) {
        return;
      }
      let lock: WakeLockSentinel | null = null;
      navigator.wakeLock
        .request('screen')
        .then((l) => (lock = l))
        .catch(() => undefined);
      onCleanup(() => void lock?.release());
    });

    destroyRef.onDestroy(() => {
      this.practice.dispose();
      this.stopSource();
      this.replay.dispose();
      this.analysis.dispose();
    });
  }

  canLeave(): boolean {
    return (
      !this.practice.session() ||
      confirm('Training verlassen und die ungespeicherte Serie verwerfen?')
    );
  }

  protected beforeUnload(event: BeforeUnloadEvent) {
    if (this.practice.session()) event.preventDefault();
  }

  protected async beginSeries({ config, beep, start, end, voice }: SeriesRequest) {
    const source = this.source(),
      calibration = this.activeCalibration(),
      size = this.processingSize();
    if (
      !source ||
      source.kind === 'photo' ||
      !isComplete(calibration) ||
      !size ||
      this.practice.session() ||
      this.preparingFile() ||
      this.calibrating() ||
      this.autoCalibrating() ||
      this.simulator()?.cameraMoving()
    )
      return;
    this.sourcesOpen.set(false);
    this.lastSeries.set(null);
    this.streamOpen.set(false);
    this.error.set(null);
    const video = this.videoRef().nativeElement;
    const view = {
      profile: this.profile,
      calibration,
      ...size,
      appearance: this.materials(),
      factor: source.kind === 'file' ? this.slowMotion() : 1,
    };
    if (source.kind === 'file') {
      this.exitReview();
      video.pause();
      this.preparingFile.set(true);
      try {
        const file = await this.sourceFile(source);
        if (!file || this.source() !== source) return;
        const stats = this.index.snapshot()?.[config.team];
        if (!stats) throw new Error();
        const attempts = attemptsFor(stats, config, this.slowMotion()).filter(
          (a) => a.time >= start && a.time <= end,
        );
        this.practice.fromFile(
          config,
          file,
          start,
          end,
          attempts,
          this.index.status() === 'done',
          view,
        );
        window.scrollTo({ top: 0 });
      } catch {
        if (this.source() === source)
          this.error.set('Video oder Analyse konnte nicht geladen werden.');
      } finally {
        this.preparingFile.set(false);
      }
    } else {
      this.cameraMode.set(false);
      this.practice.start(config, source.kind, view, video, beep, () => this.finishSeries(), voice);
    }
  }

  protected finishSeries() {
    if (!this.practice.live()) return;
    void this.practice.stop();
    this.stopSource();
    window.scrollTo({ top: 0 });
  }

  protected closeSeries(saved?: TrainingSession) {
    this.practice.clear();
    this.lastSeries.set(saved?.id ?? null);
    window.scrollTo({ top: 0 });
  }

  // ---------- sources ----------

  protected dismissSources(target: EventTarget | null): void {
    if (!this.sourcesOpen() || !(target instanceof Node)) return;
    if (
      !this.sourceToggle().nativeElement.contains(target) &&
      !this.sourceOptions().nativeElement.contains(target)
    ) {
      this.sourcesOpen.set(false);
    }
  }

  protected moveSourceFocus(event: KeyboardEvent): void {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!this.sourcesOpen() && event.target !== this.sourceToggle().nativeElement) return;
    event.preventDefault();
    this.sourcesOpen.set(true);
    afterNextRender(
      () => {
        if (!this.sourcesOpen()) return;
        const buttons = Array.from(
          this.sourceOptions().nativeElement.querySelectorAll<HTMLButtonElement>('button:enabled'),
        );
        const index = buttons.findIndex((button) => button === event.target);
        const next =
          event.key === 'ArrowDown'
            ? (buttons[index + 1] ?? buttons[0])
            : (buttons[index - 1] ?? buttons.at(-1));
        next?.focus();
      },
      { injector: this.injector },
    );
  }

  private closeSources(): void {
    if (!this.sourcesOpen()) return;
    this.sourcesOpen.set(false);
    this.sourceToggle().nativeElement.focus({ preventScroll: true });
  }

  protected chooseSource(kind: Source['kind']): void {
    this.closeSources();
    switch (kind) {
      case 'camera':
        void this.startCamera();
        break;
      case 'file':
        this.fileInput().nativeElement.click();
        break;
      case 'photo':
        this.photoInput().nativeElement.click();
        break;
      case 'simulator':
        void this.startSimulator();
        break;
      case 'stream':
        this.toggleStream();
    }
  }

  protected toggleStream(): void {
    this.error.set(null);
    this.streamOpen.update((open) => !open);
    if (this.streamOpen()) {
      afterNextRender(() => this.streamUrl()?.nativeElement.focus(), { injector: this.injector });
    } else {
      const toggle = this.sourceToggle().nativeElement;
      const stream = this.sourceOptions().nativeElement.querySelector<HTMLButtonElement>(
        '[aria-controls="stream-options"]',
      );
      (toggle.offsetWidth ? toggle : stream)?.focus();
    }
  }

  protected async startStream(
    raw?: string,
    shared?: {stream?: MediaStream; player?: HTMLElement},
  ): Promise<void> {
    this.error.set(null);
    const embedded = raw === undefined ? null : playerUrl(raw);
    // Other browsers show the player as well, but nobody can read its picture there.
    const watchOnly = !!embedded && !canCaptureElement();
    let url: URL | undefined;
    try {
      if (raw !== undefined && !embedded) url = mediaUrl(raw);
    } catch (e) {
      this.error.set((e as Error).message);
      return;
    }
    if (!url && !watchOnly && !shared?.stream && !navigator.mediaDevices?.getDisplayMedia) {
      this.error.set(
        'Dieser Browser bietet keine Tabfreigabe. Verwende eine direkte Medienadresse.',
      );
      return;
    }
    const controller = new AbortController();
    const previous = this.cameraRequest;
    let stream = shared?.stream ?? null;
    try {
      if (!url && !watchOnly && !stream)
        stream = await navigator.mediaDevices.getDisplayMedia(
          embedded ? THIS_TAB : {video: true, audio: false},
        );
      if (previous !== this.cameraRequest) {
        stream?.getTracks().forEach((t) => t.stop());
        return;
      }
      this.stopSource();
      const video = this.videoRef().nativeElement;
      const finish = () => {
        if (!controller.signal.aborted) this.stopSource();
      };
      const failed = () => {
        if (controller.signal.aborted) return;
        finish();
        this.error.set(
          'Stream nicht lesbar. Medienadresse, Format und CORS prüfen oder den Tab teilen.',
        );
      };
      this.calibration.set(null);
      const player = shared?.player ?? (embedded ? embeddedPlayer(embedded) : undefined);
      this.source.set({kind: 'stream', controller, stream, url: raw, player});
      this.streamOpen.set(false);
      this.game.newSource('Stream ' + sessionStamp());
      video.addEventListener('ended', finish, { once: true, signal: controller.signal });
      if (player) {
        movePlayer(player, video.parentElement!, video);
        afterNextRender(() => this.showPlayer(), {injector: this.injector});
        if (!shared) {
          if (stream) await restrictTo(stream, player);
          this.notice.set({
            text: stream
              ? 'Starte das Video im Bild. Lass es ganz sichtbar, sonst pausiert die Analyse.'
              : 'Das Video läuft hier, aber ohne Analyse. Auswerten können es nur Chrome und Edge am Computer.',
          });
        }
      }
      if (url) await playStream(video, url, controller.signal, failed);
      else if (stream) {
        video.srcObject = stream;
        stream
          .getVideoTracks()[0]!
          .addEventListener('ended', finish, { once: true, signal: controller.signal });
        await video.play();
      }
      if (controller.signal.aborted) return;
      this.paused.set(false);
      // The table shows up once the user has started the player, see onTimeUpdate.
      if (!player) await this.calibrateAutomatically(null);
    } catch {
      if (controller.signal.aborted || (!url && !stream && previous !== this.cameraRequest)) return;
      const source = this.source();
      if (source?.kind === 'stream' && source.controller === controller) this.stopSource();
      this.error.set(
        url
          ? 'Stream konnte nicht geöffnet werden. Prüfe CORS und das Videoformat.'
          : 'Freigabe wurde abgebrochen oder ist hier nicht verfügbar.',
      );
    }
  }

  protected startMatch(): void {
    this.match.start(this.videoRef().nativeElement, this.index, () => this.stopMatch());
  }

  protected stopMatch(): void {
    if (!this.match.recording()) return;
    void this.match.stop(this.game, this.index);
    // Keep the saved goal list frozen until a new recording starts.
    this.index.status.set('done');
  }

  protected async startCamera(deviceId?: string): Promise<void> {
    const current = this.source();
    const switching = current?.kind === 'camera';
    if (this.cameraOpening() || (switching && (!deviceId || current.deviceId === deviceId))) {
      return;
    }

    this.error.set(null);
    const devices = navigator.mediaDevices;
    if (!devices?.getUserMedia) {
      this.error.set('Kamera nicht verfügbar. Die Seite muss über HTTPS geöffnet werden.');
      return;
    }
    // Release the old camera first: some phones cannot open both cameras at the same time.
    this.resetSource(switching);
    const request = this.cameraRequest;
    this.cameraOpening.set(true);
    let stream: MediaStream | undefined;
    try {
      stream = await devices.getUserMedia({
        audio: false,
        video: {
          ...(deviceId
            ? { deviceId: { exact: deviceId } }
            : { facingMode: { ideal: 'environment' } }),
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 60 },
        },
      });
      if (request !== this.cameraRequest) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      const activeDeviceId = stream.getVideoTracks()[0]?.getSettings().deviceId || deviceId;
      this.calibration.set(loadCalibration(activeDeviceId, !deviceId));
      const video = this.videoRef().nativeElement;
      video.srcObject = stream;
      this.source.set({ kind: 'camera', stream, deviceId: activeDeviceId });
      stream.getVideoTracks()[0]?.addEventListener(
        'ended',
        () => {
          if (this.cameraRequest === request) this.stopSource();
        },
        { once: true },
      );
      if (!switching) {
        this.game.newSource(`Kamera ${sessionStamp()}`);
      }
      await video.play();
      if (request !== this.cameraRequest) {
        return;
      }
      this.paused.set(false);
      if (!this.calibration()) void this.calibrateAutomatically(null);
      await this.refreshCameras(devices, request);
    } catch (e) {
      if (request !== this.cameraRequest) {
        return;
      }
      if (this.source()?.kind === 'camera') {
        this.resetSource(switching);
      } else {
        stream?.getTracks().forEach((track) => track.stop());
      }
      this.error.set(
        e instanceof DOMException && e.name === 'NotAllowedError'
          ? 'Kamera gesperrt. Erlaube den Zugriff in den Website-Einstellungen und wähle erneut „Kamera“.'
          : 'Kamera nicht verfügbar. Schließe andere Kamera-Apps und versuche es erneut oder öffne ein Video.',
      );
    } finally {
      if (request === this.cameraRequest) {
        this.cameraOpening.set(false);
      }
    }
  }

  private async refreshCameras(devices: MediaDevices, request: number): Promise<void> {
    try {
      const cameras = (await devices.enumerateDevices()).filter(
        (device) => device.kind === 'videoinput' && device.deviceId,
      );
      if (request === this.cameraRequest) {
        this.cameras.set(cameras);
      }
    } catch {
      if (request !== this.cameraRequest) {
        return;
      }
      this.cameras.set([]);
      this.error.set('Die Kamera läuft. Öffne sie erneut, um weitere Kameras zu suchen.');
    }
  }

  protected chooseExample(id: string) {
    if (this.library.items().some((item) => item.id === id))
      location.assign((this.training ? '/training' : '/') + '?example=' + encodeURIComponent(id));
  }

  private openExample(item: LibraryExample): void {
    this.stopSource();
    const controller = new AbortController();
    this.exampleRequest = controller;
    const { signal } = controller;
    this.selectedExample.set(item);
    document.title = item.title + ' · Kicker Tracker';
    const video = this.videoRef().nativeElement;
    const name = item.id + '.mp4';
    const url = item.video;
    const key = 'example|' + name;
    this.calibrationKey = key;
    this.videoFile.set({ key, name });
    this.game.newSource(item.title, { key, name });
    this.frames.attach(video);
    this.paused.set(true);
    this.compare.set(true);
    this.calibration.set(null);
    this.source.set({ kind: 'file', url, file: null });
    video.addEventListener(
      'loadedmetadata',
      () => {
        video.currentTime = Math.min(item.start, Math.max(0, video.duration - 0.1));
      },
      { once: true, signal },
    );
    video.addEventListener(
      'seeked',
      async () => {
        const stored = loadVideoCalibration(key);
        if (stored) {
          this.calibration.set(stored);
        } else {
          // The example library can supply ordinary, editable measurements.
          // They are never applied to a different upload, even one with the same name.
          const preset = (item.calibration &&
            (await fetch(item.calibration, { signal })
              .then((response) => (response.ok ? response.json() : null))
              .catch(() => null))) as Calibration | null;
          if (signal.aborted) return;
          if (isComplete(preset)) this.calibration.set(this.withPitch(preset));
          else await this.detectTable();
        }
        if (!signal.aborted) this.loop.refreshStill?.();
      },
      { once: true, signal },
    );
    video.loop = true;
    video.src = url;
    video.load();
    // Loading sets the rate back to 1.
    video.playbackRate = this.playbackRate();
  }

  private async sourceFile(source: Extract<Source, { kind: 'file' }>): Promise<File | null> {
    if (source.file) return source.file;
    const response = await fetch(source.url, { signal: this.exampleRequest?.signal });
    if (!response.ok) throw new Error();
    const blob = await response.blob();
    const video = this.videoFile();
    if (this.source() !== source || !video) return null;
    return new File([blob], video.name, { type: 'video/mp4' });
  }

  protected async saveOpenedVideo(): Promise<void> {
    const source = this.source();
    if (source?.kind !== 'file' || this.preparingFile()) return;
    this.preparingFile.set(true);
    try {
      const file = await this.sourceFile(source);
      if (file && this.source() === source)
        await this.match.saveFile(
          file,
          this.game,
          this.index,
          this.slowMotion(),
          this.frames.duration(),
        );
    } catch {
      if (this.source() === source) this.error.set('Video konnte nicht geladen werden.');
    } finally {
      this.preparingFile.set(false);
    }
  }

  protected async openFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) {
      return;
    }
    await this.loadFile(file);
  }

  private async loadFile(file: File, scene?: VideoScene): Promise<void> {
    this.error.set(null);
    this.stopSource();
    const key = videoKey(file);
    const stored = loadVideoCalibration(key);
    this.calibrationKey = key;
    this.calibration.set(stored);
    const url = URL.createObjectURL(file);
    this.game.newSource(file.name.replace(/\.[^.]+$/, ''), { key, name: file.name });
    this.videoFile.set({ key, name: file.name });
    const video = this.videoRef().nativeElement;
    const requested = this.scenes.pending();
    if (!scene && requested?.video.key === key) scene = requested;
    this.frames.attach(video, scene?.video.duration);
    if (scene?.gameId) {
      this.savedSource.set(scene.gameId);
      const saved = this.store.game(scene.gameId);
      if (saved) {
        const { homeAttackId, homeDefenseId, awayAttackId, awayDefenseId } = saved;
        this.game.lineup.set({ homeAttackId, homeDefenseId, awayAttackId, awayDefenseId });
        this.game.format.set(saved.format);
        this.game.title.set(saved.title);
      }
    }
    video.src = url;
    video.loop = true;
    video.playbackRate = this.playbackRate();
    this.source.set({ kind: 'file', url, file });
    try {
      await video.play();
      this.paused.set(false);
    } catch {
      this.paused.set(true);
    }
    if (this.calibrationKey !== key || this.source()?.kind !== 'file') return;
    if (stored) this.checkSavedTable(stored);
    const pending = scene ?? this.scenes.pending();
    if (pending) this.showScene(pending);
    if (!stored) {
      await this.calibrateAutomatically(key);
    }
  }

  /** Replace only a clearly misaligned old shaft fit, for this viewing session. */
  private checkSavedTable(saved: Calibration): void {
    const frame = this.grabFrame();
    if (!frame || !saved.rodEnds || saved.rodEnds.length !== 4) return;
    const previous = rodAlignment(frame, this.profile, saved.rodEnds);
    if (previous > 12) return;
    const fresh = autoCalibrate(frame, this.profile);
    if (
      !fresh?.rodEnds ||
      rodAlignment(frame, this.profile, fresh.rodEnds) < Math.max(14, previous * 2)
    )
      return;
    const opposite =
      distance(fresh.corners[2]!, saved.corners[0]!) <
      distance(fresh.corners[0]!, saved.corners[0]!);
    this.originalCalibration.set(saved);
    this.calibration.set({
      ...saved,
      corners: opposite ? swapSides(fresh.corners) : fresh.corners,
      rodEnds: opposite ? swapSides(fresh.rodEnds) : fresh.rodEnds,
    });
    this.autoCalibrated.set(true);
    this.unsavedCalibration.set(true);
  }

  protected restoreCalibration(): void {
    this.calibration.set(this.originalCalibration());
    this.originalCalibration.set(null);
    this.autoCalibrated.set(false);
    this.unsavedCalibration.set(false);
  }

  /** Shows a scene if its video is open; otherwise asks for it. */
  private showScene(request: VideoScene): void {
    if (request.file && this.savedSource() !== request.gameId) {
      this.scenes.pending.set(null);
      void this.loadFile(request.file, request);
      return;
    }
    if (this.source()?.kind !== 'file' || this.calibrationKey !== request.video.key) {
      this.notice.set({
        text: `Szene „${request.label}“: bitte das Video „${request.video.name}“ öffnen.`,
        openVideo: true,
      });
      return;
    }
    this.scenes.pending.set(null);
    this.exitReview();
    this.slowMotion.set(request.video.slowMotion);
    this.videoRef().nativeElement.pause();
    this.paused.set(true);
    const lead = request.exact ? 0 : SCENE_LEAD;
    this.frames.jump(Math.max(0, request.time * request.video.slowMotion - lead));
    this.notice.set({
      text: `Szene: ${request.label}. Mit „Abspielen“ oder Bild für Bild ansehen.`,
    });
  }

  /**
   * Analyses a photo of a game situation like a camera picture: it is calibrated (automatically
   * for a new photo) and gets lines and best positions; „Im Simulator nachstellen“ then sets the
   * situation up in the simulator.
   */
  protected async openPhoto(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) await this.showPhoto(file);
  }

  private async showPhoto(file: File): Promise<void> {
    this.error.set(null);
    let image: ImageBitmap;
    try {
      // Phone photos carry their rotation in the EXIF data.
      image = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      this.error.set('Foto nicht lesbar. Wähle eine andere Datei, etwa ein JPEG oder PNG.');
      return;
    }
    this.stopSource();
    const key = videoKey(file);
    const stored = loadVideoCalibration(key);
    this.calibrationKey = key;
    this.calibration.set(stored);
    const scale = Math.min(1, PHOTO_MAX_WIDTH / image.width);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    const ctx = canvas.getContext('2d')!;
    const paint = () => ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    paint();
    const stream = canvas.captureStream(1000 / PHOTO_REPAINT_MS);
    const repaint = window.setInterval(paint, PHOTO_REPAINT_MS);
    const video = this.videoRef().nativeElement;
    video.srcObject = stream;
    this.source.set({kind: 'photo', stream, repaint, file});
    this.game.newSource(file.name.replace(/\.[^.]+$/, ''));
    await video.play();
    this.paused.set(false);
    if (!stored) {
      await this.calibrateAutomatically(key);
    }
  }

  /** Sets the situation of the current picture (photo, video frame, camera) up in the simulator. */
  protected async recreateInSimulator(): Promise<void> {
    const result = this.loop.latest;
    if (!result || result.rods.every((o) => o.figures.length === 0)) {
      this.error.set('Noch keine Figuren erkannt – erst kalibrieren.');
      return;
    }
    const { homeColor, awayColor } = this.activeCalibration() ?? {};
    let situation = situationFrom(result, this.profile);
    if (homeColor && awayColor) {
      const picture = { home: homeColor, away: awayColor };
      situation = inSimulatorColors(
        situation,
        picture,
        simulatorColors(this.materials().style),
        this.profile,
      );
    }
    await this.startSimulator();
    this.simulator()?.setSituation(situation);
    const missing = [
      ...situation.unknown.map((index) => rodLabel(this.profile.rods[index]!)),
      ...(situation.ball ? [] : ['Ball']),
    ];
    if (missing.length > 0) {
      this.notice.set({
        text: `Im Bild nicht erkannt: ${missing.join(', ')}. Bitte im Simulator von Hand setzen (Stangen stehen in der Mitte).`,
      });
    }
  }

  /** Calibrates a new source from its first frames; the user can still check and correct it. */
  private async calibrateAutomatically(key: string | null): Promise<void> {
    const source = this.source();
    this.autoCalibrating.set(true);
    try {
      for (let attempt = 0; attempt < AUTO_CALIBRATION.attempts; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, AUTO_CALIBRATION.delayMs));
        // Another video, or calibrated by hand in the meantime.
        if (
          this.source() !== source ||
          this.calibrationKey !== key ||
          this.calibration() ||
          this.calibrating()
        ) {
          return;
        }
        if (await this.tryCalibration()) return;
      }
    } finally {
      if (this.source() === source) {
        this.autoCalibrating.set(false);
      }
    }
  }

  protected async startSimulator(view: CameraView = OVERVIEW): Promise<void> {
    this.error.set(null);
    this.stopSource();
    const upright = window.innerHeight > window.innerWidth;
    const simulator = new TableSimulator(this.profile, view, upright ? 'upright' : 'wide');
    simulator.start();
    const stream = simulator.canvas.captureStream(60);
    const video = this.videoRef().nativeElement;
    video.srcObject = stream;
    this.source.set({ kind: 'simulator', stream, simulator });
    this.game.newSource(`Simulator ${sessionStamp()}`);
    this.panel.set('camera');
    await video.play();
    this.paused.set(false);
  }

  /** Takes over the table recognised in the picture, unless that would interrupt something. */
  private adoptTable(): void {
    const style = this.styleSuggestion();
    const previous = this.choice.style();
    if (!style || style === previous || this.tableSettled) return;
    if (this.player() && this.playerMoves < PLAYER_RUNS) return;
    if (this.tableLocked() || this.game.active() || this.calibrating()) return;
    this.changeTable(style, previous);
  }

  private tableLocked(): boolean {
    return (
      !!this.practice.session() ||
      this.match.recording() ||
      this.match.saving() ||
      this.clip.recording() ||
      this.preparingFile()
    );
  }

  /**
   * The look changes at once. Other dimensions or figures need a new page, see LiveHost.
   * @param from the table it replaces if the app chose the new one by itself
   */
  protected changeTable(style: TableStyle, from: TableStyle | null = null): void {
    const rebuild = tableForStyle(style) !== this.profile;
    if (rebuild && this.tableLocked()) {
      this.notice.set({text: 'Beende zuerst die Aufnahme. Danach kannst du den Tisch wechseln.'});
      return;
    }
    this.tableSettled = !!this.source();
    this.switchedFrom.set(from);
    if (rebuild) {
      this.choice.reopen = this.reopening();
    } else if (style !== this.materials().style) {
      this.materials.set(TABLE_STYLES[style]);
    }
    this.choice.style.set(style);
    void this.router.navigate([], {
      queryParams: {table: style},
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  /** Opens the current source again at the same moment, with the same players and view. */
  private reopening(): (page: LivePage) => void {
    const lineup = this.game.lineup();
    const format = this.game.format();
    const compare = this.compare();
    const switchedFrom = this.switchedFrom();
    const open = this.sourceOpener();
    return (page) => {
      page.tableSettled = true;
      page.switchedFrom.set(switchedFrom);
      page.game.lineup.set(lineup);
      page.game.format.set(format);
      open(page);
      page.compare.set(compare);
    };
  }

  private sourceOpener(): (page: LivePage) => void {
    const source = this.source();
    switch (source?.kind) {
      case 'simulator': {
        const view = source.simulator.view();
        return (page) => void page.startSimulator(view);
      }
      case 'camera':
        return (page) => void page.startCamera(source.deviceId);
      case 'photo':
        return (page) => void page.showPhoto(source.file);
      case 'stream': {
        const {player} = source;
        // Closing this page stops its tracks. A copy keeps the shared tab without a new prompt.
        let stream = source.stream?.clone();
        if (player) {
          // A copy would show the whole tab again. Hand over the player and its picture themselves.
          stream = source.stream!;
          this.source.set({...source, stream: null, player: undefined});
          movePlayer(player, document.body, null);
        }
        // Only what the user confirmed. A guess fits the old table, or the dimmed cover of a player.
        const calibration = this.unsavedCalibration() ? null : this.calibration();
        const moves = this.playerMoves;
        return (page) => {
          void page.startStream(source.url, {stream, player});
          page.playerMoves = moves;
          page.calibration.set(calibration);
        };
      }
      case 'file': {
        const time = this.frames.time();
        const paused = this.paused();
        const example = this.selectedExample();
        const slowMotion = this.slowMotion();
        const rate = this.playbackRate();
        const resume = (page: LivePage) => {
          if (paused) return;
          page.notice.set(null);
          page.resume(page.videoRef().nativeElement);
        };
        if (example)
          return (page) => {
            page.playbackRate.set(rate);
            page.openExample({...example, start: time});
            page.slowMotion.set(slowMotion);
            resume(page);
          };
        const scene: VideoScene = {
          gameId: this.savedSource() ?? undefined,
          video: {...this.videoFile()!, slowMotion, duration: this.frames.duration() || undefined},
          time: time / slowMotion,
          label: 'Stelle vor dem Tischwechsel',
          exact: true,
        };
        return (page) => {
          page.playbackRate.set(rate);
          void page.loadFile(source.file!, scene).then(() => resume(page));
        };
      }
    }
    return () => {};
  }

  protected stopSource(): void {
    this.resetSource();
  }

  private resetSource(keepGame = false): void {
    if (this.practice.live()) void this.practice.stop();
    if (this.match.recording()) this.stopMatch();
    this.match.newSource();
    this.savedSource.set(null);
    this.showSides.set(false);
    this.streamOpen.set(false);
    this.sourcesOpen.set(false);
    this.cameraRequest++;
    this.cameraOpening.set(false);
    this.notice.set(null);
    void this.clip.stop(CLIP_NAME);
    // Changing the camera of a live game should not end that game.
    if (!keepGame && this.game.hasData()) {
      void saveAnalysedGame(this.game, this.store, this.profile);
    }
    const current = this.source();
    if (current) {
      this.tableSettled = false;
      this.switchedFrom.set(null);
    }
    if (current?.kind === 'stream') {
      current.controller.abort();
      current.stream?.getTracks().forEach((t) => t.stop());
      current.player?.remove();
    }
    if (this.liveInput()) this.index.reset();
    if (current?.kind === 'simulator') {
      current.simulator.stop();
    }
    if (current?.kind === 'photo') {
      window.clearInterval(current.repaint);
    }
    if (current?.kind === 'camera' || current?.kind === 'simulator' || current?.kind === 'photo') {
      current.stream.getTracks().forEach((track) => track.stop());
    }
    this.exampleRequest?.abort();
    this.exampleRequest = undefined;
    this.nextTableCheck = 0;
    this.playerMoves = 0;
    this.playerPicture = null;
    if (this.selectedExample()) document.title = 'Kicker Tracker';
    this.selectedExample.set(null);
    if (current?.kind === 'file' && current.file) {
      URL.revokeObjectURL(current.url);
    }
    this.exitReview();
    this.originalCalibration.set(null);
    this.frames.detach();
    this.loop.latest = null;
    this.calibrationKey = null;
    this.videoFile.set(null);
    this.unsavedCalibration.set(false);
    this.autoCalibrated.set(false);
    this.autoCalibrating.set(false);
    this.source.set(null);
    this.videoSize.set(null);
    this.cropped.set(false);
    this.calibrationSession.set(null);
    this.cameraMode.set(false);
    if (this.panel() === 'camera') {
      this.panel.set('analysis');
    }
    const video = this.videoRef().nativeElement;
    video.pause();
    video.srcObject = null;
    video.removeAttribute('src');
    video.removeAttribute('crossorigin');
    video.load();
  }

  protected setShortcuts(enabled: boolean): void {
    this.shortcuts.set(enabled);
    saveShortcuts(enabled);
  }

  protected onVideoError(): void {
    if (this.source()?.kind !== 'file' || !this.videoRef().nativeElement.error) return;
    const message = this.selectedExample()
      ? 'Beispiel nicht verfügbar. Lade die Seite neu oder wähle ein anderes.'
      : 'Video nicht lesbar. Öffne eine andere Datei, etwa ein MP4- oder WebM-Video.';
    this.stopSource();
    this.error.set(message);
  }

  private observationStart(): number | null {
    if (!this.game.active() || this.source()?.kind !== 'file') return null;
    return this.videoRef().nativeElement.currentTime / this.slowMotion() - 0.0001;
  }

  protected resetMotion(): void {
    this.observedFrame = this.observationStart();
    this.liveTable()?.reset();
  }

  protected openGoal(goal: GoalChapter): void {
    this.shortGoal.set(goal);
    this.playScope(this.wholePlay());
  }

  protected playScope(whole: boolean): void {
    this.wholePlay.set(whole);
    this.compare.set(true);
    this.playGoal();
  }

  protected playGoal(): void {
    const goal = this.reviewing();
    if (!goal) return;
    const video = this.videoRef().nativeElement;
    video.loop = false;
    this.frames.jump(goal.start);
    this.resume(video);
  }

  protected inspectPlay(time: number): void {
    this.exitReview();
    this.compare.set(true);
    this.inspectMoment(Math.max(0, time - SCENE_LEAD * this.slowMotion()));
  }

  protected inspectMoment(time: number): void {
    this.videoRef().nativeElement.pause();
    this.frames.jump(time);
  }

  protected exitReview(): void {
    if (!this.shortGoal()) return;
    this.shortGoal.set(null);
    this.wholePlay.set(false);
    this.videoRef().nativeElement.loop = true;
  }

  private advanceReview(): void {
    const goal = this.reviewing();
    if (!goal) return;
    const video = this.videoRef().nativeElement;
    if (video.seeking || video.paused || !this.atReviewEnd(video, goal)) return;
    if (this.repeat()) this.playGoal();
    else video.pause();
  }

  private atReviewEnd(video: HTMLVideoElement, goal: GoalChapter): boolean {
    const end = Math.min(goal.end, this.frames.duration() || Infinity);
    return video.ended || video.currentTime >= end - 0.001;
  }

  protected onPause(): void {
    this.paused.set(true);
    if (this.source()?.kind === 'file') this.loop.refreshStill?.();
  }

  protected onVideoEnd(): void {
    if (this.reviewing() && this.repeat()) this.playGoal();
  }

  private resume(video: HTMLVideoElement): void {
    // Rapid timeline seeks and pause clicks may interrupt the pending play promise.
    void video.play().catch(() => this.paused.set(video.paused));
  }

  protected togglePause(): void {
    const video = this.videoRef().nativeElement;
    if (video.paused) {
      const goal = this.reviewing();
      if (goal && this.atReviewEnd(video, goal)) {
        this.playGoal();
        return;
      }
      this.resume(video);
    } else {
      video.pause();
      this.paused.set(true);
    }
  }

  protected stepFrames(frames: number): void {
    this.paused.set(true);
    const goal = this.reviewing();
    void this.frames.step(frames).then(() => {
      if (!goal || this.reviewing() !== goal) return;
      const time = this.frames.time();
      if (time < goal.start - 0.001 || time > goal.end + 0.001) {
        this.frames.jump(Math.min(goal.end, Math.max(goal.start, time)));
      }
    });
  }

  protected scrub(event: Event): void {
    const time = this.numberValue(event);
    const goal = this.reviewing();
    if (goal && (time < goal.start || time > goal.end)) this.exitReview();
    this.frames.jump(time);
  }

  /** A source shortcut must never replace a running capture or intercept input in a form. */
  protected onKey(event: KeyboardEvent): void {
    const target = event.target instanceof Element ? event.target : null;
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      this.practice.session() ||
      this.replayOpen() ||
      this.scenes.playing() ||
      this.guide().nativeElement.open ||
      target?.closest('input, select, textarea, [contenteditable], dialog, [role="dialog"]')
    )
      return;

    if (this.sourcesOpen() && event.key === 'Escape') {
      event.preventDefault();
      this.closeSources();
      return;
    }
    if (!event.repeat && this.shortcuts() && event.key === '?') {
      event.preventDefault();
      this.guide().nativeElement.showModal();
      return;
    }
    const option = this.availableSources[Number(event.key) - 1];
    if (!event.repeat && this.canChooseByKey() && option) {
      event.preventDefault();
      this.chooseSource(option.kind);
      return;
    }
    if (this.sourcesOpen() || this.source()?.kind !== 'file' || this.calibrating()) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const frames = event.shiftKey ? 10 : 1;
      this.stepFrames(event.key === 'ArrowLeft' ? -frames : frames);
    } else if (event.key === ' ' && !event.repeat && !target?.closest('button, summary, a')) {
      event.preventDefault();
      this.togglePause();
    }
  }

  protected onMetadata(event: Event): void {
    const video = event.target as HTMLVideoElement;
    const { videoWidth: width, videoHeight: height } = video;
    // Of a player that is partly out of sight only the rest is captured.
    this.cropped.set(!!this.player() && Math.abs((height * 16) / (width * 9) - 1) > 0.02);
    this.videoSize.set(width && height && !this.cropped() ? { width, height } : null);
  }

  // ---------- settings ----------

  protected updateSettings(patch: Partial<LiveSettings>): void {
    this.settings.update((s) => ({ ...s, ...patch }));
    saveSettings(this.settings());
  }

  protected checked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  protected numberValue(event: Event): number {
    return Number((event.target as HTMLInputElement | HTMLSelectElement).value);
  }

  protected changePlaybackRate(rate: number): void {
    const video = this.videoRef().nativeElement;
    try {
      video.playbackRate = rate;
      this.playbackRate.set(video.playbackRate);
    } catch {
      this.notice.set({ text: 'Dieses Abspieltempo wird in deinem Browser nicht unterstützt.' });
    }
  }

  // ---------- calibration ----------

  /** Try the current camera angle without overwriting a saved manual calibration. */
  private withPitch(calibration: Calibration, frame = this.grabFrame()): Calibration {
    if (calibration.surfaceColor || !frame) return calibration;
    const projection = new TableProjection(this.profile, calibration, frame.width, frame.height);
    return {...calibration, surfaceColor: pitchColor(frame, this.profile, projection) ?? undefined};
  }

  protected async detectTable(): Promise<void> {
    const source = this.source();
    this.autoCalibrating.set(true);
    // The button lies below the player. Its picture is complete again shortly after scrolling back.
    this.showPlayer();
    for (let wait = 0; this.cropped() && wait < 20; wait++)
      await new Promise((resolve) => setTimeout(resolve, 100));
    const located = await this.locateTable();
    if (this.source() !== source) return;
    this.autoCalibrating.set(false);
    if (this.calibrating()) return;
    if (located?.state === 'found') {
      this.error.set(null);
      this.propose(located.calibration);
      return;
    }
    // Nobody has confirmed the last guess, so the next picture with a table may replace it.
    if (this.liveInput() && this.unsavedCalibration() && !this.originalCalibration())
      this.calibration.set(null);
    this.error.set(this.searching() ? null : NOT_LOCATED[located?.state ?? 'unclear']);
  }

  /** Uses a detected calibration. A saved one stays until the user replaces it. */
  private propose(calibration: Calibration): void {
    if (!this.unsavedCalibration()) this.originalCalibration.set(this.calibration());
    this.calibration.set(calibration);
    this.unsavedCalibration.set(true);
    this.autoCalibrated.set(true);
  }

  protected saveDetectedTable(): void {
    const calibration = this.calibration();
    if (calibration) this.finishCalibration(calibration);
  }

  protected startCalibration(): void {
    this.calibrationSession.set(
      new CalibrationSession(
        this.aspect(),
        (p) => this.sampleColorAt(p),
        (calibration) => this.finishCalibration(calibration),
        () => this.grabFrame(),
        this.profile,
      ),
    );
  }

  protected readonly ballColors = BALL_COLORS;
  /** Empty for a colour taken from the picture. */
  protected readonly ballName = computed(() => {
    const color = this.calibration()?.ballColor;
    const same = (other?: Rgb) =>
      other?.r === color?.r && other?.g === color?.g && other?.b === color?.b;
    return BALL_COLORS.find((ball) => same(ball.color))?.name ?? '';
  });

  protected chooseBall(event: Event): void {
    const name = (event.target as HTMLSelectElement).value;
    const {color: ballColor} = BALL_COLORS.find((ball) => ball.name === name)!;
    const calibration = {...this.calibration()!, ballColor};
    this.calibration.set(calibration);
    if (!this.unsavedCalibration()) this.storeCalibration(calibration);
  }

  private storeCalibration(calibration: Calibration): void {
    const source = this.source();
    if (this.calibrationKey) {
      saveVideoCalibration(this.calibrationKey, calibration);
    } else if (source?.kind === 'camera') {
      saveCalibration(calibration, source.deviceId);
    }
  }

  private finishCalibration(calibration: Calibration): void {
    calibration = this.withPitch(calibration);
    this.storeCalibration(calibration);
    this.originalCalibration.set(null);
    this.calibration.set(calibration);
    this.unsavedCalibration.set(false);
    this.autoCalibrated.set(false);
    this.calibrationSession.set(null);
  }

  // ---------- simulator camera ----------

  protected stagePointer(event: PointerEvent, phase: PointerPhase): void {
    const simulator = this.simulator();
    if (simulator && !this.calibrating()) {
      if (this.practice.live() && phase === 'down' && (event.button !== 0 || event.altKey)) return;
      this.gestures.pointer(event, phase, simulator);
    }
  }

  protected stageWheel(event: WheelEvent): void {
    const simulator = this.simulator();
    if (simulator && !this.practice.live()) {
      this.gestures.wheel(event, simulator);
    }
  }

  // ---------- measuring ----------

  protected clearMeasurement(): void {
    this.measurement.clear();
    this.refreshMeasurement();
  }

  private refreshMeasurement(): void {
    this.measurements.set(this.measurement.results());
    this.measureSnippet.set(this.measurement.configSnippet());
  }

  // ---------- recording ----------

  /** Records the picture with all lines as a video file; a second tap stops and saves it. */
  protected async toggleRecording(): Promise<void> {
    if (this.clip.recording()) {
      await this.clip.stop(CLIP_NAME);
      return;
    }
    this.clip.start(this.videoRef().nativeElement, this.overlayRef().nativeElement);
  }

  // ---------- analysis ----------

  private flightAt(time: number): GoalChapter | undefined {
    if (this.source()?.kind !== 'file') return;
    const mediaTime = time * this.slowMotion();
    return this.index
      .goals()
      .find(
        (g) =>
          g.shot?.trail?.length && mediaTime >= g.release - 0.0001 && mediaTime <= g.at + 0.0001,
      );
  }

  private observedFrame: number | null = null;

  /** Every analysed frame goes to the game and the measuring. */
  private analysed(result: FrameResult, time: number): void {
    const flight = this.paused() || this.reviewing() ? undefined : this.flightAt(time);
    this.liveTable()?.show(flight?.shot ? { ...result, event: flight.shot } : result);
    if (this.reviewing()) return;
    const file = this.source()?.kind === 'file';
    if ((file || (!this.training && this.liveInput())) && !this.videoRef().nativeElement.paused)
      this.index.observe(result);
    if (this.training) this.practice.observe(result);
    else {
      const observing = file && this.game.active();
      const frames = observing ? this.index.played(this.observedFrame, time) : null;
      this.observedFrame = observing ? time : null;
      if (frames) {
        for (const frame of frames) this.game.add(forStatistics(frame), true);
      } else this.game.add(forStatistics(result), file);
    }
    if (result.measured) {
      this.measurement.add(result.measured);
    }
  }

  private sampleColorAt(p: Point): Rgb | null {
    const size = this.processingSize();
    if (!size) {
      return null;
    }
    const ctx = this.prepareFrameCanvas(size.width, size.height);
    ctx.drawImage(this.videoRef().nativeElement, 0, 0, size.width, size.height);
    const frame = ctx.getImageData(0, 0, size.width, size.height);
    return sampleColor(frame, p.x * size.width, p.y * size.height, 2);
  }

  /** The current video picture at analysis size, for the automatic calibration. */
  private grabFrame(): ImageData | null {
    const size = this.processingSize();
    const video = this.videoRef().nativeElement;
    if (!size || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      return null;
    }
    const ctx = this.prepareFrameCanvas(size.width, size.height);
    ctx.drawImage(video, 0, 0, size.width, size.height);
    return ctx.getImageData(0, 0, size.width, size.height);
  }

  private prepareFrameCanvas(width: number, height: number): CanvasRenderingContext2D {
    if (this.frameCanvas.width !== width) {
      this.frameCanvas.width = width;
    }
    if (this.frameCanvas.height !== height) {
      this.frameCanvas.height = height;
    }
    return this.frameCanvas.getContext('2d', { willReadFrequently: true })!;
  }
}

/** "12.11. 21:40" */
function sessionStamp(): string {
  return new Date().toLocaleString('de-DE', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
