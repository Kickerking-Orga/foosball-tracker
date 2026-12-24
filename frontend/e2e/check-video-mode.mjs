// Checks the video mode with the recorded test videos: `pnpm e2e` (dev server must be running).
// Every check loads a video like a user would and compares the result with the expectation
// stored next to the video. Exit code 1 if anything fails.
import {join} from 'node:path';
import {
  BASE_URL,
  hints,
  inApp,
  launch,
  loadVideo,
  openApp,
  readScenario,
  seek,
  VIDEO_DIR,
} from './lib.mjs';

const results = [];
const check = (name, ok, detail) => {
  results.push(ok);
  console.log(`${ok ? 'BESTANDEN' : 'FEHLER   '}  ${name}${detail ? ` – ${detail}` : ''}`);
};
const includesAll = (list, wanted) => wanted.every((w) => list.includes(w));

/**
 * Opens the game tab and starts observing from the start of the video, which the caller then
 * plays. Rewinding after starting would count as the video starting over and pause observing.
 */
async function observe(page) {
  await seek(page, 0);
  await page.locator('.tabs button', {hasText: 'Spiel'}).click();
  const panel = page.locator('app-game-panel');
  await panel.getByRole('button', {name: 'Beobachten'}).click();
  return panel;
}

/** Observes the whole video once and shows one aspect of the scouted team. */
async function scout(page, scenario, aspect) {
  // The prerecorded-video check exercises observation with a complete index.
  // check-training.mjs exercises live capture independently of that index.
  await page.waitForFunction(
    () => ng.getComponent(document.querySelector('app-live-page')).index.status() === 'done',
    null,
    {timeout: 120000},
  );
  const panel = await observe(page);
  // Run a single pass and wait for media time, even if the browser is busy.
  await page.evaluate(() => (document.querySelector('video').loop = false));
  await seek(page, 0, {play: true});
  await page.waitForFunction(
    () => {
      const video = document.querySelector('video');
      return video.ended || video.currentTime >= Math.min(video.duration - 0.08, 30);
    },
    null,
    {timeout: 60000},
  );
  const team = scenario.expect.team === 'away' ? 'Gast' : 'Heim';
  await panel.locator('.sub-nav button', {hasText: team}).click();
  await panel.locator('.segmented:not(.sub-nav) button', {hasText: aspect}).click();
  await page.waitForTimeout(300);
  return panel;
}

// A test video takes the place of the player, everything around it is real.
async function embedded(browser, scenario, link, player) {
  const page = await openApp(browser);
  await page.context().route(new URL(player).origin + '/**', (route) =>
    route.request().url() === player
      ? route.fulfill({
          contentType: 'text/html',
          body: `<body style="margin:0;background:#000"><video src="/video" style="width:100%;height:100vh" autoplay muted loop></video>`,
        })
      : route.fulfill({contentType: 'video/webm', path: join(VIDEO_DIR, scenario.video)}),
  );
  const state = () =>
    inApp(
      page,
      `return {
        size: c.videoSize(), cropped: c.cropped(), corners: c.calibration()?.corners,
        time: c.loop.latest?.time, table: c.choice.style(), error: c.error(),
      };`,
    );
  const running = () =>
    page.waitForFunction(
      () => ng.getComponent(document.querySelector('app-live-page')).loop.latest?.ball,
      null,
      {timeout: 40000},
    );
  await page.locator('.segmented button', {hasText: 'Stream'}).click();
  await page.getByLabel('YouTube-, Twitch-').fill(link);
  await page.getByRole('button', {name: 'Verbinden'}).click();
  await running();
  const {size, corners} = await state();
  // The player adds black bars to the 4:3 video.
  const worst = Math.max(
    ...scenario.calibration.corners.map((t) =>
      Math.min(...corners.map((p) => Math.hypot(p.x - (t.x * 0.75 + 0.125), p.y - t.y))),
    ),
  );
  check(
    'Player wird ausgewertet',
    Math.abs(size.width / size.height - 16 / 9) < 0.02 && worst <= scenario.expect.maxCornerError,
    `${size.width} × ${size.height}, größte Abweichung ${(worst * 100).toFixed(1)} %`,
  );
  const frame = page.frames().find((frame) => frame.url() === player);
  await frame.evaluate(() => (window.first = true));
  await inApp(page, "c.changeTable('bonzini');");
  await page.waitForTimeout(500);
  await running();
  const switched = await state();
  check(
    'Player läuft beim Tischwechsel weiter',
    switched.table === 'bonzini' && !switched.error && (await frame.evaluate(() => first)),
    switched.table,
  );
  await page.setViewportSize({width: 1280, height: 500});
  await page.waitForTimeout(700);
  const small = await state();
  check('Player rückt im kleinen Fenster ganz ins Bild', !small.cropped && !!small.size);
  await page.locator('.stage').evaluate((stage) => {
    scrollTo(0, scrollY + stage.getBoundingClientRect().top + stage.clientHeight / 3);
  });
  await page.waitForTimeout(700);
  const part = await state();
  // The button lies below the player.
  await page.getByRole('button', {name: 'Tisch erkennen', exact: true}).click();
  await page.waitForTimeout(1500);
  const whole = await state();
  check(
    'Analyse pausiert, solange der Player nicht ganz zu sehen ist',
    part.cropped && !part.size && !whole.cropped && !!whole.size,
  );
  const found = !whole.error && !!whole.corners;
  check('Knopf holt den Player zurück und erkennt den Tisch', found, whole.error ?? '');
  await page.context().close();
}

