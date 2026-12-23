import {HttpClient} from '@angular/common/http';
import {computed, inject, Injectable, InjectionToken, isDevMode, signal} from '@angular/core';
import {firstValueFrom} from 'rxjs';
import {AuthStore} from '../core/auth';
import {tableForStyle} from '../vision/active-table';
import type {LivePage} from './live-page';
import {DEFAULT_TABLE_STYLE, TABLE_STYLES, type TableStyle} from './table-styles';

/** Library metadata only, the recordings are not part of the app. Opening a title seeks to a useful camera view.
 * No recording ID or labelled ball positions reach the analyser. */
export interface Example {
  id: string;
  title: string;
  style: TableStyle;
  start: number;
  youtube?: string;
}

/** An example whose recording is available. */
export interface LibraryExample extends Example {
  video: string;
  calibration: string | null;
  bytes?: number;
}

export const EXAMPLES: readonly Example[] = [
  {id: 'leonhart-original', title: 'Leonhart · Original', style: 'leonhart', start: 18},
  {
    id: 'gar',
    title: 'Garlando · Burmetler / Burmetler',
    style: 'garlando',
    start: 75,
    youtube: 'xw70pa5zdyc',
  },
  {
    id: 'tor',
    title: 'Tornado · Spredeman / Moore',
    style: 'tornado',
    start: 129,
    youtube: 'vNVKCG_mbvc',
  },
  {
    id: 'leo',
    title: 'Leonhart · Spredeman / Aust',
    style: 'leonhart',
    start: 33,
    youtube: 'SoHUlpts6a0',
  },
  {
    id: 'bon',
    title: 'Bonzini · Deutschland / Frankreich',
    style: DEFAULT_TABLE_STYLE,
    start: 45,
    youtube: 'I62p3YHm1-o',
  },
  {id: 'hes', title: 'Ullrich · Hessen 2011', style: 'ullrich', start: 81, youtube: 'suUre2ZJmOU'},
  {id: 'low', title: 'Tornado · Moore / Park', style: 'tornado', start: 43, youtube: '-vnm7junh6Q'},
  {
    id: 'ham',
    title: 'Hamburg · St. Pauli 05',
    style: DEFAULT_TABLE_STYLE,
    start: 63,
    youtube: 'qn1QHnHohqU',
  },
];

export function exampleFrom(search: string) {
  const id = new URLSearchParams(search).get('example');
  return EXAMPLES.find((item) => item.id === id);
}

export function initialStyle(search: string): TableStyle {
  const style = new URLSearchParams(search).get('table');
  if (style === 'classic') return DEFAULT_TABLE_STYLE;
  return style && Object.hasOwn(TABLE_STYLES, style)
    ? (style as TableStyle)
    : (exampleFrom(search)?.style ?? DEFAULT_TABLE_STYLE);
}

/** Recordings from the example server on this computer or, signed in, from Nextcloud. */
@Injectable({providedIn: 'root'})
export class ExampleLibrary {
  private readonly auth = inject(AuthStore);
  private readonly http = inject(HttpClient);
  readonly items = signal<readonly LibraryExample[]>([]);

  async load(): Promise<readonly LibraryExample[]> {
    const items = (isDevMode() && (await this.local())) || (await this.online());
    this.items.set(items);
    return items;
  }

  private async local(): Promise<LibraryExample[] | null> {
    const folder = location.origin + '/examples/';
    try {
      const manifest = await (await fetch(folder + 'calibrations/index.json')).json();
      if (manifest?.local !== true) return null;
    } catch {
      return null;
    }
    return EXAMPLES.map((item) => ({
      ...item,
      video: folder + item.id + '.mp4',
      calibration: folder + 'calibrations/' + item.id + '.json',
    }));
  }

  private async online(): Promise<LibraryExample[]> {
    if (!this.auth.user()) return [];
    type Answer = {examples: Pick<LibraryExample, 'id' | 'video' | 'calibration' | 'bytes'>[]};
    try {
      const {examples} = await firstValueFrom(this.http.get<Answer>('/api/examples'));
      return EXAMPLES.flatMap((item) => {
        const found = examples.find(({id}) => id === item.id);
        // The worker that decodes the recording needs a complete address.
        const video = found && new URL(found.video, location.origin).href;
        return found ? [{...item, ...found, video: video!}] : [];
      });
    } catch {
      return [];
    }
  }
}

/** The table picked in this tab. It stays selected while other pages are open. */
@Injectable({providedIn: 'root'})
export class TableChoice {
  readonly style = signal<TableStyle>(initialStyle(location.search));
  readonly profile = computed(() => tableForStyle(this.style()));
  /** Whether the design panel is unfolded, so it survives a rebuild of the live page. */
  readonly panelOpen = signal(false);
  /** Continues the running source in the live page built for the new dimensions. */
  reopen: ((page: LivePage) => void) | null = null;
  /** The rebuild removed the focused table button; its successor takes the focus. */
  refocus = false;
}

// Workers, replay views, statistics and the simulator of one live page must all use the
// same physical table. LiveHost builds a new page when the dimensions change.
export const LIVE_PROFILE = new InjectionToken('Live table profile', {
  factory: () => inject(TableChoice).profile(),
});
