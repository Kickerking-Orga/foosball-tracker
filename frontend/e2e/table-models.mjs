// Lets vision models read the table from pictures of the example videos and scores the answers.
// Usage and results: e2e/README.md, "Tischerkennung mit KI-Modellen".
import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

const frontend = fileURLToPath(new URL('..', import.meta.url));
const examples = join(frontend, 'examples');
const [WIDTH, HEIGHT] = [480, 270];
/** Requests sent at the same time. */
const AT_ONCE = 5;

/** Good first pictures, then moments at which the detection without a model fails. */
const PICTURES = [
  ['leonhart-original', 18, 'leonhart'],
  ['gar', 75, 'garlando'],
  ['tor', 129, 'tornado'],
  ['leo', 33, 'leonhart'],
  ['bon', 45, 'bonzini'],
  ['hes', 81, 'ullrich'],
  ['low', 43, 'tornado'],
  ['hes', 20, 'ullrich'],
  ['leo', 37.3, 'leonhart'],
  ['gar', 54.6, 'garlando'],
  ['tor', 262.2, 'tornado'],
  ['leo', 227.6, 'leonhart'],
  ['low', 383.3, 'tornado'],
  ['hes', 123.8, 'ullrich'],
  ['leo', 141.1, 'leonhart'],
].map(([id, time, brand]) => ({id, time, brand, name: `${id}-${time}`}));

const {values, positionals} = parseArgs({
  allowPositionals: true,
  options: {export: {type: 'string'}, answers: {type: 'string'}, save: {type: 'string'}},
});

const require = createRequire(import.meta.url);
const {build} = createRequire(require.resolve('@angular/build'))('esbuild');
const bundle = await build({
  stdin: {
    contents: `
      export {askMistral, MISTRAL_URL} from './live/mistral';
      export {READING_SIZE, readTableAnswer, TABLE_PROMPT, styleOf} from './vision/ai-table';
      export {autoCalibrate, calibrateReading} from './vision/auto-calibration';
      export {tableForStyle} from './vision/active-table';
    `,
    resolveDir: join(frontend, 'src/app'),
  },
  bundle: true,
  write: false,
  format: 'esm',
});
const app = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64')
);

const grab = ({id, time}, filter, ...output) =>
  execFileSync(
    'ffmpeg',
    ['-nostdin', '-v', 'error', '-ss', String(time), '-i', join(examples, 'videos', id + '.mp4')]
      .concat('-frames:v', '1', '-vf', filter, ...output, '-'),
    {maxBuffer: 1 << 26},
  );
const size = app.READING_SIZE;
const picture = (item) =>
  grab(item, `scale=${size}:-2,pad=${size}:${size}:0:0:black`, '-q:v', '2', '-f', 'mjpeg');

if (values.export) {
  mkdirSync(values.export, {recursive: true});
  for (const item of PICTURES) writeFileSync(join(values.export, item.name + '.jpg'), picture(item));
  writeFileSync(join(values.export, 'prompt.txt'), app.TABLE_PROMPT);
  console.log(`${PICTURES.length} Bilder und der Prompt liegen in ${values.export}`);
  process.exit();
}

/** Mean distance (px in a 1280 px wide picture). Either goal may be the home goal. */
function error(points, reference) {
  const mean = (list) =>
    list.reduce(
      (sum, p, i) => sum + Math.hypot((p.x - reference[i].x) * 1280, (p.y - reference[i].y) * 720),
      0,
    ) / 4;
  return Math.min(mean(points), mean([points[2], points[3], points[0], points[1]]));
}
const pixels = (value) => (value === null ? '–' : value.toFixed(0)).padStart(5);

const cases = PICTURES.map((item) => {
  const frame = {
    data: new Uint8ClampedArray(
      grab(item, `scale=${WIDTH}:${HEIGHT}`, '-pix_fmt', 'rgba', '-f', 'rawvideo'),
    ),
    width: WIDTH,
    height: HEIGHT,
  };
  const {rodEnds} = JSON.parse(readFileSync(join(examples, 'calibrations', item.id + '.json')));
  const local = app.autoCalibrate(frame, app.tableForStyle(app.styleOf(item.brand)));
  return {...item, frame, rodEnds, local: local && error(local.rodEnds, rodEnds)};
});

const keyFile = join(homedir(), '.config/kicker-tracker/mistral.key');
const key =
  process.env.MISTRAL_API_KEY ?? (existsSync(keyFile) ? readFileSync(keyFile, 'utf8').trim() : '');
const file = values.answers && JSON.parse(readFileSync(values.answers, 'utf8'));
if (!file && (!key || !positionals.length)) {
  console.error('Aufruf: MISTRAL_API_KEY=… node e2e/table-models.mjs <Modell> … (siehe e2e/README.md)');
  process.exit(1);
}

for (const model of file ? [values.answers] : positionals) {
  let brands = 0;
  let good = 0;
  let seconds = 0;
  let tokens = [0, 0];
  const texts = {};
  console.log(`\n${model}\n${'Bild'.padEnd(22)}Marke        roh  ohne KI  mit KI  (px bei 1280 px Breite)`);
  const ask = async (item) => {
    if (file) return {text: JSON.stringify(file[item.name] ?? null), seconds: 0};
    const start = performance.now();
    const data = 'data:image/jpeg;base64,' + picture(item).toString('base64');
    const answer = await app
      .askMistral(data, WIDTH / HEIGHT, model, key)
      .catch((problem) => ({problem: problem.message}));
    return {...answer, seconds: (performance.now() - start) / 1000};
  };
  const answers = [];
  for (let i = 0; i < cases.length; i += AT_ONCE)
    answers.push(...(await Promise.all(cases.slice(i, i + AT_ONCE).map(ask))));
  for (const [i, item] of cases.entries()) {
    const answer = answers[i];
    if (answer.problem) {
      console.log(item.name.padEnd(22) + answer.problem);
      continue;
    }
    seconds += answer.seconds;
    tokens = [
      tokens[0] + (answer.usage?.prompt_tokens ?? 0),
      tokens[1] + (answer.usage?.completion_tokens ?? 0),
    ];
    texts[item.name] = answer.text;
    const reading = app.readTableAnswer(answer.text, WIDTH / HEIGHT);
    if (!reading) {
      console.log(item.name.padEnd(22) + 'unlesbare Antwort');
      continue;
    }
    const right = reading.brand === item.brand;
    const profile = app.tableForStyle(app.styleOf(reading.brand) ?? 'classic');
    const found = app.calibrateReading(item.frame, profile, reading);
    const fitted = found && error(found.rodEnds, item.rodEnds);
    const raw = reading.rodEnds;
    if (right) brands++;
    // The figures are still found on their shafts with an error of this size.
    if (fitted !== null && fitted < 10) good++;
    console.log(
      item.name.padEnd(22) +
        (right ? 'ja' : 'nein: ' + reading.brand).padEnd(10) +
        [raw && error([raw[0], raw[3], raw[2], raw[1]], item.rodEnds), item.local, fitted]
          .map(pixels)
          .join('    '),
    );
  }
  console.log(
    `Marke ${brands}/${cases.length}, kalibriert ${good}/${cases.length}` +
      (file ? '' : `, Ø ${(seconds / cases.length).toFixed(1)} s, Token ${tokens.join(' + ')}`),
  );
  if (values.save) writeFileSync(`${values.save}-${model}.json`, JSON.stringify(texts, null, 1));
}
