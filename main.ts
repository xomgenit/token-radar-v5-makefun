// Launch Radar v5 — entry point (Node 22, standard library only).
//
// Reads the sealed snapshot, fits the model in lib/model.ts, and writes the
// ranked board, the dashboard's data file, a copy of dashboard/ and
// screenshots/, and the dossier the judge reads. The program is
// deterministic: the only randomness anywhere is a seeded bootstrap inside
// the model, so two runs write the same bytes.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The dossier text cap the gate grades against. */
const TEXT_MAX_BYTES = 65_536;

/** Read `--name value` or `--name=value` from the arguments. */
function option(name: string, fallback: string): string {
  const argv = process.argv;
  const at = argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < argv.length) return argv[at + 1]!;
  const joined = argv.find((a) => a.startsWith(`--${name}=`));
  return joined === undefined ? fallback : joined.slice(name.length + 3);
}

const inputArg = option('input', '/input');
const snapshotPath = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(snapshotPath)) {
  process.stderr.write(`launch radar: no snapshot at ${snapshotPath} — pass --input <snapshot.json|directory>\n`);
  process.exit(2);
}
const outDir = option('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`launch radar: the board would fail the gate: ${issue}\n`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(outDir, 'data.js'), dataScript(radar));

/** Copy a directory's plain files across, skipping dot-names, sorted for stable bytes. */
function copyTree(from: string, to: string): void {
  if (!existsSync(from)) return;
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (statSync(src).isFile()) copyFileSync(src, join(to, name));
  }
}

copyTree(join(here, 'dashboard'), join(outDir, 'dashboard'));
copyTree(join(here, 'screenshots'), join(outDir, 'screenshots'));

const dossier = buildDossier(outDir, { text_max_bytes: TEXT_MAX_BYTES });
writeFileSync(join(outDir, 'dossier.json'), dossier);

process.stderr.write(
  `launch radar: ${board.length} rows ranked, ${radar.counts.valuePeers} traded peers fitted, ` +
  `walk-forward miss x${radar.value.final.wf.toFixed(2)}, leave-one-out x${radar.value.final.loo.toFixed(2)}, ` +
  `odds Brier ${radar.odds.final.loo.toFixed(3)} on ${radar.counts.oddsPeers} dated peers, dossier ${dossier.length} bytes\n`,
);
