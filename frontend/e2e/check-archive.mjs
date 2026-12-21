// Dev build only. All application requests go to a disposable local Laravel instance.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { strict as assert } from 'node:assert';
import { BASE_URL, launch } from './lib.mjs';

const browser = await launch();
try {
  const page = await browser.newPage({ ignoreHTTPSErrors: true });
  const uploads = [];
  let offline = false;
  page.on('pageerror', (e) => console.error(e.message));
  await page.route('**/api/**', async (route) => {
    if (offline) return route.abort();
    const url = new URL(route.request().url());
    const res = await route.fetch({ url: 'http://127.0.0.1:33770' + url.pathname + url.search });
    if (res.status() >= 400) console.error(url.pathname, res.status());
    if (url.pathname.startsWith('/api/media/') && route.request().method() === 'PUT' && res.ok()) {
      uploads.push(url.pathname);
    }
    await route.fulfill({ response: res });
  });
  await page.goto(BASE_URL + '/account');
  await page.getByText('Noch kein Konto?', { exact: false }).click();
  await page.locator('#account-email').fill(randomUUID() + '@example.org');
  await page.locator('#account-name').fill('Test');
  await page.locator('#account-invite').fill('local-test');
  await page.locator('#account-password').fill('testing-only');
  await page.getByRole('button', { name: 'Registrieren', exact: true }).click();
  await page.getByText('Synchronisiert.', { exact: true }).waitFor();
  const bytes = await readFile(new URL('./videos/ball-2er.webm', import.meta.url));
  offline = true;
  const gameId = await page.evaluate(async (data) => {
    const { scouting: store, sync } = ng.getComponent(document.querySelector('app-account-page'));
    const file = new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], 'movie.webm', {
      type: 'video/webm',
    });
    const game = await store.saveGame(
      {
        title: 'Offline',
        playedAt: new Date().toISOString(),
        format: '1v1',
        homeAttackId: null,
        homeDefenseId: null,
        awayAttackId: null,
        awayDefenseId: null,
        scoreHome: 0,
        scoreAway: 0,
        data: { video: { name: file.name, key: file.name + '|' + file.size, slowMotion: 1 } },
      },
      [],
      file,
    );
    const canvas = new OffscreenCanvas(160, 90);
    const ctx = canvas.getContext('2d');
    const frames = [];
    for (let i = 0; i < 5; i++) {
      ctx.fillStyle = 'green';
      ctx.fillRect(0, 0, 160, 90);
      ctx.fillStyle = 'white';
      ctx.fillRect(i * 10, 10, 15, 15);
      frames.push(await canvas.convertToBlob({ type: 'image/jpeg' }));
    }
    await store.saveClips(game.id, [
      {
        kind: 'goal',
        time: 0.2,
        playerId: null,
        times: [0, 0.1, 0.2, 0.3, 0.4],
        frames,
        width: 160,
        height: 90,
      },
    ]);
    await store.saveTraining(
      { id: crypto.randomUUID(), date: new Date().toISOString(), hasVideo: true },
      file,
    );
    await sync.sync();
    return game.id;
  }, bytes.toString('base64'));
  await page.getByText('Server nicht erreichbar – Änderungen', { exact: false }).waitFor();
  offline = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.getByText('Synchronisiert.', { exact: true }).waitFor();
  assert.equal(uploads.length, 0);
  await page.getByRole('button', { name: 'Automatische Uploads aktivieren' }).click();
  await page.waitForFunction(() => {
    const a = ng.getComponent(document.querySelector('app-account-page')).archive;
    return !a.busy() && a.status();
  });
  const result = await page.evaluate(() =>
    ng.getComponent(document.querySelector('app-account-page')).archive.status(),
  );
  assert.equal(uploads.length, 3, result);
  const original = await page.evaluate(async (id) => {
    const token = localStorage.getItem('kicker.token');
    const r = await fetch('/api/games/' + id + '/video', {
      headers: { Authorization: 'Bearer ' + token },
    });
    return (await r.blob()).size;
  }, gameId);
  assert.equal(original, bytes.length);
  await page.reload();
  await page.getByText('Medienabgleich abgeschlossen.').waitFor();
  assert.equal(uploads.length, 3);
  console.log(
    'Offline sync, consent, video, training, playable clip, restore and deduplication passed.',
  );
} finally {
  await browser.close();
}
