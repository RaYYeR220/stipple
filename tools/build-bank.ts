/**
 * Builds Stipple's shipped content from the inputs in tools/data.
 *
 *   npm run build:bank              build and print a summary
 *   npm run build:bank -- --cues    also list every cue with its fit and nearest neighbours
 *   npm run build:bank -- --blocked also list the dictionary words removed by the blocklists
 *
 *   house-cues.json + xkcd-rgb.txt                         -> src/server/content/bank.json
 *   words.txt + vocab-extra.txt + house cue words,
 *     minus colour words and blocked words                  -> src/server/content/words.ts
 *   ldnoobw-en.txt + blocked-extra.txt + blocked-bigrams.txt -> src/server/content/blocked.ts
 *
 * The build fails (exit 1) on malformed cues or near-duplicate targets within a tier.
 * Cues whose colour sits too far from the field (greys, dull browns) are dropped and listed.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hexToOklab } from '../src/shared/colour';
import { fieldLab, fieldLch, nearestFieldPoint } from '../src/shared/field';
import type { Pt } from '../src/shared/field';
import { deltaE } from '../src/shared/score';
import { COLOUR_WORDS } from '../src/server/content/colours';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'tools', 'data');
const OUT = join(ROOT, 'src', 'server', 'content');

/** Largest OKLab distance between a target colour and its field point. */
const MAX_FIT = 0.06;
/** Same-tier targets closer than this would read as the same colour. */
const MIN_GAP = 0.03;
/** 1/φ²: the stride through hue order that spreads consecutive picks evenly. */
const GOLDEN_STRIDE = 0.381966;

type Tier = 1 | 2 | 3;
type HouseEntry = { text: string; xkcd?: string; hex?: string };
type Cue = { id: string; text: string; hex: string; pt: Pt; tier: Tier };

const args = new Set(process.argv.slice(2));
const problems: string[] = [];

function read(name: string): string {
  return readFileSync(join(DATA, name), 'utf8').replace(/\r\n/g, '\n');
}

/** Non-empty lines, with `#` comment lines removed. */
function readList(name: string): string[] {
  return read(name)
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'));
}

function labDistance(a: readonly number[], b: readonly number[]): number {
  return Math.hypot((a[0] ?? 0) - (b[0] ?? 0), (a[1] ?? 0) - (b[1] ?? 0), (a[2] ?? 0) - (b[2] ?? 0));
}

const round4 = (v: number) => Math.round(v * 10000) / 10000;
const hueDeg = (p: Pt) => fieldLch(p)[2];

// ---------------------------------------------------------------- cue bank

function loadXkcd(): Map<string, string> {
  const names = new Map<string, string>();
  for (const line of read('xkcd-rgb.txt').split('\n')) {
    if (line.startsWith('#') || line.trim() === '') continue;
    const [name, hex] = line.split('\t');
    if (name && hex) names.set(name.trim(), hex.trim().toLowerCase());
  }
  return names;
}

