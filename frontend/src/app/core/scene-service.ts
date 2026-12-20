import {inject, Injectable, signal} from '@angular/core';
import {Router} from '@angular/router';
import type {GameVideo, SceneClip} from './models';
import {ScoutingStore} from './scouting-store';

/** A moment of a saved game to look at again. */
export interface SceneRequest {
  gameId: string;
  /** The video the game was analysed from; missing for live games. */
  video?: GameVideo;
  /** Stream time (s); in the video file at time × slowMotion. */
  time: number;
  label: string;
  /** Pause at the indicated instant for measurements instead of showing the lead-in. */
  exact?: boolean;
}

/** A scene for the live page, shown once its video is opened there. */
export interface VideoScene {
  gameId?:string;
  file?: File;
  video: GameVideo;
  time: number;
  label: string;
  /** Pause at the indicated instant for measurements instead of showing the lead-in. */
  exact?: boolean;
}

/** A stored clip being played. */
export interface PlayingClip {
  clip: SceneClip;
  time: number;
  label: string;
  /** Pause at the indicated instant for measurements instead of showing the lead-in. */
  exact?: boolean;
}

/**
 * Shows scenes from the games and players pages: from a clip stored with the game if one covers
 * the moment, otherwise on the live page from the video – which stays a file on the device, so
 * the live page shows the scene once that video is opened there.
 */
@Injectable({providedIn: 'root'})
export class SceneService {
  private readonly router = inject(Router);
  private readonly store = inject(ScoutingStore);
  readonly pending = signal<VideoScene | null>(null);
  readonly playing = signal<PlayingClip | null>(null);

  /** A clip covers the moment, or the game's video can be opened. */
  canShow(gameId: string, time: number, video: GameVideo | undefined): boolean {
    return !!video || this.store.clipAt(gameId, time) !== null;
  }

  async show(request: SceneRequest): Promise<void> {
    const info = this.store.clipAt(request.gameId, request.time);
    const clip = info ? await this.store.clip(info.id) : undefined;
    if (clip) {
      this.playing.set({clip, time: request.time, label: request.label, exact: request.exact});
      return;
    }
    if (!request.video) {
      return;
    }
    const file = await this.store.video(request.gameId);
    this.pending.set({gameId:request.gameId,file, video: request.video, time: request.time, label: request.label, exact: request.exact});
    void this.router.navigate(['/']);
  }
}
