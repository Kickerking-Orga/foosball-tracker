// Records the test videos from the simulator: `pnpm e2e:videos` (dev server must be running).
// Each video gets a JSON file with the scene, the exact calibration of the virtual camera and
// what the analysis should find. The positions follow the current src/table-config.ts.
import {mkdirSync} from 'node:fs';
import {
  inApp,
  launch,
  openApp,
  rodX,
  saveRecording,
  startRecording,
  startSimulator,
  VIDEO_DIR,
} from './lib.mjs';

const FROM_BEHIND = {azimuth: 0, elevation: 75, zoom: 1.2};
const FROM_ABOVE = {azimuth: 0, elevation: 90, zoom: 1};
const AT_AN_ANGLE = {azimuth: 15, elevation: 60, zoom: 1.1};
const CLOSE_UP = {azimuth: 0, elevation: 60, zoom: 2.5};

const placeBall = (page, x, y, vx = 0, vy = 0) =>
  inApp(page, 's.ball = { x: arg.x, y: arg.y, vx: arg.vx, vy: arg.vy };', {x, y, vx, vy});

/**
 * Puts the ball in like a hand would: gone for a moment, then lying at the spot. Moving it there
 * directly would look like a fast move – a shot – to the analysis.
 */
async function dropBall(page, x, y) {
  await inApp(page, 's.ball = null; s.ballAt = 0;');
  await page.waitForTimeout(400);
  await placeBall(page, x, y);
}