function buildBank(): { cues: Cue[]; dropped: string[] } {
  const xkcd = loadXkcd();
  const house = JSON.parse(read('house-cues.json')) as Record<string, HouseEntry[]>;
  const seen = new Set<string>();
  const cues: Cue[] = [];
  const dropped: string[] = [];

  for (const tier of [1, 2, 3] as const) {
    for (const entry of house[String(tier)] ?? []) {
      const { text } = entry;
      const where = `tier ${tier} "${text}"`;
      const hex = entry.xkcd !== undefined ? xkcd.get(entry.xkcd) : entry.hex?.toLowerCase();
      if (entry.xkcd !== undefined && entry.hex !== undefined) problems.push(`${where}: give xkcd or hex, not both`);
      if (!hex || !/^#[0-9a-f]{6}$/.test(hex)) {
        problems.push(`${where}: no valid colour (${entry.xkcd ?? entry.hex ?? 'missing'})`);
        continue;
      }
      if (!/^[a-z]+( [a-z]+)?$/.test(text) || text.length > 24) problems.push(`${where}: text must be 1-2 lower-case words, <= 24 chars`);
      for (const w of text.split(' ')) if (COLOUR_WORDS.has(w)) problems.push(`${where}: "${w}" is a colour word`);
      if (seen.has(text)) problems.push(`${where}: duplicate text`);
      seen.add(text);

      const pt = nearestFieldPoint(hex);
      const fit = labDistance(hexToOklab(hex), fieldLab(pt));
      if (fit > MAX_FIT) {
        dropped.push(`${where} ${hex}: ${fit.toFixed(3)} from the field`);
        continue;
      }
      cues.push({ id: text.replace(/ /g, '-'), text, hex, pt: { x: round4(pt.x), y: round4(pt.y) }, tier });
    }
  }

  for (let i = 0; i < cues.length; i++) {
    for (let j = i + 1; j < cues.length; j++) {
      const a = cues[i]!;
      const b = cues[j]!;
      const d = deltaE(a.pt, b.pt);
      if (a.tier === b.tier && d < MIN_GAP) problems.push(`tier ${a.tier}: "${a.text}" and "${b.text}" are ${d.toFixed(3)} apart`);
    }
  }

  const ordered = ([1, 2, 3] as const).flatMap((t) => rotationOrder(cues.filter((c) => c.tier === t)));
  return { cues: ordered, dropped };
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/**
 * Rotation order within a tier: walk the cues in hue order with a golden-ratio stride,
 * starting at the authored opener. Consecutive picks land about 137° apart on the
 * wheel all the way through the list, so a day that draws two or three cues from one
 * tier never gets two of the same colour.
 */
function rotationOrder(cues: Cue[]): Cue[] {
  if (cues.length < 3) return cues;
  const byHue = [...cues].sort((a, b) => a.pt.x - b.pt.x || a.text.localeCompare(b.text));
  const n = byHue.length;
  let step = Math.round(n * GOLDEN_STRIDE);
  while (gcd(step, n) !== 1) step++;
  const start = byHue.indexOf(cues[0]!);
  return byHue.map((_, i) => byHue[(start + i * step) % n]!);
}

/** Smallest ΔE among any three consecutive cues in rotation order. */
function worstTriple(cues: Cue[]): number {
  let worst = Infinity;
  for (let i = 0; i + 2 < cues.length; i++) {
    const [a, b, c] = [cues[i]!, cues[i + 1]!, cues[i + 2]!];
    worst = Math.min(worst, deltaE(a.pt, b.pt), deltaE(a.pt, c.pt), deltaE(b.pt, c.pt));
  }
  return worst;
}

// ---------------------------------------------------------------- blocklists

type Blocklist = { exact: Set<string>; prefixes: string[]; roots: string[]; allow: Set<string>; pairs: Set<string> };

const INFLECTIONS = ['s', 'es', 'ed', 'd', 'ing'];

function loadBlocklist(): Blocklist {
  const exact = new Set<string>();
  const prefixes: string[] = [];
  const roots: string[] = [];
  const allow = new Set<string>();
  const pairs = new Set<string>();

  // LDNOOBW: single words and two-word phrases; longer phrases cannot fit a two-word cue.
  for (const entry of readList('ldnoobw-en.txt').map((l) => l.toLowerCase())) {
    if (/^[a-z]+$/.test(entry)) exact.add(entry);
    else if (/^[a-z]+ [a-z]+$/.test(entry)) pairs.add(entry);
  }
  for (const entry of readList('blocked-extra.txt')) {
    if (/^\*[a-z]+\*$/.test(entry)) roots.push(entry.slice(1, -1));
    else if (/^[a-z]+\*$/.test(entry)) prefixes.push(entry.slice(0, -1));
    else if (/^![a-z]+$/.test(entry)) allow.add(entry.slice(1));
    else if (/^[a-z]+$/.test(entry)) exact.add(entry);
    else problems.push(`blocked-extra.txt: cannot read "${entry}"`);
  }
  for (const entry of readList('blocked-bigrams.txt')) {
    if (/^[a-z]+ [a-z]+$/.test(entry)) pairs.add(entry);
    else problems.push(`blocked-bigrams.txt: cannot read "${entry}"`);
  }
  return { exact, prefixes, roots, allow, pairs };
}

function isBlockedWord(w: string, b: Blocklist): boolean {
  if (b.allow.has(w)) return false;
  if (b.exact.has(w)) return true;
  if (INFLECTIONS.some((s) => w.endsWith(s) && b.exact.has(w.slice(0, -s.length)))) return true;
  return b.prefixes.some((p) => w.startsWith(p)) || b.roots.some((r) => w.includes(r));
}

// ---------------------------------------------------------------- dictionary

/** SCOWL export: a licence header, a `---` line, then one word per line. Keep lower-case a-z words. */
function scowlWords(): { words: string[]; notice: string } {
  const txt = read('words.txt');
  const cut = txt.indexOf('\n---\n');
  if (cut < 0) throw new Error('words.txt: missing the --- line after the licence header');
  const header = txt.slice(0, cut);
  const from = header.indexOf('Copyright');
  const to = header.indexOf('warranty.');
  const notice = from >= 0 && to > from ? header.slice(from, to + 'warranty.'.length) : '';
  if (!notice) throw new Error('words.txt: licence notice not found');
  const words = txt
    .slice(cut + 5)
    .split('\n')
    .map((w) => w.trim())
    .filter((w) => /^[a-z]{2,}$/.test(w));
  return { words, notice };
}

function buildDictionary(cues: Cue[], blocklist: Blocklist) {
  const { words: scowl, notice } = scowlWords();
  const base = new Set(scowl);
  const vocab = readList('vocab-extra.txt');
  const cueWords = cues.flatMap((c) => c.text.split(' '));
  const added = [...new Set([...vocab, ...cueWords])].filter((w) => !base.has(w));
  for (const w of vocab) if (!/^[a-z]{2,}$/.test(w)) problems.push(`vocab-extra.txt: cannot read "${w}"`);

  const kept: string[] = [];
  const removed: string[] = [];
  for (const w of [...new Set([...scowl, ...added])].sort()) {
    if (COLOUR_WORDS.has(w)) continue;
    if (isBlockedWord(w, blocklist)) removed.push(w);
    else kept.push(w);
  }
  for (const w of cueWords) if (isBlockedWord(w, blocklist)) problems.push(`house cue word "${w}" is blocked`);
  const vocabOutsideList = vocab.filter((w) => !base.has(w));
  const cueWordsOutsideList = [...new Set(cueWords)].filter((w) => !base.has(w) && !vocab.includes(w));
  return { kept, removed, notice, vocabOutsideList, cueWordsOutsideList, scowlCount: base.size };
}

// ---------------------------------------------------------------- output

function writeBank(cues: Cue[]) {
  const body = cues.map((c) => '  ' + JSON.stringify(c)).join(',\n');
  writeFileSync(join(OUT, 'bank.json'), `[\n${body}\n]\n`);
}

function writeWords(kept: string[], notice: string) {
  const header = [
    '// Generated by tools/build-bank.ts from tools/data (see tools/data/SOURCES.md). Do not edit by hand.',
    '//',
    '// The safe cue dictionary: common English words from SCOWL/ESDB (size 35) plus a small',
    '// curated colour vocabulary, minus colour words and blocked words. One word per line.',
    '//',
    '// Word list:',
    ...notice.split('\n').map((l) => `//   ${l}`.trimEnd()),
  ].join('\n');
  writeFileSync(join(OUT, 'words.ts'), `${header}\n\nexport const WORDS = \`${kept.join('\n')}\`;\n`);
}

function writeBlocked(blocked: string[], pairs: string[]) {
  const header = [
    '// Generated by tools/build-bank.ts from tools/data (see tools/data/SOURCES.md). Do not edit by hand.',
    '//',
    '// Words and word pairs a player-written cue may not use. Kept only to filter cues.',
    '//',
    '// Built from the "List of Dirty, Naughty, Obscene, and Otherwise Bad Words" (English),',
    '// © 2012–2020 Shutterstock, Inc., https://github.com/LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words,',
    '// licensed CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Modified: single words and',
    '// two-word phrases only, regular word forms derived, and our own entries added.',
  ].join('\n');
  writeFileSync(
    join(OUT, 'blocked.ts'),
    `${header}\n\nexport const BLOCKED_WORDS = \`${blocked.join('\n')}\`;\n\nexport const BLOCKED_BIGRAMS = \`${pairs.join('\n')}\`;\n`,
  );
}

// ---------------------------------------------------------------- report

function printCues(cues: Cue[]) {
  for (const c of cues) {
    let sameTier = { d: Infinity, text: '' };
    let anyTier = { d: Infinity, text: '' };
    for (const o of cues) {
      if (o === c) continue;
      const d = deltaE(c.pt, o.pt);
      if (o.tier === c.tier && d < sameTier.d) sameTier = { d, text: o.text };
      if (d < anyTier.d) anyTier = { d, text: `${o.text} (t${o.tier})` };
    }
    const fit = labDistance(hexToOklab(c.hex), fieldLab(c.pt));
    const [L] = fieldLch(c.pt);
    console.log(
      [
        `t${c.tier}`,
        c.text.padEnd(16),
        c.hex,
        `fit ${fit.toFixed(3)}`,
        `hue ${hueDeg(c.pt).toFixed(0).padStart(3)}`,
        `L ${L.toFixed(2)}`,
        `same-tier ${sameTier.d.toFixed(3)} ${sameTier.text}`.padEnd(36),
        `any ${anyTier.d.toFixed(3)} ${anyTier.text}`,
      ].join('  '),
    );
  }
}

function printSummary(cues: Cue[]) {
  const counts = ([1, 2, 3] as const).map((t) => `tier ${t}: ${cues.filter((c) => c.tier === t).length}`);
  console.log(`bank: ${cues.length} cues (${counts.join(', ')})`);
  const bands = Array.from({ length: 12 }, (_, i) => cues.filter((c) => Math.floor(hueDeg(c.pt) / 30) % 12 === i));
  console.log('hue bands (field hue, 30° each):');
  bands.forEach((b, i) => {
    const t = ([1, 2, 3] as const).map((tier) => b.filter((c) => c.tier === tier).length).join('/');
    console.log(`  ${String(i * 30).padStart(3)}-${String(i * 30 + 30).padEnd(3)} ${String(b.length).padStart(3)} ${'#'.repeat(b.length)}  (t1/t2/t3 ${t})`);
  });
  let worst = { start: 0, n: 0 };
  for (let start = 0; start < 360; start += 5) {
    const n = cues.filter((c) => (hueDeg(c.pt) - start + 360) % 360 < 30).length;
    if (n > worst.n) worst = { start, n };
  }
  console.log(`  busiest 30° window: ${worst.start}-${worst.start + 30}° with ${worst.n} (${((100 * worst.n) / cues.length).toFixed(1)}%)`);
  const thirds = [0, 1, 2].map((i) => cues.filter((c) => Math.min(2, Math.floor(c.pt.y * 3)) === i).length);
  console.log(`lightness thirds (pale / mid / deep): ${thirds.join(' / ')}`);
  const triples = ([1, 2, 3] as const).map((t) => worstTriple(cues.filter((c) => c.tier === t)).toFixed(3));
  console.log(`rotation: smallest ΔE within any 3 consecutive cues of a tier: ${triples.join(' / ')}`);
}

// ---------------------------------------------------------------- main

const { cues, dropped } = buildBank();
const blocklist = loadBlocklist();
const dict = buildDictionary(cues, blocklist);

if (args.has('--cues')) printCues(cues);
if (args.has('--blocked')) console.log(`removed by blocklists:\n${dict.removed.join(' ')}\n`);
printSummary(cues);
if (dropped.length > 0) console.log(`dropped (off the field):\n  ${dropped.join('\n  ')}`);

if (problems.length > 0) {
  console.error(`\n${problems.length} problem(s), nothing written:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}

const blockedWords = [...new Set([...blocklist.exact, ...dict.removed])].sort();
writeBank(cues);
writeWords(dict.kept, dict.notice);
writeBlocked(blockedWords, [...blocklist.pairs].sort());

console.log(
  `dictionary: ${dict.kept.length} words (${dict.scowlCount} from the word list, ` +
    `${dict.vocabOutsideList.length} colour vocabulary, ${dict.cueWordsOutsideList.length} from house cues: ` +
    `${dict.cueWordsOutsideList.join(' ') || '-'}); ${dict.removed.length} removed by blocklists`,
);
console.log(`blocklists: ${blockedWords.length} words, ${blocklist.pairs.size} pairs`);
