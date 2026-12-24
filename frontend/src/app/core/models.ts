import type {ScoutingData} from '../vision/scouting';
import type {Team} from '../vision/table';

export interface User {
  id: number;
  email: string;
  displayName: string;
}

export interface AuthResponse {
  token: string;
  user: User;
}

export type PlayerPosition = 'attack' | 'defense';

/** A scouted player, e.g. an opponent; only the label the user chooses is stored. */
export interface ScoutedPlayer {
  id: string;
  name: string;
  /** Stürmer (5-man and 3-man rod) or Abwehr (goalie and 2-man rod). */
  position: PlayerPosition;
  /** Shared with this team; null or missing = only for the own account. */
  teamId?: string | null;
  createdAt: string;
  updatedAt: string;
  deleted: boolean;
}

/** One scouted video or live session with its raw counts. */
export interface ScoutingRecording {
  id: string;
  /** Null until the recording is assigned to a player. */
  playerId: string | null;
  /** Video file name, or "Kamera" / "Simulator" with date. */
  title: string;
  /** Side the player played on in this recording. */
  team: Team;
  teamId?: string | null;
  savedAt: string;
  data: ScoutingData;
  updatedAt: string;
  deleted: boolean;
}

export interface StoredPlayer extends ScoutedPlayer {
  dirty: boolean;
}

export interface StoredRecording extends ScoutingRecording {
  dirty: boolean;
}

/** On the wire the counts travel as a JSON string the server keeps as it is. */
export type RecordingPayload = Omit<ScoutingRecording, 'data'> & { data: string };

export interface PlayerSyncResponse {
  serverTime: string;
  players: ScoutedPlayer[];
}

export interface RecordingSyncResponse {
  serverTime: string;
  recordings: RecordingPayload[];
}

export type GameFormat = '2v2' | '1v1';

/** Who played where; in 1 gegen 1 a team's attack and defence are the same player. */
export interface GameLineup {
  homeAttackId: string | null;
  homeDefenseId: string | null;
  awayAttackId: string | null;
  awayDefenseId: string | null;
}

/** An explicitly reviewed continuation between two events of one team, in stream time. */
export interface ReviewedLink {
  team: Team;
  from: number;
  to: number;
}

/** Raw counts of both teams of a game, each like a scouting recording of that team. */
export interface GameData {
  teams: Record<Team, ScoutingData>;
  reviewedLinks?: ReviewedLink[];
  /** The video the game was analysed from, to show its scenes again; missing for live games. */
  video?: GameVideo;
  /** Recognised goals, at stream time (s). */
  goals?: { team: Team; time: number }[];
  /**
   * Finished sets in order. The score of the game then counts won sets, without them it counts goals.
   */
  sets?: GameSet[];
  /** Moments marked by hand while observing. */
  markers?: GameMarker[];
  /** Stream time the observation began (s): the zero of the scene clock of a live game. */
  start?: number;
  /**
   * Stretches of a 2-gegen-2 game between position swaps, each with its own counts (`teams` adds
   * them up). Missing if nobody swapped.
   */
  segments?: GameSegment[];
}

/** Goals of a set and when it ended (stream time, s). */
export interface GameSet {
  home: number;
  away: number;
  time: number;
}

/** A stretch of a game between position swaps. */
export interface GameSegment {
  /** Stream time it began (s). */
  from: number;
  /** Teams whose players stood the other way round than in the lineup of the game. */
  swapped: Team[];
  teams: Record<Team, ScoutingData>;
}

export interface GameVideo {
  /** Name and size of the file, to recognise it when it is opened again. */
  key: string;
  name: string;
  /** Stream time × slowMotion = time in the video file. */
  slowMotion: number;
  /** MediaRecorder containers may not report a finite duration. */
  duration?: number;
  coverage?: 'complete' | 'partial' | 'live';
}

export interface GameMarker {
  /** Stream time (s). */
  time: number;
  label: string;
  /** Player it is about; null if the position was open. */
  playerId: string | null;
  team: Team | null;
}

/** One analysed game: both teams observed at once, created on the device like recordings. */
export interface Game extends GameLineup {
  id: string;
  /** Shared with this team (see ScoutedPlayer.teamId). */
  teamId?: string | null;
  title: string;
  playedAt: string;
  format: GameFormat;
  scoreHome: number;
  scoreAway: number;
  data: GameData;
  updatedAt: string;
  deleted: boolean;
}

export interface StoredGame extends Game {
  dirty: boolean;
}

/** On the wire the counts travel as a JSON string, as for recordings. */
export type GamePayload = Omit<Game, 'data'> & { data: string };

export interface GameSyncResponse {
  serverTime: string;
  games: GamePayload[];
}

/**
 * A few seconds of a game around a goal or a marked moment, as small JPEG pictures. The local frames support
 * replay without a source video. The optional archive encodes a separate, playable movie.
 */
export interface SceneClip {
  id: string;
  gameId: string;
  kind: 'goal' | 'marker';
  /** Stream time of the moment (s). */
  time: number;
  /** The player a marker is about; null for goals and open positions. */
  playerId: string | null;
  /** Stream time of every picture (s), ascending. */
  times: number[];
  /** One JPEG per time. */
  frames: Blob[];
  width: number;
  height: number;
}

/** What is known about a clip without loading its pictures. */
export type SceneClipInfo = Omit<SceneClip, 'times' | 'frames'> & {
  /** Stream time of the first and the last picture (s). */
  start: number;
  end: number;
  bytes: number;
};

export type NoteKind = 'strength' | 'weakness';

/**
 * A strength or weakness of a player: written by hand, or found automatically in a game
 * (`insightKey` names the rule, so the same finding from several games can be counted).
 */
export interface PlayerNote {
  id: string;
  teamId?: string | null;
  playerId: string;
  gameId: string | null;
  kind: NoteKind;
  /** E.g. "Torwart", "Pass 5→3". */
  area: string;
  text: string;
  source: 'manual' | 'auto';
  insightKey: string | null;
  createdAt: string;
  updatedAt: string;
  deleted: boolean;
}

export interface StoredNote extends PlayerNote {
  dirty: boolean;
}

export interface NoteSyncResponse {
  serverTime: string;
  notes: PlayerNote[];
}

/** A team that shares its player database, as one member sees it. */
export interface TeamInfo {
  id: string;
  name: string;
  role: 'owner' | 'member';
  /** Only the owner sees it. */
  joinCode: string | null;
  members: { userId: number; displayName: string; role: 'owner' | 'member' }[];
}
