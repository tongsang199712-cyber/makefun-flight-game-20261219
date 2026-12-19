// Skyline Courier hand-in (Node 22, standard library only). The game is the game/
// folder beside this file: plain static files a desktop browser plays offline, with
// no build step and no network request. This program copies game/ and screenshots/
// to /output and writes /output/dossier.json with the vendored make.fun library,
// which is what the judge reads. It runs twice in the grader and must write the same
// bytes both times, so nothing here depends on clocks, randomness or directory order.
//
// Serve the game locally with `node serve.ts`, then open http://localhost:8080.
// Outside the grader, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Fail loudly and early if the entry is incomplete: a missing index.html here is a
// packaging mistake, and the dossier error for it is harder to read than this one.
const entryPage = join(here, 'game', 'index.html');
if (!existsSync(entryPage)) {
  console.error('main.ts: game/index.html is missing; nothing to hand in');
  process.exit(1);
}

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

// The gate's caps, mirrored so a local run fails exactly where the grader would.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function countFiles(dir: string): number {
  let total = 0;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    total += statSync(full).isDirectory() ? countFiles(full) : 1;
  }
  return total;
}

try {
  const dossier = buildDossier(out, caps);
  writeFileSync(join(out, 'dossier.json'), dossier);
  const shots = readdirSync(join(out, 'screenshots')).filter((name) => !name.startsWith('.'));
  console.log(
    `Skyline Courier: ${countFiles(join(out, 'game'))} game files, ${shots.length} screenshots `
    + `and a ${dossier.length}-byte dossier.json written to ${out}`,
  );
} catch (err) {
  if (err instanceof DossierError) {
    console.error('main.ts: no dossier.json written:', err.message);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
