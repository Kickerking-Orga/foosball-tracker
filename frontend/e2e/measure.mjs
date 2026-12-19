// Measures the shot detection on a real video against shots noted by hand (Live › Messen ›
// Messreihe): `pnpm e2e:measure path/to/video.mp4 [path/to/video.truth.json] [--rate 0.5]`.
// The dev server must be running. Plays the video once in the game analysis and prints how many
// shots, goals and rods were recognised and how many detections have no noted shot.
import {existsSync, readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {inApp, launch, openApp} from './lib.mjs';

/** A detection this close to a noted shot (in the video, s) is that shot. */
const MATCH_WINDOW = 0.7;

const args = process.argv.slice(2);
const rateAt = args.indexOf('--rate');
const rate = rateAt >= 0 ? Number(args.splice(rateAt, 2)[1]) : 1;
const [videoArg, truthArg] = args;
if (!videoArg) {
  console.log('Aufruf: pnpm e2e:measure video.mp4 [video.truth.json] [--rate 0.5]');
  process.exit(1);
}
const video = resolve(videoArg);
const truthPath = resolve(truthArg ?? video.replace(/\.[^.]+$/, '.truth.json'));
if (!existsSync(truthPath)) {
  console.log(`Keine Datei mit notierten Schüssen gefunden: ${truthPath}`);
  process.exit(1);
}
const truth = JSON.parse(readFileSync(truthPath, 'utf8'));

const browser = await launch();
const page = await openApp(browser);
await page.locator('input[type=file][accept="video/*"]').setInputFiles(video);
await page.waitForTimeout(2500);
if (truth.calibration) {
  await inApp(page, 'c.calibration.set(arg);', truth.calibration);
  await page.waitForTimeout(500);
}
else {
  console.log('Keine Kalibrierung in der Datei – die App kalibriert automatisch (ungenauer).');
}
// Back to the start before observing: rewinding afterwards would pause the observation.
await page.evaluate(() => {
  const v = document.querySelector('video');
  v.pause();
  v.loop = false;
  v.currentTime = 0;
});
await page.waitForTimeout(800);
await page.locator('.tabs button', {hasText: 'Spiel'}).click();
await page.waitForTimeout(300);
await page.locator('app-game-panel').getByRole('button', {name: 'Beobachten'}).click();
const duration = await page.evaluate((rate) => {
  const v = document.querySelector('video');
  v.playbackRate = rate;
  void v.play();
  return v.duration;
}, rate);
console.log(`Spiele ${duration.toFixed(1)} s Video mit Tempo ${rate} ab …`);
await page.waitForTimeout((duration / rate + 1.5) * 1000);

const detected = await inApp(
  page,
  `const slow = c.slowMotion();
  return c.game.shots.shots().map((s) => ({
    second: s.event.time * slow,
    team: s.event.rod.team,
    rod: s.event.rod.role,
    goal: s.scored,
    kmh: s.event.speedKmh,
  })).sort((a, b) => a.second - b.second);`,
);
await browser.close();

/** Each noted shot takes the nearest free detection of the same team within the window. */
function match(detections) {
  const free = new Set(detections.map((_, i) => i));
  const matches = truth.shots.map((shot) => {
    let best = -1;
    for (const i of free) {
      const d = detections[i];
      const gap = Math.abs(d.second - shot.second);
      if (
        d.team === shot.team &&
        gap <= MATCH_WINDOW &&
        (best < 0 || gap < Math.abs(detections[best].second - shot.second))
      ) {
        best = i;
      }
    }
    if (best >= 0) {
      free.delete(best);
    }
    return {shot, found: best >= 0 ? detections[best] : null};
  });
  return {matches, free};
}

// An automatic calibration may take the other goal as the home goal: then the teams swap names.
const other = {home: 'away', away: 'home'};
const straight = match(detected);
const turned = match(detected.map((d) => ({...d, team: other[d.team]})));
const swapped =
  turned.matches.filter((m) => m.found).length > straight.matches.filter((m) => m.found).length;
const {matches, free} = swapped ? turned : straight;
if (swapped) {
  console.log('Heim und Gast sind in der Kalibrierung vertauscht – so verglichen.');
}
const shown = swapped ? detected.map((d) => ({...d, team: other[d.team]})) : detected;

const found = matches.filter((m) => m.found);
const goals = truth.shots.filter((s) => s.goal);
const goalsFound = matches.filter((m) => m.shot.goal && m.found?.goal);
const rodsRight = found.filter((m) => m.found.rod === m.shot.rod);
const percent = (a, b) => (b > 0 ? `${Math.round((100 * a) / b)} %` : '–');

console.log('\nZeit    notiert                erkannt');
for (const {shot, found: d} of matches) {
  const left = `${shot.second.toFixed(2).padStart(6)}  ${shot.team} ${shot.rod}${shot.goal ? ' Tor' : ''}`;
  const right = d
                ? `${d.rod}${d.goal ? ' Tor' : ''} · ${d.kmh.toFixed(1)} km/h`
                : '– nicht erkannt';
  console.log(`${left.padEnd(30)} ${right}`);
}
const extra = [...free].map((i) => shown[i]);
console.log(
  `\nSchüsse erkannt:    ${found.length} von ${truth.shots.length} (${percent(found.length, truth.shots.length)})`,
);
console.log(
  `Tore erkannt:       ${goalsFound.length} von ${goals.length} (${percent(goalsFound.length, goals.length)})`,
);
console.log(
  `Stange richtig:     ${rodsRight.length} von ${found.length} (${percent(rodsRight.length, found.length)})`,
);
console.log(`Zusätzlich erkannt: ${extra.length} (Schüsse ohne notierten Schuss)`);
for (const d of extra) {
  console.log(`  ${d.second.toFixed(2)} s ${d.team} ${d.rod} ${d.kmh.toFixed(1)} km/h`);
}
