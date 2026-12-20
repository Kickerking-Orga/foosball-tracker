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
