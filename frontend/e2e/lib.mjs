// Shared helpers for the video tests: browser, app access through Angular's dev API, recording.
import {readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';

export const BASE_URL = process.env.BASE_URL ?? 'https://localhost:4200';
const CHROME =
  process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
export const VIDEO_DIR = join(dirname(fileURLToPath(import.meta.url)), 'videos');

export function launch() {
  // Answers the question whether the app may share its own tab, see the YouTube check.
  return chromium.launch({executablePath: CHROME, args: ['--auto-accept-this-tab-capture']});
}

/** A fresh browser profile without account; the API is blocked, everything stays local. */
export async function openApp(browser, path = '/') {
  const context = await browser.newContext({
                                             ignoreHTTPSErrors: true,
                                             viewport: {width: 1280, height: 900},
                                             acceptDownloads: true,
                                           });
  await context.route(
    (url) => url.pathname.startsWith('/api/'),
    (route) => route.abort(),
  );
  const page = await context.newPage();
  page.on('pageerror', (error) => console.log('  Seitenfehler:', error.message));
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto(BASE_URL + path);
  return page;
}

/** Runs `body` in the page with `c` = live page component and `s` = simulator (if running). */
export function inApp(page, body, arg) {
  return page.evaluate(
    ([body, arg]) => {
      const c = ng.getComponent(document.querySelector('app-live-page'));
      const s = c.source()?.simulator;
      return new Function('c', 's', 'arg', body)(c, s, arg);
    },
    [body, arg],
  );
}

/** Rod centre (table mm) as configured in table-config.ts, read from the running app. */
export function rodX(page, index) {
  return inApp(page, 'return s.profile.rods[arg].x;', index);
}

export async function startSimulator(page, view) {
  await page.locator('.segmented button', {hasText: 'Simulator'}).click();
  await page.waitForTimeout(1200);
  await inApp(page, 's.setView(arg, true);', view);
  await page.waitForTimeout(400);
  return inApp(page, 'return s.calibration();');
}

/**
 * Fast shots need 60 fps, otherwise the ball crosses half the table between two frames. A frame
 * is taken right after the simulator drew it: with `captureStream(fps)` the browser samples the
 * canvas on its own clock, up to one frame after the ball moved, and the speeds in the video jump.
 */
export function startRecording(page, {fps = 30, bitrate = 6_000_000} = {}) {
  return page.evaluate(
    ([fps, bitrate]) => {
      const s = ng.getComponent(document.querySelector('app-live-page')).source().simulator;
      const stream = s.canvas.captureStream(0);
      const [track] = stream.getVideoTracks();
      const render = s.render.bind(s);
      let framedAt = -Infinity;
      s.render = () => {
        render();
        const now = performance.now();
        if (now - framedAt < 1000 / fps - 2) {
          return;
        }
        framedAt = now;
        track.requestFrame();
      };
      const recorder = new MediaRecorder(stream, {
        mimeType: 'video/webm;codecs=vp8',
        videoBitsPerSecond: bitrate,
      });
      window.__chunks = [];
      recorder.ondataavailable = (event) => window.__chunks.push(event.data);
      recorder.start();
      window.__recorder = recorder;
    },
    [fps, bitrate],
  );
}

/** Stops the recording and writes the video and its description next to each other. */
export async function saveRecording(page, name, meta) {
  const base64 = await page.evaluate(async () => {
    const recorder = window.__recorder;
    const stopped = new Promise((resolve) => (recorder.onstop = resolve));
    recorder.stop();
    await stopped;
    const bytes = new Uint8Array(await new Blob(window.__chunks).arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
  });
  const video = Buffer.from(base64, 'base64');
  writeFileSync(join(VIDEO_DIR, `${name}.webm`), video);
  writeFileSync(
    join(VIDEO_DIR, `${name}.json`),
    JSON.stringify({video: `${name}.webm`, ...meta}, null, 2),
  );
  return video.length;
}

export function readScenario(name) {
  return JSON.parse(readFileSync(join(VIDEO_DIR, `${name}.json`), 'utf8'));
}

/** Loads a test video in video mode, with the exact calibration of the simulator camera. */
/**
 * Opens the video like a user. The app calibrates a new video automatically; with `calibrate`
 * the exact calibration of the simulator camera replaces that afterwards.
 */
export async function loadVideo(page, scenario, {calibrate = true} = {}) {
  await page.locator('input[type=file]').first().setInputFiles(join(VIDEO_DIR, scenario.video));
  await page.waitForTimeout(800);
  if (calibrate) {
    await inApp(page, 'c.calibration.set(arg);', scenario.calibration);
    await page.waitForTimeout(300);
  }
}

export async function seek(page, seconds, {play = false} = {}) {
  await page.evaluate(
    ([seconds, play]) => {
      const video = document.querySelector('video');
      video.currentTime = seconds;
      if (play) {
        void video.play();
      }
      else {
        video.pause();
      }
    },
    [seconds, play],
  );
  await page.waitForTimeout(800);
}

export async function hints(page) {
  return page.locator('.position-hint strong').allInnerTexts();
}
