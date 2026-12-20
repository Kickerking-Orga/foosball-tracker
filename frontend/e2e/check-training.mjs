// With a local dev server, CHROME_PATH and BASE_URL as in check-video-mode.mjs.
// Uses the repository's synthetic pass fixture. No external camera or backend.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { openApp, inApp, launch, readScenario, loadVideo, VIDEO_DIR } from './lib.mjs';

const browser = await launch();
const errors = [];
const sample = readScenario('paesse-5-3');
const check = (page) => {
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(20000);
  return page;
};
const button = (page, name) => page.getByRole('button', { name, exact: true });
const narrow = async (page) => {
  await page.setViewportSize({ width: 375, height: 812 });
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'horizontal overflow',
  );
  await page.setViewportSize({ width: 1280, height: 900 });
};
try {
  const page = check(await openApp(browser));
  await page.setViewportSize({ width: 375, height: 812 });
  const training = page.getByRole('link', { name: 'Training', exact: true });
  await training.click();
  const setup = page.locator('app-training-setup');
  await setup.waitFor();
  assert.equal(await training.getAttribute('aria-current'), 'page');
  const source = button(page, 'Quelle wählen');
  await source.press('ArrowDown');
  const cameraOption = button(page, 'Kamera öffnen');
  await cameraOption.waitFor();
  assert.ok(await cameraOption.evaluate((el) => el === document.activeElement));
  const options = page.getByRole('group', { name: 'Quelle', exact: true }).getByRole('button');
  assert.equal(await options.count(), 4);
  assert.equal(await button(page, 'Foto').count(), 0);
  await page.keyboard.press('Escape');
  await cameraOption.waitFor({ state: 'hidden' });
  assert.equal(await source.getAttribute('aria-expanded'), 'false');
  assert.ok(await source.evaluate((el) => el === document.activeElement));
  await button(page, 'Übung').click();
  assert.ok(await setup.evaluate((el) => el.getBoundingClientRect().top < innerHeight / 2));
  await narrow(page);
  await setup.locator('summary').first().click();
  await page.getByLabel('Name oder Kürzel').fill('Pat');
  await button(page, 'Anlegen').click();
  await page.waitForFunction(
    () => document.querySelector('app-training-setup .fields select').value !== '',
  );
  await button(page, 'Gast').click();
  await loadVideo(page, sample);
  await page.waitForFunction(
    () => ng.getComponent(document.querySelector('app-live-page')).index.status() === 'done',
  );
  await button(page, 'Als Serie auswerten').click();
  const review = page.locator('app-training-review');
  await review.waitFor();
  await page.keyboard.press('?');
  assert.equal(await page.locator('dialog.guide[open]').count(), 0);
  assert.match(await review.innerText(), /2 von 3 angenommen/);
  assert.match(await review.innerText(), /Bande 1\/1/);
  await button(review, '3D daneben').click();
  await page.waitForFunction(() => {
    const table = document.querySelector('app-training-table');
    return table && ng.getComponent(table).shown();
  });
  assert.ok(
    await inApp(
      page,
      "return ng.getComponent(document.querySelector('app-training-table')).index===c.index",
    ),
  );
  await button(review, '3D daneben').click();
  await button(page, 'Versuche 3 und 1 vergleichen').click();
  const secondVideo = review.locator('video[aria-label="Vergleichsversuch"]');
  await secondVideo.waitFor();
  await button(page, 'Versuch 1 im Replay öffnen').click();
  // Opening the single attempt replaces the comparison options on the next render.
  await secondVideo.waitFor({ state: 'detached' });
  await page.getByLabel('Vergleichen mit').selectOption({ index: 1 });
  await secondVideo.waitFor();
  await button(page, 'Zum Abspiel').click();
  await page.waitForFunction(() => {
    const videos = Array.from(document.querySelectorAll('app-training-replay video'));
    return videos.length === 2 && videos.every((v) => v.readyState >= 2 && !v.seeking);
  });
  const times = await page
    .locator('app-training-replay video')
    .evaluateAll((v) => v.map((el) => el.currentTime));
  assert.equal(times.length, 2);
  assert.ok(times[1] - times[0] > 2);
  await narrow(page);
  await button(review, 'Abspielen').click();
  await page.waitForFunction(
    () => document.querySelector('app-training-replay video').currentTime > 1.15,
  );
  await button(review, 'Pause').click();
  await page.getByLabel('Ergebnis 3').selectOption('unknown');
  await review.getByText('2 von 2 angenommen').waitFor();
  await page.getByLabel('Trainingsnotiz').fill('Fangposition prüfen');
  await page.getByLabel(/Komplette Datei/).check();
  await button(page, 'Serie speichern').click();
  await page.getByRole('link', { name: 'Auswertung öffnen' }).click();
  await page.locator('app-training-editor').waitFor();
  await page.reload();
  await review.waitFor();
  assert.equal(await page.getByLabel('Trainingsnotiz').inputValue(), 'Fangposition prüfen');
  assert.equal(await page.getByLabel('Ergebnis 3').inputValue(), 'unknown');
  await review.locator('video').waitFor();
  await button(review, '3D daneben').click();
  await page.waitForFunction(
    () => {
      const table = document.querySelector('app-training-table');
      return table && ng.getComponent(table).shown();
    },
    null,
    { timeout: 30000 },
  );
  await button(review, '3D daneben').click();
  await page.getByLabel('Ergebnis 3').selectOption('missed');
  await button(page, 'Änderungen speichern').click();
  await page.getByText('Änderungen gespeichert.').waitFor();
  await page.getByRole('link', { name: 'Serie wiederholen' }).click();
  await button(page, 'Gast').waitFor();
  await page.waitForFunction(
    () => document.querySelector('app-training-setup .fields select').value !== '',
  );
  assert.equal(await button(page, 'Gast').getAttribute('aria-pressed'), 'true');
  assert.equal(await inApp(page, 'return c.store.games().length'), 0);
  assert.equal(await inApp(page, 'return c.store.trainingSessions().length'), 1);
  const player = await inApp(page, 'return c.store.players()[0].id');
  await page.goto(new URL('/players/' + player, page.url()).href);
  await page.locator('app-training-history article').waitFor();
  assert.match(await page.locator('app-training-history').innerText(), /2\/3/);
  await page.locator('app-training-plan a', { hasText: 'Versuche starten' }).last().click();
  await setup.waitFor();
  await page.waitForFunction(
    () => document.querySelector('app-training-setup .fields select').value !== '',
  );
  assert.equal(await setup.getByLabel('Deckung').inputValue(), 'fixed');
  await page.locator('app-training-history a', { hasText: 'Auswerten' }).click();
  await button(page, 'Serie löschen').click();
  await page.locator('app-training-setup').waitFor();
  assert.equal(await inApp(page, 'return c.store.trainingSessions().length'), 0);
  console.log(
    'OK · Passserie, Vergleich, Korrektur, lokales Video, Spielerprofil, Wiederholen und Löschen',
  );
  await page.context().close();

  // Exercise the real camera capture and worker using a video track from a synthetic match.
  const camera = check(await openApp(browser, '/training'));
  await camera.route('**/test-camera.webm', (r) =>
    r.fulfill({ path: join(VIDEO_DIR, sample.video), contentType: 'video/webm' }),
  );
  await camera.locator('app-training-setup').waitFor();
  await camera.evaluate(async (calibration) => {
    const v = document.createElement('video');
    v.src = '/test-camera.webm';
    v.muted = true;
    v.loop = true;
    await v.play();
    window.testFeed = v;
    navigator.mediaDevices.getUserMedia = async () => v.captureStream();
    localStorage.setItem('foosball.calibration', JSON.stringify(calibration));
  }, sample.calibration);
  await button(camera, 'Gast').click();
  await button(camera, 'Kamera öffnen').click();
  await button(camera, 'Serie aufnehmen').click();
  await camera.locator('.source-console').waitFor({ state: 'hidden' });
  await camera.waitForFunction(() => window.testFeed.currentTime > 7.5);
  await button(camera, 'Stopp & auswerten').click();
  await camera.locator('app-training-review').waitFor({ timeout: 60000 });
  const session = await inApp(camera, 'return c.practice.session()');
  assert.equal(session.source, 'camera');
  assert.equal(session.scanned, true);
  assert.ok(session.attempts.length > 0);
  assert.ok(await inApp(camera, 'return c.practice.file()?.size > 0'));
  await camera.waitForFunction(
    () => document.querySelector('app-training-replay video')?.readyState >= 2,
  );
  await camera.getByLabel('Position im Trainingsvideo').evaluate((el) => {
    el.value = 2;
    el.dispatchEvent(new Event('input'));
  });
  await camera.waitForFunction(() => {
    const v = document.querySelector('app-training-replay video');
    return v.readyState >= 2 && !v.seeking && Math.abs(v.currentTime - 2) < 0.1;
  });
  await button(camera, 'Serie speichern').click();
  await camera.getByRole('link', { name: 'Auswertung öffnen' }).waitFor();
  assert.equal(await inApp(camera, 'return c.store.games().length'), 0);
  console.log(
    'OK · Kamera mit synthetischem Stream, Aufnahme, Nachanalyse und Replay',
    session.attempts,
  );
  await camera.context().close();
  const match = check(await openApp(browser));
  await loadVideo(match, readScenario('schuesse-3er'));
  await match.waitForFunction(
    () => ng.getComponent(document.querySelector('app-live-page')).index.status() === 'done',
  );
  await button(match, 'Video als Spiel speichern').click();
  await match.getByRole('link', { name: 'Gespeichertes Spiel öffnen' }).click();
  await match.getByText('Gegner lesen · Schüsse vorhersagen').click();
  const quiz = match.locator('app-shot-quiz');
  await button(quiz, 'Vorlauf ansehen').click();
  await button(quiz, 'nah').click();
  await quiz.getByText(/Erkannte Schussrichtung/).waitFor();
  await match
    .getByRole('link', { name: /Szene bei .* trainieren/ })
    .first()
    .click();
  await match.getByText(/Vorlage aus dem Spiel/).waitFor();
  assert.equal(await button(match, 'Zielschießen').getAttribute('aria-pressed'), 'true');
  await match.context().close();
  console.log('OK · Schussvorhersage mit lokalem Spielvideo');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
