import {
  Component,
  computed,
  DestroyRef,
  effect,
  type ElementRef,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {formatNumber} from '../core/format';
import {Icon} from '../shared/icon';
import {autoCalibrate} from '../vision/auto-calibration';
import {isComplete, type Calibration} from '../vision/calibration';
import {sampleColor, type Rgb} from '../vision/color';
import type {FrameResult} from '../vision/frame-analyzer';
import type {Point} from '../vision/geometry';
import {TABLE_CONFIG} from '../../table-config';
import {TABLE} from '../vision/active-table';
import {rodLabel} from '../vision/table';
import {TableMeasurement, type RodMeasurement} from '../vision/table-measurement';
import {AnalysisLoop, type LoopConfig} from './analysis-loop';
import {AnalysisPanel} from './analysis-panel';
import {CalibrationPanel} from './calibration-panel';
import {canRecordClips, PictureRecorder} from './clip-recorder';
import {CalibrationSession} from './calibration-session';
import {Calibrator} from './calibrator';
import {
  introDone,
  loadCalibration,
  loadSettings,
  loadVideoCalibration,
  saveCalibration,
  saveIntroDone,
  saveSettings,
  saveVideoCalibration,
  videoKey,
  type LiveSettings,
} from './live-storage';
import {MeasurePanel} from './measure-panel';
import {FrameStepper} from './frame-stepper';
import {ReplayRecorder} from './replay';
import {ReplayDialog} from './replay-dialog';
import {SceneService, type VideoScene} from '../core/scene-service';
import {ScoutingStore} from '../core/scouting-store';
import {GameAnalysis, saveAnalysedGame} from './game-analysis';
import {AnalysisClient} from './analysis-client';
import {GamePanel} from './game-panel';
import {SceneClipper} from './scene-clipper';
import {SimulatorPanel} from './simulator-panel';
import {StageGestures, type PointerPhase} from './stage-gestures';
import {TruthPanel} from './truth-panel';
import {inSimulatorColors, situationFrom} from './situation';
import {GapSignal, Sound} from './sound';
import {CAMERA_PRESETS, SIMULATOR_TEAM_COLORS, TableSimulator} from './table-simulator';

const PROFILE = TABLE;
/** A scene starts this long before its moment, so the play leading to it is seen (s). */
const SCENE_LEAD = 1.5;
/** A photo is painted into its stream this often, so the analysis keeps getting frames (ms). */
const PHOTO_REPAINT_MS = 100;
/** Larger photos are scaled down; the analysis works on a few hundred pixels anyway. */
const PHOTO_MAX_WIDTH = 1920;
/** A video without calibration is calibrated from its picture: tries, and the wait before each (ms). */
const AUTO_CALIBRATION = {attempts: 6, delayMs: 300};
/** Recordings of the picture are saved under this name and the time. */
const CLIP_NAME = 'kicker-clip';

type Source =
  | { kind: 'camera'; stream: MediaStream; deviceId: string | undefined }
  | { kind: 'file'; url: string }
  /** A still picture, painted again and again into a stream so the analysis runs as for a camera. */
  | { kind: 'photo'; stream: MediaStream; repaint: number }
  | { kind: 'simulator'; stream: MediaStream; simulator: TableSimulator };

export type LivePanel = 'analysis' | 'camera' | 'game' | 'table';

@Component({
             selector: 'app-live-page',
             host: {'(document:keydown)': 'onKey($event)'},
             imports: [
               AnalysisPanel,
               Calibrator,
               CalibrationPanel,
               ReplayDialog,
               GamePanel,
               MeasurePanel,
               SimulatorPanel,
               TruthPanel,
               Icon,
             ],
             templateUrl: './live-page.html',
           })
export class LivePage {
  private readonly videoRef = viewChild.required<ElementRef<HTMLVideoElement>>('video');
  private readonly overlayRef = viewChild.required<ElementRef<HTMLCanvasElement>>('overlay');
  private readonly frameCanvas = document.createElement('canvas');
  /** The frame analysis, in a worker where possible. */
  private readonly analysis = new AnalysisClient(PROFILE);

  protected readonly profile = PROFILE;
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
  /** The video's calibration was found automatically and not checked yet. */
  protected readonly autoCalibrated = signal(false);
  protected readonly autoCalibrating = signal(false);
  /** Video whose calibration is shown and saved; null for the camera. */
  private calibrationKey: string | null = null;
  /** The opened video file, for noting its shots by hand. */
  protected readonly videoFile = signal<{ key: string; name: string } | null>(null);
  protected readonly settings = signal<LiveSettings>(loadSettings());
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
  /** The short introduction, open until it was dismissed once. */
  protected readonly introOpen = signal(!introDone());

  /** The last seconds of the picture, for the replay of the last shot and the scene clips. */
  protected readonly replay = new ReplayRecorder(PROFILE);

  /** The game being analysed; saved into the player database, with clips of its scenes. */
  protected readonly game = new GameAnalysis(PROFILE, new SceneClipper(this.replay));
  private readonly store = inject(ScoutingStore);
  private readonly sound = new Sound();
  private readonly gapSignal = new GapSignal(this.sound);

  // Replay of the last shot and recording of the picture
  protected readonly replayOpen = signal(false);
  protected readonly canRecord = canRecordClips();
  protected readonly clip = new PictureRecorder();

  // Measuring the table
  private readonly measurement = new TableMeasurement(PROFILE);
  protected readonly measuring = signal(false);
  protected readonly measurements = signal<RodMeasurement[]>(this.measurement.results());
  protected readonly measureSnippet = signal(this.measurement.configSnippet(TABLE_CONFIG.rods));

  /** Analysis of every frame, the lines over the picture and the heads-up display. */
  protected readonly loop = new AnalysisLoop(PROFILE, this.analysis, this.replay, {
    lanes: () => this.settings().lines,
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
    frameShown: () => this.clip.frame(),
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
    return size ? size.width / size.height : 16 / 9;
  });
  protected readonly processingSize = computed(() => {
    const size = this.videoSize();
    if (!size) {
      return null;
    }
    const width = Math.min(this.settings().processingWidth, size.width);
    return {width, height: Math.round((width * size.height) / size.width)};
  });

  protected readonly formatNumber = formatNumber;

  constructor() {
    // Restart the analysis loop whenever its inputs change.
    effect((onCleanup) => {
      const source = this.source();
      const size = this.processingSize();
      const {shots, bankShots, passes, bestPositions, bestPositionCount, trail} = this.settings();
      if (!source || !size) {
        return;
      }
      const cameraMoving = this.simulator()?.cameraMoving() ?? false;
      const config: LoopConfig = {
        source: source.kind,
        ...size,
        calibration: this.activeCalibration(),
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

    effect(() => this.game.setSlowMotion(this.slowMotion()));

    // A scene picked on the games or players page.
    effect(() => {
      const request = this.scenes.pending();
      if (request) {
        untracked(() => this.showScene(request));
      }
    });

    // Switching all lines must show at once, also on a paused frame, without a new analysis.
    effect(() => {
      this.settings().lines;
      untracked(() => this.loop.redraw());
    });

    // Keep the screen on while the camera is analysing.
    effect((onCleanup) => {
      if (this.source()?.kind !== 'camera' || !('wakeLock' in navigator)) {
        return;
      }
      let lock: WakeLockSentinel | null = null;
      navigator.wakeLock
        .request('screen')
        .then((l) => (lock = l))
        .catch(() => undefined);
      onCleanup(() => void lock?.release());
    });

    inject(DestroyRef).onDestroy(() => {
      this.stopSource();
      this.replay.dispose();
      this.analysis.dispose();
    });
  }

  // ---------- sources ----------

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
                                                  ? {deviceId: {exact: deviceId}}
                                                  : {facingMode: {ideal: 'environment'}}),
                                              width: {ideal: 1280},
                                              height: {ideal: 720},
                                              frameRate: {ideal: 60},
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
      this.source.set({kind: 'camera', stream, deviceId: activeDeviceId});
      if (!switching) {
        this.game.newSource(`Kamera ${sessionStamp()}`);
      }
      await video.play();
      if (request !== this.cameraRequest) {
        return;
      }
      this.paused.set(false);
      await this.refreshCameras(devices, request);
    }
    catch (e) {
      if (request !== this.cameraRequest) {
        return;
      }
      if (this.source()?.kind === 'camera') {
        this.resetSource(switching);
      }
      else {
        stream?.getTracks().forEach((track) => track.stop());
      }
      this.error.set(
        `Kamera konnte nicht gestartet werden: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    finally {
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
    }
    catch (e) {
      if (request !== this.cameraRequest) {
        return;
      }
      this.cameras.set([]);
      this.error.set(
        `Kameraauswahl konnte nicht geladen werden: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  protected async openFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) {
      return;
    }
    this.error.set(null);
    this.stopSource();
    const key = videoKey(file);
    const stored = loadVideoCalibration(key);
    this.calibrationKey = key;
    this.calibration.set(stored);
    const url = URL.createObjectURL(file);
    this.game.newSource(file.name.replace(/\.[^.]+$/, ''), {key, name: file.name});
    this.videoFile.set({key, name: file.name});
    const video = this.videoRef().nativeElement;
    this.frames.attach(video);
    video.src = url;
    video.loop = true;
    video.playbackRate = this.playbackRate();
    this.source.set({kind: 'file', url});
    try {
      await video.play();
      this.paused.set(false);
    }
    catch {
      this.paused.set(true);
    }
    const scene = this.scenes.pending();
    if (scene) {
      this.showScene(scene);
    }
    if (!stored) {
      await this.calibrateAutomatically(key);
    }
  }

  /** Shows a scene if its video is open; otherwise asks for it. */
  private showScene(request: VideoScene): void {
    if (this.source()?.kind !== 'file' || this.calibrationKey !== request.video.key) {
      this.notice.set({
                        text: `Szene „${request.label}“: bitte das Video „${request.video.name}“ öffnen.`,
                        openVideo: true,
                      });
      return;
    }
    this.scenes.pending.set(null);
    this.slowMotion.set(request.video.slowMotion);
    this.videoRef().nativeElement.pause();
    this.paused.set(true);
    this.frames.jump(Math.max(0, request.time * request.video.slowMotion - SCENE_LEAD));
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
    if (!file) {
      return;
    }
    this.error.set(null);
    let image: ImageBitmap;
    try {
      // Phone photos carry their rotation in the EXIF data.
      image = await createImageBitmap(file, {imageOrientation: 'from-image'});
    }
    catch {
      this.error.set('Das Foto konnte nicht gelesen werden.');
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
    this.source.set({kind: 'photo', stream, repaint});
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
    const {homeColor, awayColor} = this.activeCalibration() ?? {};
    let situation = situationFrom(result, PROFILE);
    if (homeColor && awayColor) {
      const picture = {home: homeColor, away: awayColor};
      situation = inSimulatorColors(situation, picture, SIMULATOR_TEAM_COLORS, PROFILE);
    }
    await this.startSimulator();
    this.simulator()?.setSituation(situation);
    const missing = [
      ...situation.unknown.map((index) => rodLabel(PROFILE.rods[index]!)),
      ...(situation.ball ? [] : ['Ball']),
    ];
    if (missing.length > 0) {
      this.notice.set({
                        text: `Im Bild nicht erkannt: ${missing.join(', ')}. Bitte im Simulator von Hand setzen (Stangen stehen in der Mitte).`,
                      });
    }
  }

  /** Calibrates a new video from its first frames; the user can still check and correct it. */
  private async calibrateAutomatically(key: string): Promise<void> {
    this.autoCalibrating.set(true);
    try {
      for (let attempt = 0; attempt < AUTO_CALIBRATION.attempts; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, AUTO_CALIBRATION.delayMs));
        // Another video, or calibrated by hand in the meantime.
        if (this.calibrationKey !== key || this.calibration() || this.calibrating()) {
          return;
        }
        const frame = this.grabFrame();
        const calibration = frame ? autoCalibrate(frame, PROFILE) : null;
        if (calibration) {
          saveVideoCalibration(key, calibration);
          this.calibration.set(calibration);
          this.autoCalibrated.set(true);
          return;
        }
      }
    }
    finally {
      if (this.calibrationKey === key) {
        this.autoCalibrating.set(false);
      }
    }
  }

  protected async startSimulator(): Promise<void> {
    this.error.set(null);
    this.stopSource();
    const upright = window.innerHeight > window.innerWidth;
    const simulator = new TableSimulator(
      PROFILE,
      CAMERA_PRESETS[0]!.view(PROFILE),
      upright ? 'upright' : 'wide',
    );
    simulator.start();
    const stream = simulator.canvas.captureStream(60);
    const video = this.videoRef().nativeElement;
    video.srcObject = stream;
    this.source.set({kind: 'simulator', stream, simulator});
    this.game.newSource(`Simulator ${sessionStamp()}`);
    this.panel.set('camera');
    await video.play();
    this.paused.set(false);
  }

  protected stopSource(): void {
    this.resetSource();
  }

  private resetSource(keepGame = false): void {
    this.cameraRequest++;
    this.cameraOpening.set(false);
    this.notice.set(null);
    void this.clip.stop(CLIP_NAME);
    // Changing the camera of a live game should not end that game.
    if (!keepGame && this.game.hasData()) {
      void saveAnalysedGame(this.game, this.store, PROFILE);
    }
    const current = this.source();
    if (current?.kind === 'simulator') {
      current.simulator.stop();
    }
    if (current?.kind === 'photo') {
      window.clearInterval(current.repaint);
    }
    if (current?.kind === 'camera' || current?.kind === 'simulator' || current?.kind === 'photo') {
      current.stream.getTracks().forEach((track) => track.stop());
    }
    if (current?.kind === 'file') {
      URL.revokeObjectURL(current.url);
    }
    this.frames.detach();
    this.loop.latest = null;
    this.calibrationKey = null;
    this.videoFile.set(null);
    this.autoCalibrated.set(false);
    this.autoCalibrating.set(false);
    this.source.set(null);
    this.videoSize.set(null);
    this.calibrationSession.set(null);
    this.cameraMode.set(false);
    if (this.panel() === 'camera') {
      this.panel.set('analysis');
    }
    const video = this.videoRef().nativeElement;
    video.pause();
    video.srcObject = null;
    video.removeAttribute('src');
  }

  protected showIntro(open: boolean): void {
    this.introOpen.set(open);
    saveIntroDone(!open);
  }

  protected togglePause(): void {
    const video = this.videoRef().nativeElement;
    if (video.paused) {
      void video.play().then(() => this.paused.set(false));
    }
    else {
      video.pause();
      this.paused.set(true);
    }
  }

  protected stepFrames(frames: number): void {
    this.paused.set(true);
    void this.frames.step(frames);
  }

  protected scrub(event: Event): void {
    this.frames.jump(this.numberValue(event));
  }

  /** ← / → one frame, with Shift ten; space plays and pauses. Only for an opened video. */
  protected onKey(event: KeyboardEvent): void {
    if (this.source()?.kind !== 'file' || this.calibrating() || this.replayOpen()) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, select, textarea, [contenteditable="true"], dialog')) {
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const frames = event.shiftKey ? 10 : 1;
      this.stepFrames(event.key === 'ArrowLeft' ? -frames : frames);
    }
    else if (event.key === ' ' && !target?.closest('button')) {
      event.preventDefault();
      this.togglePause();
    }
  }

  protected onMetadata(event: Event): void {
    const video = event.target as HTMLVideoElement;
    const {videoWidth: width, videoHeight: height} = video;
    this.videoSize.set(width && height ? {width, height} : null);
  }

  // ---------- settings ----------

  protected updateSettings(patch: Partial<LiveSettings>): void {
    // The gap signal is switched on from a click, which also unlocks the sound.
    if (patch.gapSignal) {
      this.sound.enable();
    }
    this.settings.update((s) => ({...s, ...patch}));
    saveSettings(this.settings());
  }

  protected checked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  protected numberValue(event: Event): number {
    return Number((event.target as HTMLInputElement | HTMLSelectElement).value);
  }

  protected changePlaybackRate(rate: number): void {
    this.playbackRate.set(rate);
    this.videoRef().nativeElement.playbackRate = rate;
  }

  // ---------- calibration ----------

  protected startCalibration(): void {
    this.calibrationSession.set(
      new CalibrationSession(
        this.aspect(),
        (p) => this.sampleColorAt(p),
        (calibration) => this.finishCalibration(calibration),
        () => this.grabFrame(),
        PROFILE,
      ),
    );
  }

  private finishCalibration(calibration: Calibration): void {
    const source = this.source();
    if (this.calibrationKey) {
      saveVideoCalibration(this.calibrationKey, calibration);
    }
    else if (source?.kind === 'camera') {
      saveCalibration(calibration, source.deviceId);
    }
    this.calibration.set(calibration);
    this.autoCalibrated.set(false);
    this.calibrationSession.set(null);
  }

  // ---------- simulator camera ----------

  protected stagePointer(event: PointerEvent, phase: PointerPhase): void {
    const simulator = this.simulator();
    if (simulator && !this.calibrating()) {
      this.gestures.pointer(event, phase, simulator);
    }
  }

  protected stageWheel(event: WheelEvent): void {
    const simulator = this.simulator();
    if (simulator) {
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
    this.measureSnippet.set(this.measurement.configSnippet(TABLE_CONFIG.rods));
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

  /** Every analysed frame goes to the game, the gap signal and the measuring. */
  private analysed(result: FrameResult, time: number): void {
    this.game.add(result, this.source()?.kind === 'file');
    if (this.settings().gapSignal) {
      this.gapSignal.update(result.straightOpen, time);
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
    return this.frameCanvas.getContext('2d', {willReadFrequently: true})!;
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
