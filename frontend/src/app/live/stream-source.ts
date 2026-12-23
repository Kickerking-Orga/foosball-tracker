/** A page URL is not media. A platform tab can instead be shared by its viewer. */
export function mediaUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error('Bitte eine vollständige Stream-Adresse eingeben.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw new Error('Nur HTTP- oder HTTPS-Medienadressen ohne Anmeldedaten sind möglich.');
  if (/(^|\.)(youtube\.com|youtu\.be|twitch\.tv|youtube-nocookie\.com)$/i.test(url.hostname))
    throw new Error('Öffne das Video im eigenen Tab und wähle „Tab oder Fenster teilen“.');
  return url;
}

/** Video and start second of a YouTube link, or null for any other address. */
export function youtubeVideo(raw: string): {id: string; start: number} | null {
  let url: URL;
  try {
    url = new URL(raw.trim().replace(/^(?!https?:)/i, 'https://'));
  } catch {
    return null;
  }
  const {hostname, pathname, searchParams} = url;
  const page = /^((www|m)\.)?youtube(-nocookie)?\.com$/.test(hostname);
  if (!page && hostname !== 'youtu.be') return null;
  const id = page
    ? (searchParams.get('v') ?? /^\/(?:live|shorts|embed)\/([^/]+)/.exec(pathname)?.[1])
    : pathname.slice(1);
  if (!id || !/^[\w-]{11}$/.test(id)) return null;
  const time = searchParams.get('t') ?? searchParams.get('start') ?? '';
  const [, h, m, s] = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(time) ?? [];
  return {id, start: 3600 * Number(h ?? 0) + 60 * Number(m ?? 0) + Number(s ?? 0)};
}

/** YouTube hands out no video data, only its own player. */
export function youtubePlayer({id, start}: {id: string; start: number}): HTMLElement {
  const box = document.createElement('div');
  box.className = 'player';
  const frame = document.createElement('iframe');
  frame.title = 'YouTube-Player';
  frame.allow = 'autoplay; encrypted-media';
  frame.referrerPolicy = 'strict-origin-when-cross-origin';
  frame.src = `https://www.youtube-nocookie.com/embed/${id}?start=${start}&playsinline=1&rel=0`;
  box.append(frame);
  return box;
}

/** https://developer.mozilla.org/docs/Web/API/RestrictionTarget, not in the TypeScript library yet. */
type RestrictionTarget = {fromElement(element: Element): Promise<object>};
type RestrictableTrack = MediaStreamTrack & {restrictTo(target: object): Promise<void>};
const restriction = () => (window as {RestrictionTarget?: RestrictionTarget}).RestrictionTarget;

/** So far Chrome and Edge on a computer can limit a shared tab to one element of the page. */
export const canCaptureElement = () => !!restriction() && !!navigator.mediaDevices?.getDisplayMedia;

/** The options offer this very tab with a single question. */
export const THIS_TAB = {
  video: {frameRate: 60},
  audio: false,
  preferCurrentTab: true,
  selfBrowserSurface: 'include',
  surfaceSwitching: 'exclude',
};

/** Leaves nothing but the element in the shared picture, not even what lies on top of it. */
export async function restrictTo(stream: MediaStream, element: Element): Promise<void> {
  const [track] = stream.getVideoTracks() as RestrictableTrack[];
  await track!.restrictTo(await restriction()!.fromElement(element));
}

/** All media decoding is client side. Never proxy private URLs or forward account credentials. */
export async function playStream(
  video: HTMLVideoElement,
  url: URL,
  signal: AbortSignal,
  fail: () => void,
): Promise<void> {
  video.crossOrigin = 'anonymous';
  video.loop = false;
  video.playbackRate = 1;
  video.addEventListener('error', fail, {once: true, signal});
  if (/\.m3u8$/i.test(url.pathname) && !video.canPlayType('application/vnd.apple.mpegurl')) {
    const {default: Hls} = await import('hls.js');
    signal.throwIfAborted();
    if (!Hls.isSupported())
      throw new Error('Dieser Browser unterstützt kein HLS. Bitte den Tab teilen.');
    const hls = new Hls({maxBufferLength: 12, backBufferLength: 10});
    signal.addEventListener('abort', () => hls.destroy(), {once: true});
    hls.on(Hls.Events.ERROR, (_, error) => {
      if (error.fatal && !signal.aborted) fail();
    });
    hls.loadSource(url.href);
    hls.attachMedia(video);
  } else video.src = url.href;
  await video.play();
}