/** Moves the ball sideways in 5 mm steps, slowly enough not to count as a shot. */
const slideBall = (page, x, from, to) =>
  page.evaluate(
    async ([x, from, to]) => {
      const s = ng.getComponent(document.querySelector('app-live-page')).source().simulator;
      const steps = Math.ceil(Math.abs(to - from) / 5);
      for (let k = 1; k <= steps; k++) {
        s.ball = {x, y: from + ((to - from) * k) / steps, vx: 0, vy: 0};
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    },
    [x, from, to],
  );

/** Small seeded random generator, so the long video comes out the same every time. */
function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const scenarios = {
  async 'ball-2er'(page) {
    const view = FROM_BEHIND;
    const calibration = await startSimulator(page, view);
    const x = (await rodX(page, 1)) + 25;
    await placeBall(page, x, 456);
    await page.waitForTimeout(500);
    await startRecording(page);
    await page.waitForTimeout(3000);
    await placeBall(page, x, 456, 600, 2500);
    await page.waitForTimeout(1500);
    return {
      title: 'Ball liegt an der Heim-2er, rollt nach 3 s weg',
      view,
      calibration,
      expect: {pausedAt: 1.5, hints: ['Schuss gerade', 'Bande', 'Pass auf 3er']},
    };
  },

  async 'torwart-muster'(page) {
    const view = FROM_BEHIND;
    const calibration = await startSimulator(page, view);
    await placeBall(page, (await rodX(page, 5)) + 42, 400);
    await page.waitForTimeout(500);
    await startRecording(page);
    // Gast-Torwart: Mitte, fern, Mitte, nah – kurz halten, drei Runden.
    await page.evaluate(async () => {
      const s = ng.getComponent(document.querySelector('app-live-page')).source().simulator;
      const pattern = [
        [0, 0.8],
        [70, 0.5],
        [0, 0.8],
        [-70, 0.5],
      ];
      for (let round = 0; round < 3; round++) {
        for (const [target, hold] of pattern) {
          const start = s.offsets[7];
          for (let k = 1; k <= 8; k++) {
            s.offsets[7] = start + ((target - start) * k) / 8;
            await new Promise((resolve) => setTimeout(resolve, 16));
          }
          await new Promise((resolve) => setTimeout(resolve, hold * 1000));
        }
      }
    });
    return {
      title: 'Gast-Torwart läuft Mitte → fern → Mitte → nah, Ball an der Heim-3er',
      view,
      calibration,
      expect: {team: 'away', topSequence: 'Mitte → fern → Mitte'},
    };
  },

  async 'paesse-5-3'(page) {
    const view = FROM_BEHIND;
    const calibration = await startSimulator(page, view);
    const from = (await rodX(page, 4)) - 30;
    const at3 = (await rodX(page, 2)) - 25;
    await startRecording(page);
    const pass = async (y, vx, vy, arrives) => {
      await placeBall(page, from, y);
      await page.waitForTimeout(1000);
      await placeBall(page, from, y, vx, vy);
      await page.waitForTimeout(arrives ? 160 : 2600);
      if (arrives) {
        // Die 3er nimmt den Ball an.
        await placeBall(page, at3, 300);
        await page.waitForTimeout(1500);
      }
    };
    await pass(300, -4000, 0, true);
    await pass(150, -3000, -2600, true);
    await pass(300, -4000, 0, false);
    return {
      title: 'Gast-5er: gerader Pass angekommen, Bandenpass angekommen, gerader Pass verloren',
      view,
      calibration,
      expect: {
        team: 'away',
        passes: 3,
        options: {'gerade · Mitte': '1 / 2', 'Bande · nah': '1 / 1'},
      },
    };
  },

  async 'schuesse-3er'(page) {
    const view = FROM_BEHIND;
    const calibration = await startSimulator(page, view);
    const x = (await rodX(page, 2)) - 40;
    await startRecording(page);
    // Gerade Schüsse der Gast-3er auf das Heim-Tor: nah, fern, nah (aus Sicht der Heimseite).
    for (const y of [270, 410, 270]) {
      await dropBall(page, x, 340);
      await page.waitForTimeout(800);
      await slideBall(page, x, 340, y);
      await placeBall(page, x, y, -6000, 0);
      await page.waitForTimeout(1800);
    }
    return {
      title: 'Gast-3er schießt gerade: nah, fern, nah',
      view,
      calibration,
      expect: {team: 'away', shots: 3, goals: 3, nearShots: 2},
    };
  },

  async schraeg(page) {
    const view = AT_AN_ANGLE;
    const calibration = await startSimulator(page, view);
    await placeBall(page, (await rodX(page, 1)) + 25, 456);
    await page.waitForTimeout(500);
    await startRecording(page);
    await page.waitForTimeout(3000);
    return {
      title: 'Schräge Kamera, Ball liegt an der Heim-2er',
      view,
      calibration,
      expect: {maxCornerError: 0.04, hints: ['Pass auf 3er']},
    };
  },

  async kamerawechsel(page) {
    const calibration = await startSimulator(page, AT_AN_ANGLE);
    await placeBall(page, (await rodX(page, 1)) + 25, 456);
    await page.waitForTimeout(500);
    await startRecording(page);
    const cameras = [];
    const from = Date.now();
    for (const [name, view, seconds] of [
      ['schräg', AT_AN_ANGLE, 3],
      ['oben', FROM_ABOVE, 3],
      ['schräg', AT_AN_ANGLE, 2.5],
      ['oben', FROM_ABOVE, 2.5],
      ['nah', CLOSE_UP, 3],
    ]) {
      await inApp(page, 's.setView(arg, true);', view);
      const start = (Date.now() - from) / 1000;
      await page.waitForTimeout(seconds * 1000);
      const {corners} = await inApp(page, 'return s.calibration();');
      cameras.push({name, start, end: (Date.now() - from) / 1000, corners});
    }
    return {
      title: 'Zwei feste Kameras im Wechsel, zuletzt eine Nahaufnahme',
      view: AT_AN_ANGLE,
      calibration,
      expect: {maxCornerError: 0.02, cameras},
    };
  },

  async 'schuesse-lang'(page) {
    const view = FROM_ABOVE;
    const calibration = await startSimulator(page, view);
    const table = await inApp(
      page,
      `return {
        length: s.profile.length,
        width: s.profile.width,
        goalWidth: s.profile.goalWidth,
        rods: s.profile.rods.map((r) => ({ index: r.index, team: r.team, role: r.role, x: r.x, travel: r.travel })),
      };`,
    );
    const rand = random(20261113);
    const ballRadius = 17.6;
    const mouth = {
      min: (table.width - table.goalWidth) / 2,
      max: (table.width + table.goalWidth) / 2,
    };
    const labels = {
      goalie: 'Torwart',
      defense: 'Abwehr',
      midfield: 'Mittelfeld',
      attack: 'Sturm',
    };
    const teams = {home: 'Heim', away: 'Gast'};
    // Vier Runden über alle Stangen beider Teams, vorne öfter als hinten.
    const order = [5, 2, 3, 4, 5, 2, 1, 6, 0, 7];
    const shots = [];
    await startRecording(page, {fps: 60, bitrate: 3_000_000});
    const started = Date.now();
    for (let round = 0; round < 4; round++) {
      for (const index of order) {
        const rod = table.rods[index];
        const forward = rod.team === 'home' ? 1 : -1;
        const goalX = rod.team === 'home' ? table.length : 0;
        // Verteidiger und eigene Stangen stehen jedes Mal woanders.
        await inApp(
          page,
          `arg.offsets.forEach((o, i) => { if (i !== arg.shooter) s.offsets[i] = o; });`,
          {
            shooter: index,
            offsets: table.rods.map((r) => (rand() * 2 - 1) * r.travel * 0.9),
          },
        );
        // 2,5–6 cm vor der Stange: bis 4,5 cm liegt der Ball unter dem Fuß (Pin).
        const ahead = 25 + rand() * 35;
        const x = rod.x + forward * ahead;
        let y = 140 + rand() * (table.width - 280);
        await dropBall(page, x, y);
        await page.waitForTimeout(900);
        // Vorne wird der Ball oft vorher seitlich mitgenommen: zum Spieler (Pull) oder weg (Push).
        let setup = 'stand';
        if ((rod.role === 'attack' || rod.role === 'midfield') && rand() < 0.5) {
          const towardsPlayer = rod.team === 'home' ? -1 : 1;
          const side = rand() < 0.6 ? towardsPlayer : -towardsPlayer;
          const to = Math.min(table.width - 60, Math.max(60, y + side * (60 + rand() * 60)));
          await slideBall(page, x, y, to);
          setup = side === towardsPlayer ? 'pull' : 'push';
          y = to;
        }
        // Ziel im Tor, ab und zu daneben; von Torwart und 2er manchmal über die Bande.
        const wide = rand() < 0.15;
        const target = wide
                       ? rand() < 0.5
                         ? mouth.min - 40
                         : mouth.max + 40
                       : mouth.min + 20 + rand() * (table.goalWidth - 40);
        const bank = (rod.role === 'goalie' || rod.role === 'defense') && rand() < 0.4;
        const wall = y < table.width / 2 ? ballRadius : table.width - ballRadius;
        const aimY = bank ? 2 * wall - target : target;
        const speed = 5000 + rand() * 6000;
        const angle = Math.atan2(aimY - y, Math.abs(goalX - x));
        const goalsBefore = await inApp(page, 'return s.goals();');
        await placeBall(page, x, y, forward * speed * Math.cos(angle), speed * Math.sin(angle));
        await page.waitForTimeout(1700);
        const goalsAfter = await inApp(page, 'return s.goals();');
        shots.push({
                     second: Math.round((Date.now() - started) / 100) / 10,
                     rod: `${labels[rod.role]} ${teams[rod.team]}`,
                     kmh: Math.round(speed * 0.036) / 10,
                     setup,
                     pinned: ahead <= 45,
                     bank,
                     goal: goalsAfter[rod.team] > goalsBefore[rod.team],
                   });
      }
    }
    const perRod = {};
    for (const shot of shots) {
      perRod[shot.rod] ??= {shots: 0, goals: 0};
      perRod[shot.rod].shots++;
      if (shot.goal) {
        perRod[shot.rod].goals++;
      }
    }
    return {
      title: `${shots.length} Schüsse von allen Stangen beider Teams, ${shots.filter((s) => s.goal).length} Tore`,
      view,
      calibration,
      expect: {perRod},
      shots,
    };
  },

  async 'pull-shot'(page) {
    const view = FROM_ABOVE;
    const calibration = await startSimulator(page, view);
    const x = (await rodX(page, 5)) + 30;
    await placeBall(page, x, 400);
    await page.waitForTimeout(500);
    await startRecording(page);
    await page.waitForTimeout(1000);
    await slideBall(page, x, 400, 290);
    await placeBall(page, x, 290, 7000, 0);
    await page.waitForTimeout(2500);
    return {
      title: 'Heim-3er: Ball unter dem Fuß 11 cm gezogen, dann gerade aufs Tor',
      view,
      calibration,
      expect: {style: 'Pin-Pull · gerade', goal: true},
    };
  },
};

mkdirSync(VIDEO_DIR, {recursive: true});
const only = process.argv.slice(2);
const browser = await launch();
for (const [name, record] of Object.entries(scenarios)) {
  if (only.length > 0 && !only.includes(name)) {
    continue;
  }
  const page = await openApp(browser);
  const meta = await record(page);
  const bytes = await saveRecording(page, name, meta);
  console.log(`${name}.webm  ${Math.round(bytes / 1024)} KB  – ${meta.title}`);
  await page.context().close();
}
await browser.close();