const checks = {
  async 'ball-2er'(browser, scenario) {
    const page = await openApp(browser);
    await loadVideo(page, scenario);
    await seek(page, scenario.expect.pausedAt);
    const paused = await hints(page);
    check(
      'Linien im angehaltenen Video',
      includesAll(paused, scenario.expect.hints),
      paused.join(', '),
    );
    await page.locator('.tabs button', {hasText: 'Analyse'}).click();
    await page.locator('label.switch', {hasText: 'Bandenschüsse'}).click();
    await page.waitForTimeout(800);
    const withoutBank = await hints(page);
    check(
      'Schalter wirkt im angehaltenen Video',
      !withoutBank.includes('Bande') && withoutBank.length > 0,
      withoutBank.join(', '),
    );
    await seek(page, 0.5);
    const scrubbed = await hints(page);
    check('Linien nach dem Spulen', scrubbed.length > 0, scrubbed.join(', '));

    const shown = () => inApp(page, 'return c.frames.time();');
    const step = async (name) => {
      await page.getByRole('button', {name, exact: true}).click();
      await page.waitForTimeout(400);
      return shown();
    };
    const before = await shown();
    const after = await step('Ein Bild vor');
    check(
      'Ein Bild vor',
      after > before && after - before < 0.05,
      `${before.toFixed(3)} → ${after.toFixed(3)} s`,
    );
    const back = await step('Ein Bild zurück');
    check('Ein Bild zurück', Math.abs(back - before) < 0.001, `${back.toFixed(3)} s`);
    await page.locator('label.frame-lines').click();
    await page.waitForTimeout(300);
    const hidden = await hints(page);
    check('Linien-Schalter blendet Linien aus', hidden.length === 0, hidden.join(', '));
    await page.context().close();
  },

  async 'torwart-muster'(browser, scenario) {
    const page = await openApp(browser);
    await loadVideo(page, scenario);
    const panel = await scout(page, scenario, 'Torwart');
    const top = (await panel.locator('.pattern-list li span').first().innerText()).trim();
    check('Torwart-Muster erkannt', top === scenario.expect.topSequence, top);
    await page.context().close();
  },

  async 'paesse-5-3'(browser, scenario) {
    const page = await openApp(browser);
    await loadVideo(page, scenario);
    const panel = await scout(page, scenario, 'Pässe');
    const rows = await panel.locator('.stat-table tbody tr').allInnerTexts();
    const found = Object.fromEntries(
      rows.map((row) => {
        const cells = row.split('\t').map((c) => c.trim());
        return [cells[0], cells[2]];
      }),
    );
    // The third ball crosses the goal line. Only the prescribed drill knows
    // that the shooter meant to pass. In a match it scores once.
    const goals = await inApp(page, 'return c.game.score()[arg]', scenario.expect.team);
    check(
      'Spiel · zwei Annahmen und ein Tor von der Fünf',
      found['gerade · Mitte'] === '1 / 1' &&
        found['Bande · nah'] === '1 / 1' &&
        rows.length === 2 &&
        goals === 1,
      rows.map((r) => r.replace(/\s+/g, ' ')).join(' | ') + ' · Tore ' + goals,
    );
    await page.context().close();

    const drill = await openApp(browser, '/training');
    await drill.getByRole('button', {name: 'Gast', exact: true}).click();
    await loadVideo(drill, scenario);
    await drill.waitForFunction(
      () => ng.getComponent(document.querySelector('app-live-page')).index.status() === 'done',
      null,
      {timeout: 120000},
    );
    await drill.getByRole('button', {name: 'Als Serie auswerten'}).click();
    await drill.locator('app-training-review').waitFor();
    const attempts = await inApp(drill, 'return c.practice.session().attempts');
    const options = {};
    for (const a of attempts) {
      const line = {straight: 'gerade', angled: 'schräg', bank: 'Bande'}[a.line];
      // The fixture uses the observer's perspective. Training faces the other way.
      const zone = {near: 'fern', middle: 'Mitte', far: 'nah'}[a.zone];
      const group = (options[line + ' · ' + zone] ??= {total: 0, success: 0});
      if (a.result !== 'unknown') group.total++;
      if (a.result === 'received') group.success++;
    }
    const ok =
      attempts.length === scenario.expect.passes &&
      Object.entries(scenario.expect.options).every(([option, arrived]) => {
        const group = options[option];
        return group && group.success + ' / ' + group.total === arrived;
      });
    check('Training · Pass-Optionen 5 → 3', ok, JSON.stringify(options));
    await drill.context().close();
  },

  async 'schuesse-3er'(browser, scenario) {
    const page = await openApp(browser);
    await loadVideo(page, scenario);
    const panel = await scout(page, scenario, 'Schüsse');
    const report = await inApp(page, 'return c.game.reports()[arg];', scenario.expect.team);
    const near = report.shotZones.find((z) => z.zone === 'near')?.count ?? 0;
    check(
      'Schüsse der 3er',
      report.shots === scenario.expect.shots &&
        report.goals === scenario.expect.goals &&
        near === scenario.expect.nearShots,
      `${report.shots} Schüsse, ${report.goals} Tore, ${near} nah`,
    );
    void panel;
    await page.context().close();
  },

  async schraeg(browser, scenario) {
    const page = await openApp(browser);
    const cornerError = (corners) => {
      const errors = (corners ?? []).map((corner) =>
        Math.min(
          ...scenario.calibration.corners.map((t) => Math.hypot(corner.x - t.x, corner.y - t.y)),
        ),
      );
      return errors.length === 4 ? Math.max(...errors) : Infinity;
    };
    await loadVideo(page, scenario, {calibrate: false});
    await page.waitForTimeout(2000);
    const opened = cornerError(await inApp(page, 'return c.calibration()?.corners ?? null;'));
    check(
      'Beim Öffnen automatisch kalibriert',
      opened <= scenario.expect.maxCornerError,
      `größte Abweichung ${(opened * 100).toFixed(1)} %`,
    );
    await seek(page, 1);
    await page.getByRole('button', {name: 'Kalibrieren'}).first().click();
    await page.getByRole('button', {name: 'Automatisch erkennen'}).click();
    await page.waitForTimeout(300);
    const worst = cornerError(
      await inApp(page, 'return c.calibrationSession()?.draft().corners ?? null;'),
    );
    check(
      'Automatische Ecken',
      worst <= scenario.expect.maxCornerError,
      `größte Abweichung ${(worst * 100).toFixed(1)} %`,
    );
    // Weiter mit der exakten Kalibrierung: Linien bei schräger Kamera.
    await page.getByRole('button', {name: 'Abbrechen'}).click();
    await inApp(page, 'c.calibration.set(arg);', scenario.calibration);
    await seek(page, 1.5);
    const lines = await hints(page);
    check(
      'Linien bei schräger Kamera',
      includesAll(lines, scenario.expect.hints),
      lines.join(', '),
    );
    await page.context().close();
  },

  youtube: (browser, scenario) =>
    embedded(
      browser,
      scenario,
      'https://youtu.be/abcdefghijk?t=5',
      'https://www.youtube-nocookie.com/embed/abcdefghijk?start=5&playsinline=1&rel=0',
    ),

  twitch: (browser, scenario) =>
    embedded(
      browser,
      scenario,
      'https://www.twitch.tv/some_club',
      'https://player.twitch.tv/?channel=some_club&parent=' + new URL(BASE_URL).hostname,
    ),

  // Uses the real network: new cameras are found in the picture, known ones recognised after a cut.
  async kamerawechsel(browser, scenario) {
    const page = await openApp(browser);
    let downloads = 0;
    page.on('request', (request) => (downloads += /\/(ort|models)\//.test(request.url())));
    await loadVideo(page, scenario);
    await page.getByRole('button', {name: 'Mit KI erkennen'}).click();
    const dialog = page.getByRole('dialog', {name: 'Tisch-KI herunterladen?'});
    await dialog.waitFor();
    check('Tisch-KI lädt nicht ungefragt', downloads === 0, `${downloads} Anfragen`);
    await dialog.getByRole('button', {name: 'Herunterladen'}).click();
    await dialog.waitFor({state: 'hidden'});
    await page.waitForFunction(
      () => !ng.getComponent(document.querySelector('app-live-page')).autoCalibrating(),
    );
    // The runtime, the table network and three small ones.
    check('Tisch-KI nach Zustimmung geladen', downloads === 5, `${downloads} Anfragen`);
    const {cameras, maxCornerError} = scenario.expect;
    await page.evaluate(() => (document.querySelector('video').loop = false));
    await seek(page, 0, {play: true});
    const seen = [];
    for (const camera of cameras) {
      // Late in the shot. A new camera is confirmed by a second picture half a second later.
      await page.waitForFunction(
        (time) => document.querySelector('video').currentTime >= time,
        camera.end - 0.5,
        {timeout: 60000},
      );
      const {outside, id, corners} = await inApp(
        page,
        `const {outsideView, view} = c.loop.latest;
        const {corners} = view?.calibration ?? c.calibration();
        return {outside: !!outsideView, id: view?.id ?? 0, corners};`,
      );
      // Which goal is the home goal is a guess from above, both teams have the same formation.
      const worst = Math.max(
        ...camera.corners.map((t) =>
          Math.min(...corners.map((p) => Math.hypot(p.x - t.x, p.y - t.y))),
        ),
      );
      seen.push(id);
      if (camera.name === 'nah') {
        const hint = await page.locator('.hud-pill').innerText();
        check('Nahaufnahme pausiert die Auswertung', outside && hint.includes('nicht ganz'), hint);
      } else
        check(
          `Kamera „${camera.name}“ ab ${camera.start.toFixed(1)} s`,
          !outside && worst <= maxCornerError,
          outside ? 'kein Tisch' : `größte Abweichung ${(worst * 100).toFixed(1)} %`,
        );
    }
    const [first, second, third, fourth] = seen;
    check(
      'Kameras wiedererkannt',
      first === third && second === fourth && first !== second,
      seen.slice(0, 4).join(', '),
    );
    await page.waitForFunction(
      () => ng.getComponent(document.querySelector('app-live-page')).index.status() === 'done',
      null,
      {timeout: 120000},
    );
    const scanned = await inApp(
      page,
      'return arg.map((t) => c.index.pose(t)?.outsideView ?? false);',
      cameras.map((camera) => camera.end - 0.5),
    );
    check(
      'Hintergrundanalyse folgt den Kameras',
      scanned.every((outside, i) => outside === (cameras[i].name === 'nah')),
      scanned.map((outside) => (outside ? 'aus' : 'an')).join(', '),
    );
    await page.context().close();
  },

  async 'pull-shot'(browser, scenario) {
    const page = await openApp(browser);
    await loadVideo(page, scenario);
    const panel = await observe(page);
    await seek(page, 0, {play: true});
    await page.waitForTimeout(4500);
    await panel.locator('.sub-nav button', {hasText: 'Alle Schüsse'}).click();
    const styles = (await panel.locator('.stat-table tbody tr').allInnerTexts()).map((row) =>
      row.replace(/\s+/g, ' '),
    );
    const score = await inApp(page, 'return c.game.score();');
    check(
      'Schussart und Tor',
      styles.some((row) => row.includes(scenario.expect.style)) &&
        (!scenario.expect.goal || score.home === 1),
      `${styles.join(' | ') || 'kein Schuss erkannt'} · ${score.home}:${score.away}`,
    );
    check('Replay nach dem Schuss', await page.getByRole('button', {name: 'Replay'}).isEnabled());
    await page.context().close();
  },

  // Plays the whole video (≈ 2 min). Shots blocked a few centimetres after the kick or hidden
  // under the rods until the goal are not recognisable, hence the shares instead of exact counts.
  async 'schuesse-lang'(browser, scenario) {
    const page = await openApp(browser);
    await loadVideo(page, scenario);
    const panel = await observe(page);
    const duration = await page.evaluate(() => document.querySelector('video').duration);
    await seek(page, 0, {play: true});
    await page.waitForTimeout(duration * 1000);
    const perRod = await inApp(
      page,
      `const roles = { goalie: 'Torwart', defense: 'Abwehr', midfield: 'Mittelfeld', attack: 'Sturm' };
      const per = {};
      for (const shot of c.game.shots.shots()) {
        const rod = shot.event.rod;
        const key = roles[rod.role] + ' ' + (rod.team === 'home' ? 'Heim' : 'Gast');
        per[key] ??= { shots: 0, goals: 0, kmh: 0 };
        per[key].shots++;
        per[key].kmh += shot.event.speedKmh;
        if (shot.scored) per[key].goals++;
      }
      return per;`,
    );
    const sum = (list, key) => list.reduce((total, item) => total + item[key], 0);
    const truth = Object.values(scenario.expect.perRod);
    const found = Object.values(perRod);
    const shots = sum(found, 'shots');
    const goals = sum(found, 'goals');
    check(
      'Schüsse erkannt (≥ 65 %)',
      shots >= 0.65 * sum(truth, 'shots'),
      `${shots} von ${sum(truth, 'shots')}`,
    );
    check(
      'Tore erkannt (≥ 75 %)',
      goals >= 0.75 * sum(truth, 'goals'),
      `${goals} von ${sum(truth, 'goals')}`,
    );
    const extra = Object.entries(perRod)
      .filter(([rod, got]) => got.shots > (scenario.expect.perRod[rod]?.shots ?? 0) + 1)
      .map(([rod, got]) => `${rod} ${got.shots}`);
    check('Keine Stange mit Abprallern als Schüsse', extra.length === 0, extra.join(', '));
    const avgTruth = sum(scenario.shots, 'kmh') / scenario.shots.length;
    const avgFound = sum(found, 'kmh') / shots;
    check(
      'Ø Tempo (± 15 %)',
      Math.abs(avgFound - avgTruth) <= 0.15 * avgTruth,
      `${avgFound.toFixed(1)} statt ${avgTruth.toFixed(1)} km/h`,
    );
    await panel.locator('.sub-nav button', {hasText: 'Alle Schüsse'}).click();
    const tiles = await page.locator('app-shot-statistics .stat-value').allInnerTexts();
    check('Statistik zeigt die Schüsse', tiles[0]?.trim() === String(shots), tiles.join(' · '));
    await page.context().close();
  },
};

const only = process.argv.slice(2);
const browser = await launch();
for (const [name, run] of Object.entries(checks)) {
  if (only.length > 0 && !only.includes(name)) {
    continue;
  }
  const scenario = readScenario(['youtube', 'twitch'].includes(name) ? 'schraeg' : name);
  console.log(`\n${name}: ${scenario.title}`);
  await run(browser, scenario);
}
await browser.close();
const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed} von ${results.length} bestanden`);
process.exit(failed > 0 ? 1 : 0);
