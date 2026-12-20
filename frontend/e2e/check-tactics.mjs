// Run with the same dev server and Chrome settings as check-training.mjs.
// Only the camera source and speech engine are simulated. The video analysis,
// MediaRecorder, saved game, timeline, training log and UI are the app's own.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { openApp, inApp, launch, readScenario, loadVideo, VIDEO_DIR } from './lib.mjs';

const browser = await launch();
const errors = [];
const button = (page, name) => page.getByRole('button', { name, exact: true });
async function pageAt(path) {
  const page = await openApp(browser, path);
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(60000);
  await page.locator('app-live-page').waitFor({ state: 'attached' });
  return page;
}

async function savedMatch(name) {
  const page = await pageAt('/');
  await loadVideo(page, readScenario(name));
  await page.waitForFunction(
    () => ng.getComponent(document.querySelector('app-live-page')).index.status() === 'done',
    null,
    { timeout: 120000 },
  );
  await button(page, 'Video als Spiel speichern').click();
  await page.getByRole('link', { name: 'Gespeichertes Spiel öffnen' }).click();
  await page.locator('app-attack-chains').waitFor();
  return page;
}

async function narrow(page) {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.evaluate(() => new Promise(requestAnimationFrame));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}

async function liveTargets() {
  const sample = readScenario('schuesse-3er');
  const page = await pageAt('/training');
  await page.locator('app-training-setup').waitFor();
  await page.route('**/shots.webm', (r) =>
    r.fulfill({ path: join(VIDEO_DIR, sample.video), contentType: 'video/webm' }),
  );
  await page.evaluate((calibration) => {
    const v = document.createElement('video');
    v.src = '/shots.webm';
    v.muted = v.loop = true;
    window.shots = v;
    navigator.mediaDevices.getUserMedia = async () => {
      await v.play();
      return v.captureStream();
    };
    localStorage.setItem('foosball.calibration', JSON.stringify(calibration));
    window.calls = [];
    const engine = new EventTarget();
    engine.getVoices = () => [
      { lang: 'de-DE', localService: false },
      { lang: 'de-AT', localService: true },
    ];
    engine.speak = (utterance) => window.calls.push([utterance.voice.localService, utterance.text]);
    engine.cancel = () => {};
    Object.defineProperty(window, 'speechSynthesis', { value: engine });
    window.SpeechSynthesisUtterance = class {
      constructor(text) {
        this.text = text;
      }
    };
  }, sample.calibration);
  await button(page, 'Gast').click();
  await button(page, 'Zielschießen').click();
  await page.getByLabel('Zufällige Ziele').check();
  await page.getByLabel('Ziele vorlesen').check();
  await button(page, 'Kamera öffnen').click();
  await button(page, 'Serie aufnehmen').click();
  await page.getByLabel('Aktuelles Ziel').waitFor();
  await button(page, 'Nächstes Ziel').click();
  await page.waitForFunction(() => window.calls.length >= 2);
  const calls = await page.evaluate(() => window.calls);
  assert.notEqual(calls[0][1], calls[1][1]);
  assert.ok(calls.every(([local]) => local));
  // Capture an entire cycle even when the first shot came during setup.
  const from = await inApp(page, 'return c.practice.elapsed()');
  await page.waitForFunction(
    (t) => ng.getComponent(document.querySelector('app-live-page')).practice.elapsed() >= t + 10.1,
    from,
  );
  await button(page, 'Stopp & auswerten').click();
  await page.locator('app-training-review').waitFor({ timeout: 120000 });
  const session = await inApp(page, 'return c.practice.session()');
  assert.equal(session.randomTargets, true);
  assert.ok(session.recordedFrames > 0);
  assert.equal(session.scanned, true);
  assert.ok(
    session.attempts.length > 0,
    'Kein Schuss in ' + session.recordedFrames + ' Bildern erkannt',
  );
  for (const attempt of session.attempts) {
    const active = session.cues.findLast((cue) => cue.time <= attempt.time);
    assert.ok(active);
    assert.equal(attempt.target, active.target);
  }
  await page.getByLabel('Ziel 1', { exact: true }).selectOption('near');
  await page.waitForFunction(
    () =>
      ng.getComponent(document.querySelector('app-training-review')).session().attempts[0]
        .target === 'near',
  );
  await page.getByLabel('Schussrichtung 1').selectOption('near');
  await page.waitForFunction(
    () =>
      ng.getComponent(document.querySelector('app-training-review')).session().attempts[0]
        .result === 'hit',
  );
  await button(page, 'Serie speichern').click();
  await page.getByRole('link', { name: 'Auswertung öffnen' }).click();
  await page.waitForURL(/\/training\/[^/?]+$/);
  await page.reload();
  await page.getByLabel('Ziel 1', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Ziel 1', { exact: true }).inputValue(), 'near');
  assert.equal(await page.getByLabel('Schussrichtung 1').inputValue(), 'near');
  await narrow(page);
  console.log(
    'OK · Zielwechsel, lokale Stimme, Zeitabgleich, Korrektur und erneutes Öffnen',
    session.cues.length,
    session.attempts.length,
  );
  await page.context().close();
}

async function attacks() {
  const page = await savedMatch('paesse-5-3');
  const report = page.locator('app-attack-chains');
  await report.getByText('Angriffsfolgen', { exact: true }).click();
  await button(report, 'Gast').click();
  await report.getByText(/Passfolgen ansehen \(2\)/).click();
  const links = report.getByRole('button', { name: /Pass bei .* ansehen/ });
  assert.equal(await links.count(), 2);
  await narrow(page);
  await links.first().click();
  await page.locator('app-live-page').waitFor({ state: 'attached' });
  console.log('OK · Angriffsfolgen und Sprung ins Video');
  await page.context().close();
}

async function defence() {
  const page = await savedMatch('schuesse-3er');
  const report = page.locator('app-defence-rhythm');
  await report.getByText('Abwehrrhythmus und Schussfenster', { exact: true }).click();
  await report.getByText(/Heim verteidigt · 3/).waitFor();
  await report.getByLabel('Schuss', { exact: true }).selectOption({ index: 1 });
  await narrow(page);
  const expected = await report.evaluate((el) => {
    const component = ng.getComponent(el);
    return (component.selection().time - 0.3) * component.game().data.video.slowMotion;
  });
  await button(report, '0,3 s vorher').click();
  await page.locator('app-live-page').waitFor({ state: 'attached' });
  await page.waitForFunction((time) => {
    const video = document.querySelector('app-live-page video');
    return video?.paused && !video.seeking && Math.abs(video.currentTime - time) < 0.05;
  }, expected);
  console.log('OK · Abwehrvergleich und Sprung vor den Schuss');
  await page.context().close();
}

try {
  const tests = { attacks, defence, liveTargets };
  const names = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(tests);
  for (const name of names) await tests[name]();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
