#!/usr/bin/env node
/*!
 * AI Hub Catalogue v1: the checker.
 * https://52in1.com/lib/hub/catalogue.md
 *
 *   node catalogue-check.mjs PACKAGE      every game in PACKAGE/games, with its screenshots
 *   node catalogue-check.mjs GAME.html    one game page, without screenshots
 *   node catalogue-check.mjs FOLDER       one game folder (its index.html), without screenshots
 *
 *   --offline        don't compare the games with the ones already on the wall
 *   --library FILE   compare them with this games.json instead of the wall's
 *   --json           print one JSON report instead of the list
 *
 * Exits with 0 when every game passes and 1 when any fails. Node 18 or later,
 * nothing to install. 52in1's importer and tests use the same functions,
 * so a game that passes here passes there.
 */

import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const VERSION = 1;
/** The wall's catalogue: every game on it, with the fields this page names. */
export const LIBRARY_URL = 'https://52in1.com/data/games.json';

const MiB = 1024 * 1024;

export const TYPES = ['Game', 'Tech demo', 'Tool'];
export const GAME_GENRES = ['Action', 'Adventure', 'Fighting', 'Flight', 'Horror', 'Kids & Learning', 'Life Sim', 'Platformer', 'Puzzle', 'Racing', 'RPG', 'Shooter', 'Simulation', 'Sports', 'Stealth', 'Strategy'];
/** The genres of a tech demo or a tool. */
export const DEMO_GENRES = ['Graphics', 'Tech Demo'];
export const TAGS = [
  '2.5d', '2d', '3d', 'action-rpg', 'arcade', 'boss fights', 'co-op', 'combat', 'comedy', 'cozy', 'crime',
  'demolition', 'dungeon crawler', 'educational', 'exploration', 'fantasy', 'first-person', 'gamepad', 'isometric',
  'loot', 'low-poly', 'military', 'music', 'open world', 'party', 'physics', 'pixel art', 'procedural', 'race',
  'rail-shooter', 'retro', 'sandbox', 'sci-fi', 'side-scrolling', 'space', 'stealth', 'story', 'third-person',
  'top-down', 'touch', 'turn-based', 'tycoon', 'vehicles', 'versus', 'vr',
];
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
export const MODES = ['parallel', 'ghost', 'shared-world', 'moments'];
/** hub:multiplayer: where the players are (online, a session's modes; or on one device), and how they play. */
export const LOCAL = ['same-screen', 'split-screen', 'hot-seat'];
export const PLAYS = ['co-op', 'versus', 'other'];
/** The most players: online, the four seats of a session; on one device, eight. */
export const MOST = Object.freeze({ online: 4, local: 8 });
export const LIMITS = Object.freeze({
  name: 40, tagline: 60, description: 200, controls: 160, source: 60, series: 60, model: 40, harness: 40,
  sessionGoal: 60, sessionHowto: 80, saves: 300, saveNames: 16, icon: 32 * 1024, charset: 1024,
  // A whole game, in one file or a folder: a bigger one waits for the owner's approval (the hub's import,
  // scripts/lib/intake.mjs tooBig). GitHub, where the wall's games are kept, refuses any one file over it.
  game: 100 * MiB, folderFiles: 100,
});
// The wall's strip. A package's may come big instead, the same 960×720 window at a device scale of 2: the hub keeps that
// copy for big screens and makes the wall's 640×480 one from it. `small` is the size under which a frame is near blank.
export const STRIP = Object.freeze({
  frames: ['0.jpg', '1.jpg', '2.jpg'], width: 640, height: 480, quality: 58, small: 6000,
  big: Object.freeze({ width: 1920, height: 1440, quality: 90, small: 54000 }),
});

/** The hub:* tags a game may carry: this page's, then the session protocol's. checkPage flags any other; scan.mjs reads only these and the four the README adds (hub:collection, hub:engine, hub:goal, hub:howto). */
export const CATALOGUE_TAGS = ['hub:catalogue', 'hub:type', 'hub:genre', 'hub:tags', 'hub:controls', 'hub:model', 'hub:effort', 'hub:harness', 'hub:session', 'hub:source', 'hub:series', 'hub:players', 'hub:multiplayer', 'hub:saves', 'hub:webgpu', 'hub:vr', 'hub:play-start', 'hub:dualsense', 'hub:name', 'hub:tagline'];
export const SESSION_TAGS = ['hub:session-players', 'hub:session-mode', 'hub:session-goal', 'hub:session-howto', 'hub:session-minutes', 'hub:moment', 'hub:short', 'hub:medium', 'hub:long'];
/** The card's text for one online mode of several: hub:session-goal-versus. WORD is the mode's own, or a shared world's play. */
export const MODE_TEXT = /^hub:session-(goal|howto|minutes)-(parallel|ghost|moments|co-op|versus|other)$/;
/** What a game does with a DualSense, beyond what every controller does (hub:dualsense, *Settings and the DualSense*). */
export const DUALSENSE = ['light bar', 'adaptive triggers', 'haptics', 'motion', 'touchpad', 'speaker', 'microphone'];
/** How a game tagged vr is played in the headset (hub:vr): with VR controls alone, or with a gamepad or a mouse and keyboard. */
export const VR = ['controllers', 'gamepad'];
/** The tags a page gives once a challenge (the session protocol, *Challenges*), and so the tags it may give many times. */
export const REPEATED = ['hub:moment', 'hub:short', 'hub:medium', 'hub:long'];
/** The challenges longer than a moment, each with its own tag (hub:short, hub:medium, hub:long). */
export const CHALLENGE_KINDS = ['short', 'medium', 'long'];
/** What a player does in a moment (hub:moment), the session protocol's list; the hub's is lib/hub/round.js VERBS. */
export const VERBS = [
  'aim', 'balance', 'block', 'build', 'catch', 'climb', 'collect', 'defeat', 'defend', 'destroy',
  'dodge', 'drift', 'escape', 'find', 'fly', 'hide', 'hit', 'jump', 'land', 'park',
  'race', 'reach', 'score', 'shoot', 'sneak', 'solve', 'steer', 'stop', 'survive', 'throw',
];
/** Kept in step with round.js so the downloadable checker can run on its own: a hub:moment up to `read` seconds reads, one over `longest` playing as a short challenge. */
export const MOMENTS = Object.freeze({
  least: 5, perRound: 3, shortest: 3, longest: 15, read: 60, id: 24, goal: 60,
  grandfatheredThrough: Date.parse('2026-11-20T20:01:12Z'),
});
const isSessionTag = (name) => SESSION_TAGS.includes(name) || MODE_TEXT.test(name);

const hubGames = fileURLToPath(new URL('../../games/', import.meta.url));
const arrivalFile = new URL('../../data/added.json', import.meta.url);
const madeFile = new URL('../../data/source-dates.json', import.meta.url);
let arrivals, made;
/** Only the hub's own records of a page in its games/ can qualify it under the previous minimum: it arrived by then,
 *  or it was made by then (its source date; for a game from my-game-matrix, when its run started), so a game built
 *  when three moments were asked keeps them though it reaches the wall later (round.js, hasMoments). */
export function minimumMomentsForFile(file) {
  return arrivedOrMadeBy(file, MOMENTS.grandfatheredThrough) ? MOMENTS.perRound : MOMENTS.least;
}

/**
 * The least a copy sends a second in a ghost race or a shared world while the round plays (lib/hub/bridge.js
 * LIMITS.leastPerS, kept in step here so the downloadable checker can run on its own), and the last moment a build
 * could be made without it: the owner's standard of 2026-11-30, live from 19:03:36 UTC that day (the deploy that
 * put it in the protocol and the harness), which the games made before then meet with their next build. A run
 * started after it read the standard, so it is held to it (the owner, the same day: not from the day's end).
 */
export const SENDS = Object.freeze({ least: 30, grandfatheredThrough: Date.parse('2026-11-30T19:03:36Z') });

/**
 * What the harness asks a page in the hub's games/ to send a second (`&sendMinimum=`): none for a build made before
 * the standard went live, the standard's for any other page. The build's own made date decides (data/source-dates.json),
 * never its arrival: a new build of a game keeps the old build's arrival date (scripts/nightly.mjs, settle), and
 * the standard is for every build made after it. The arrival date stands in only where no made date is recorded.
 */
export function minimumSendsForFile(file) {
  const rel = hubPath(file);
  if (rel === null) return SENDS.least;
  const date = records().made[rel] ?? records().arrivals[rel];
  return Date.parse(date) <= SENDS.grandfatheredThrough ? 0 : SENDS.least;
}

/**
 * The harness's newer checks (lib/hub/README.md, *Test it*): each challenge's score, target and label, a run through
 * every challenge, a shared world hosted by another seat than 0, what the copies' messages weigh, a result from every
 * copy in parallel and ghost, and a ghost race or a shared world played by one; and the last moment a build could be
 * made without them, once the deploy that put them on the protocol page was live. A run started after it read them.
 * When more such checks join, this moves on to their deploy.
 */
export const STRICT = Object.freeze({ grandfatheredThrough: Date.parse('2026-12-26T00:00:00Z') });

/**
 * Whether the harness holds a page to those checks (`&strict=`): not a build in the hub's games/ from before them,
 * by its own made date, as minimumSendsForFile reads it. A game on the wall keeps its game nights, and its next build
 * is held to them.
 */
export function strictForFile(file) {
  const rel = hubPath(file);
  if (rel === null) return true;
  return !(Date.parse(records().made[rel] ?? records().arrivals[rel]) <= STRICT.grandfatheredThrough);
}

/** A page's path in the hub's games/, or null for one outside it. */
function hubPath(file) {
  const rel = path.relative(hubGames, file).split(path.sep).join('/');
  return rel.startsWith('../') || path.isAbsolute(rel) ? null : rel;
}

/** The hub's records of when its pages arrived and were made, read once. */
function records() {
  const read = (url) => (existsSync(url) ? JSON.parse(readFileSync(url, 'utf8')) : {});
  arrivals ??= read(arrivalFile);
  made ??= read(madeFile);
  return { arrivals, made };
}

/** Whether the hub's own records say a page in its games/ arrived, or was made, by `when` (never one outside games/). */
function arrivedOrMadeBy(file, when) {
  const rel = hubPath(file);
  if (rel === null) return false;
  const { arrivals: a, made: m } = records();
  const by = (date) => Date.parse(date) <= when;
  return by(a[rel]) || by(m[rel]);
}

/* --- text ------------------------------------------------------------------ */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', middot: '·', bull: '•', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', reg: '®', trade: '™' };
export const decode = (s) =>
  String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, ref) => {
    if (ref[0] !== '#') return ENTITIES[ref.toLowerCase()] ?? whole;
    const code = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
    return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
const squish = (s) => decode(s).replace(/\s+/g, ' ').trim();
const quoted = (s) => `"${s}"`;
const list = (items) => items.join(', ');
const lineAt = (text, index) => text.slice(0, index).split('\n').length;

/** The hub's slug for a name: accents dropped, lowercase, every run of other characters one hyphen, none at the ends. */
export function slugify(input) {
  return String(input ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const WHOLE_VERSION = /^[vV]?(\d+(?:\.\d+)*)$/;
const TRAILING_VERSION = /^(.+?)[-_. ]+(?:[vV](\d+(?:\.\d+)*)|(\d+\.\d+(?:\.\d+)*))$/;
/** `void-explorer-v0.5` is build 0.5 of void-explorer; a bare trailing number is not a version. */
export function parseVersion(name) {
  const text = String(name ?? '').trim();
  const whole = text.match(WHOLE_VERSION);
  if (whole) return { base: '', version: whole[1] };
  const trailing = text.match(TRAILING_VERSION);
  if (trailing) return { base: trailing[1], version: trailing[2] ?? trailing[3] };
  return { base: text, version: null };
}

// The library's older naming, Source-Title-YYYY-MM-DD-model: the date and model stay out of the slug.
const STAMP = /^(.+)-(\d{4})-(\d{2})-(\d{2})-([A-Za-z].*)$/;
function stampBase(name) {
  const m = String(name ?? '').match(STAMP);
  return m && +m[3] >= 1 && +m[3] <= 12 && +m[4] >= 1 && +m[4] <= 31 ? m[1] : String(name ?? '');
}

/** The slug the wall gives games/NAME.html or games/NAME/index.html, and the build its name says it is. */
export function slugOf(name) {
  const base = stampBase(name);
  const { base: family, version } = parseVersion(base);
  return { slug: slugify(family || base), version };
}

const TITLE_SEP = /\s*[—–]\s*|\s+[·•|]\s+|\s*:\s+|\s+[-‒]\s+|\s+\/\s+/;
/** How the wall splits a <title> into the game's name and the line under it: at the first separator. */
export function splitTitle(title) {
  const full = squish(title);
  if (!full) return { name: '', tagline: '' };
  const at = full.search(TITLE_SEP);
  if (at < 0) return { name: full, tagline: '' };
  const name = full.slice(0, at).trim();
  const tagline = full.slice(at + full.slice(at).match(TITLE_SEP)[0].length).trim();
  if (name.length < 2 || !tagline) return { name: full, tagline: '' };
  return { name, tagline };
}
const separators = (title) => (squish(title).match(new RegExp(TITLE_SEP.source, 'g')) || []).length;

/** Words that are no value: a field that would hold one is left out instead. */
const NO_VALUE = /^(unknown|none|n\/?a|null|original|-|—|tbd)$/i;
/** An id as an API writes it (claude-opus-5-5), rather than the model's name. */
const API_ID = /^[a-z0-9.]+(?:-[a-z0-9.]+)+$/;

/* --- controls: what the hub draws as keycaps (assets/js/ui/howto.js) -------- */

const KEY_WORDS = new Set(['wasd', 'arrows', 'space', 'spacebar', 'shift', 'enter', 'return', 'esc', 'escape', 'tab', 'ctrl', 'alt', 'backspace', 'mouse', 'click', 'drag', 'scroll', 'wheel', 'pointer', 'tap', 'swipe', 'touch', 'joystick', 'gamepad', 'gamepads', 'lmb', 'rmb', 'up', 'down', 'left', 'right', 'stick', 'sticks', 'd-pad', 'dpad']);
const KEY_PHRASES = [/^(left|right) shift$/i, /^right mouse$/i, /^mouse wheel$/i, /^right click$/i, /^left click$/i, /^arrow keys$/i, /^number keys$/i, /^movement pad$/i, /^point and click$/i, /^(left|right) (?:stick|analog|thumbstick)$/i];
/** A controller's buttons, written as a how-to writes them: a PlayStation's with a capital, shoulders and triggers. */
const PAD_KEYS = /^(?:Cross|Circle|Square|Triangle|Options|Share|Create|Start|Select|Touchpad|PS|[LR][123]|[LR][BT]|[LR]S|Z[LR])$/;
const TOKENS = /[A-Za-z0-9–'!.-]+|[/+−,]/g;

function keyAt(words, i, first) {
  const word = words[i];
  if (!word) return false;
  for (const n of [3, 2]) {
    const run = words.slice(i, i + n);
    if (run.length === n && KEY_PHRASES.some((p) => p.test(run.join(' ')))) return true;
  }
  if (KEY_WORDS.has(word.toLowerCase()) || PAD_KEYS.test(word)) return true;
  if (/^(shift|ctrl|alt|right)-(click|drag)$/i.test(word)) return true;
  if (/^[A-Z]$/.test(word) || /^F\d{1,2}$/.test(word)) return true;
  if (/^\d+(?:[–-]\d+)?$/.test(word)) return true;
  return word === '+' || word === '−' || (first && word === '/');
}

/** Whether a control opens with keys the hub draws as keycaps ("WASD or arrows to move" does; "Move with WASD" doesn't). */
export function opensWithKeys(control) {
  const words = String(control ?? '').trim().replace(/^or\s+/i, '').match(TOKENS) || [];
  if (/^(hold|the|keys)$/i.test(words[0] ?? '') && keyAt(words, 1, false)) return true;
  return keyAt(words, 0, true);
}

/* --- reading a page -------------------------------------------------------- */

function attrsOf(source) {
  const out = {};
  for (const m of String(source).matchAll(/([^\s"'>/=]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    const key = m[1].toLowerCase();
    if (!(key in out)) out[key] = decode(m[3] ?? m[4] ?? m[5] ?? '');
  }
  return out;
}

const blank = (s) => s.replace(/[^\n]/g, ' ');

/**
 * A page as a browser splits it: its scripts and styles (bodies kept), and the
 * tags of its head with every script body, style body and comment blanked
 * out, so text inside them can't pass for a tag. Offsets are the page's own.
 */
export function readPage(html) {
  const text = String(html ?? '');
  const scripts = [];
  const styles = [];
  let masked = '';
  let at = 0;
  const open = /<!--|<(script|style)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
  for (let m; (m = open.exec(text)); ) {
    if (m[0] === '<!--') {
      const close = text.indexOf('-->', m.index + 4);
      const stop = close === -1 ? text.length : close + 3;
      masked += text.slice(at, m.index) + blank(text.slice(m.index, stop));
      at = open.lastIndex = stop;
      continue;
    }
    const kind = m[1].toLowerCase();
    const bodyStart = m.index + m[0].length;
    const close = new RegExp(`</${kind}[\\s/>]`, 'gi');
    close.lastIndex = bodyStart;
    const c = close.exec(text);
    const bodyEnd = c ? c.index : text.length;
    const gt = c ? text.indexOf('>', c.index) : -1;
    const element = { start: m.index, bodyStart, bodyEnd, end: gt === -1 ? text.length : gt + 1, attrs: attrsOf(m[2]), body: text.slice(bodyStart, bodyEnd) };
    (kind === 'script' ? scripts : styles).push(element);
    masked += text.slice(at, bodyStart) + blank(text.slice(bodyStart, bodyEnd));
    at = open.lastIndex = bodyEnd;
  }
  masked += text.slice(at);

  let headEnd = masked.search(/<\/head\s*>/i);
  if (headEnd === -1) headEnd = masked.search(/<body[\s>]/i);
  const hasHead = headEnd !== -1;
  if (!hasHead) headEnd = masked.length;

  let lang = null;
  let charset = null;
  let title = null;
  const metas = [];
  const links = [];
  const tag = /<(html|meta|title|link)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
  for (let m; (m = tag.exec(masked)) && m.index < headEnd; ) {
    const kind = m[1].toLowerCase();
    const attrs = attrsOf(m[2]);
    if (kind === 'html') lang ??= attrs.lang?.trim() || null;
    else if (kind === 'title') {
      if (title) continue;
      const end = text.slice(tag.lastIndex).search(/<\/title\s*>/i);
      title = { at: m.index, text: squish(end === -1 ? '' : text.slice(tag.lastIndex, tag.lastIndex + end)) };
    } else if (kind === 'link') links.push({ at: m.index, rel: (attrs.rel || '').toLowerCase(), href: (attrs.href || '').trim() });
    else if ('charset' in attrs && !charset) charset = { at: m.index, end: tag.lastIndex, value: attrs.charset.trim().toLowerCase() };
    else {
      const name = (attrs.name || attrs.property || '').trim().toLowerCase();
      if (name && attrs.content !== undefined) metas.push({ at: m.index, name, content: squish(attrs.content) });
    }
  }
  const inHead = (element) => element.start < headEnd;
  return { text, masked, hasHead, headEnd, scripts, styles, headScripts: scripts.filter(inHead), headStyles: styles.filter(inHead), lang, charset, title, metas, links };
}

/** The session client (lib/hub/session.js), when the page's first script is it. */
export function sessionClient(page) {
  const first = page.scripts[0];
  if (!first || first.attrs.src !== undefined) return null;
  const banner = first.body.match(/^\s*\/\*! aihub-session (\S+)/);
  return banner ? { ...first, version: banner[1] } : null;
}

const JS_TYPES = /^(|module|text\/javascript|application\/javascript|text\/ecmascript|application\/ecmascript)$/i;

/** Null when the code parses, a message when it can't, undefined when this Node can't tell (a module without --experimental-vm-modules). */
export function parseError({ code, module }) {
  try {
    if (module) {
      if (!vm.SourceTextModule) return undefined;
      new vm.SourceTextModule(code);
    } else new vm.Script(code);
    return null;
  } catch (error) {
    if (error instanceof SyntaxError) return error.message;
    throw error;
  }
}

/* --- the page's code: what it reaches, and what it would break ------------- */

/**
 * The one thing a game may load from another site: three.js and Rapier from a
 * CDN, at a version the hub keeps on its shelf (lib/vendor/manifest.json, from
 * its minimum up). The import serves those from the hub's own copies, so
 * every game shares one. scripts/catalogue-check.test.mjs holds this to the
 * shelf and to the importer (scripts/lib/libraries.mjs).
 */
export const SHELF = Object.freeze({
  hosts: ['cdn.jsdelivr.net', 'unpkg.com', 'esm.sh', 'cdn.skypack.dev', 'ga.jspm.io', 'cdnjs.cloudflare.com'],
  three: ['0.180.0', '0.181.0', '0.181.1', '0.181.2', '0.182.0', '0.183.0', '0.183.1', '0.183.2', '0.184.0', '0.185.0', '0.185.1', '0.186.0', '0.186.1', '0.187.0', '0.188.0'],
  rapier: ['0.19.3', '0.20.0', '0.21.0'],
});
const SHELF_PACKAGE = /^(three|@dimforge\/rapier(?:2d|3d)(?:-(?:simd|deterministic))?(?:-compat)?)@([^/]+)(?:\/|$)/;

/** Whether the hub's import serves this URL from its own shelf. */
export function onShelf(reference) {
  let url;
  let value;
  try {
    url = new URL(reference.startsWith('//') ? `https:${reference}` : reference);
    value = decodeURIComponent(url.pathname).replace(/^\//, '');
  } catch {
    return false;
  }
  if (!SHELF.hosts.includes(url.hostname)) return false;
  if (url.hostname === 'cdnjs.cloudflare.com') return SHELF.three.includes(/^ajax\/libs\/three\.js\/([^/]+)\//.exec(value)?.[1]);
  if (url.hostname === 'cdn.jsdelivr.net') {
    const github = /^gh\/mrdoob\/three\.js@([^/]+)\//.exec(value);
    if (github) return SHELF.three.includes(github[1]);
    if (!value.startsWith('npm/')) return false;
    value = value.slice(4);
  } else if (url.hostname === 'esm.sh') value = value.replace(/^v\d+\//, '');
  else if (url.hostname === 'ga.jspm.io') value = value.replace(/^npm:/, '');
  const m = SHELF_PACKAGE.exec(value);
  return Boolean(m) && (m[1] === 'three' ? SHELF.three : SHELF.rapier).includes(m[2]);
}

const URL_AT = String.raw`((?:https?:)?\/\/[^"'\s>)\`]+)`;
const NETWORK = [
  [new RegExp(String.raw`<script\b[^>]*\bsrc\s*=\s*["']?${URL_AT}`, 'i'), 'loads a script from another site'],
  [new RegExp(String.raw`<link\b(?=[^>]*\brel\s*=\s*["']?[^"'>]*\b(?:stylesheet|preload|modulepreload|prefetch|icon|manifest)\b)[^>]*\bhref\s*=\s*["']?${URL_AT}`, 'i'), 'links a style, font or file from another site'],
  [new RegExp(String.raw`<(?:img|audio|video|source|track|iframe|embed|object)\b[^>]*\b(?:src|data|poster)\s*=\s*["']?${URL_AT}`, 'i'), 'shows an image, sound or page from another site'],
  [new RegExp(String.raw`\bimport\s*(?:[\w$*{}\s,]+?\s*from\s*)?["']${URL_AT}`), 'imports code from another site'],
  [new RegExp(String.raw`\bimport\s*\(\s*["'\`]${URL_AT}`), 'imports code from another site'],
  [new RegExp(String.raw`\bimportScripts\s*\(\s*["'\`]${URL_AT}`), 'loads a worker script from another site'],
  [new RegExp(String.raw`\bfetch\s*\(\s*["'\`]${URL_AT}`), 'fetches from another site'],
  [new RegExp(String.raw`\.open\s*\(\s*["'\`][A-Za-z]+["'\`]\s*,\s*["'\`]${URL_AT}`), 'requests from another site'],
  [new RegExp(String.raw`\burl\(\s*["']?${URL_AT}`, 'i'), 'a style loads a font or image from another site'],
  [new RegExp(String.raw`@import\s+(?:url\(\s*)?["']?${URL_AT}`, 'i'), 'a style imports from another site'],
  [/\bnew\s+(?:WebSocket|EventSource)\s*\(/, 'opens a connection to a server'],
  [/\bnavigator\.sendBeacon\s*\(/, 'sends data to a server'],
  [/\bnew\s+(?:window\.)?RTCPeerConnection\s*\(/, 'opens a peer-to-peer connection of its own'],
];
const SHELF_NOTE = 'only three.js and Rapier may come from a CDN, at a version the hub keeps';
const SHARED = [
  ['warning', /\b(?:localStorage|sessionStorage)\s*\.\s*clear\s*\(/, 'clears the storage every game shares, wiping the other games\' saves (remove the game\'s own keys)'],
  ['error', /["'`]ai-hub:/, 'uses the hub\'s own storage keys (ai-hub:…)'],
  ['error', /\b(?:window\.|self\.)?(?:top|parent)\.location\s*(?:=(?!=)|\.(?:href\s*=(?!=)|replace\s*\(|assign\s*\())/, 'navigates the hub\'s page'],
  ['warning', /\bwindow\.open\s*\(/, 'opens a window or tab, which leaves the hub and isn\'t allowed in a session'],
  ['warning', /(?:\bwindow\.|(?<![.\w$]))(?:alert|confirm|prompt)\s*\(\s*["'`]/, 'shows a browser dialog, which isn\'t allowed in a session'],
];

/** The line a match sits on, and whether that line is a comment (a finding there is only worth a look). Matches of three.js or Rapier on the shelf are left out. */
function findings(text, pattern, skip) {
  const out = [];
  const re = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g');
  for (let m; (m = re.exec(text)) && out.length < 3; ) {
    if (m[0] === '') re.lastIndex++;
    if (skip.some(([a, b]) => m.index >= a && m.index < b)) continue;
    if (m[1] && onShelf(m[1])) continue;
    const from = text.lastIndexOf('\n', m.index) + 1;
    const to = text.indexOf('\n', m.index);
    const line = text.slice(from, to === -1 ? text.length : to).trim();
    out.push({ line: lineAt(text, m.index), comment: /^(\/\/|\/?\*|<!--)/.test(line), excerpt: line.slice(0, 100), url: m[1] });
  }
  return out;
}

/** What a page or a game's script or style reaches beyond its own files, and what it does to the hub. `skip` are [from, to) offsets left out. */
export function codeProblems(text, where, skip = []) {
  const problems = [];
  const seen = new Set();
  const report = (level, message, hits) => {
    for (const hit of hits) {
      // One line, one finding: an @import url(…) is both an import and a url().
      if (seen.has(hit.line)) continue;
      seen.add(hit.line);
      const quiet = hit.comment && level === 'error';
      problems.push({ level: quiet ? 'warning' : level, text: `${where}:${hit.line} ${message}${quiet ? ' (in a comment?)' : ''}${hit.url ? ` (${SHELF_NOTE})` : ''}: ${hit.excerpt}` });
    }
  };
  for (const [pattern, message] of NETWORK) report('error', message, findings(text, pattern, skip));
  for (const [level, pattern, message] of SHARED) report(level, message, findings(text, pattern, skip));
  return problems;
}

/** The URLs an import map sends a game to on other sites, beyond the shelf. */
export function importMapProblems(json, where) {
  let map;
  try {
    map = JSON.parse(json);
  } catch (e) {
    return [{ level: 'error', text: `${where}: the import map is not valid JSON (${e.message})` }];
  }
  const targets = [...Object.values(map?.imports ?? {}), ...Object.values(map?.scopes ?? {}).flatMap((scope) => Object.values(scope ?? {}))];
  return targets
    .filter((url) => typeof url === 'string' && /^(?:https?:)?\/\//i.test(url) && !onShelf(url))
    .slice(0, 5)
    .map((url) => ({ level: 'error', text: `${where}: the import map loads ${url} from another site (${SHELF_NOTE})` }));
}

/* --- one page -------------------------------------------------------------- */

/**
 * Everything this page asks of a game's page, and the catalogue fields it
 * gives the wall. `folder` is set for a game in a folder: { files: Set of its
 * paths }, so its icon may be a file. `parse` parses inline scripts.
 * Returns { fields, problems, checks }.
 */
/**
 * hub:multiplayer, read: "shared-world co-op 2, split-screen versus 2-4".
 * Each entry is WHERE, then HOW (not for parallel, ghost or moments, which are
 * always a race), then MIN-MAX players. Returns the modes that read, and a
 * problem for each entry that doesn't. The hub reads it the same way
 * (lib/hub/round.js).
 */
export function readMultiplayer(text) {
  const modes = [];
  const problems = [];
  for (const raw of String(text ?? '').split(',')) {
    const entry = raw.trim().replace(/\s+/g, ' ');
    if (!entry) continue;
    const words = entry.toLowerCase().split(' ');
    const where = words[0];
    const play = words.length === 3 ? words[1] : null;
    const seats = /^(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(words.at(-1) ?? '');
    const wrong = (why) => problems.push(`${quoted(entry)}: ${why}`);
    if (words.length < 2 || words.length > 3) {
      wrong('WHERE, then HOW (not for parallel, ghost or moments), then MIN-MAX players');
      continue;
    }
    if (!MODES.includes(where) && !LOCAL.includes(where)) {
      wrong(`${quoted(where)} is not one of ${list([...MODES, ...LOCAL])}`);
      continue;
    }
    const race = where === 'parallel' || where === 'ghost' || where === 'moments';
    if (race && play !== null) {
      wrong(`${where} is always a race: leave out ${quoted(play)}`);
      continue;
    }
    if (!race && !PLAYS.includes(play)) {
      wrong(`${where} needs how they play: ${list(PLAYS)}`);
      continue;
    }
    if (!seats) {
      wrong('ends with the players, MIN-MAX');
      continue;
    }
    const low = Number(seats[1]);
    const high = Number(seats[2] ?? seats[1]);
    const most = MODES.includes(where) ? MOST.online : MOST.local;
    if (low < 1 || high < low || high > most) {
      wrong(`players from 1 to ${most}, MIN-MAX`);
      continue;
    }
    if (LOCAL.includes(where) && high < 2) {
      wrong('on one device it seats 2 or more');
      continue;
    }
    const key = play ? `${where} ${play}` : where;
    if (modes.some((m) => m.key === key)) {
      wrong(`${key} is given twice`);
      continue;
    }
    modes.push({ where, play, seats: [low, high], key });
  }
  return { modes, problems };
}

/**
 * hub:moment, read: one tag a moment, "ID VERB SECONDS GOAL". Returns the
 * moments that read, and a problem for each tag that doesn't. The hub reads
 * them the same way (lib/hub/round.js, parseMoments).
 */
export function readMoments(texts) {
  const moments = [];
  const problems = [];
  for (const raw of texts) {
    const text = squish(raw);
    if (!text) continue;
    const [id, verb = '', secondsText = '', ...rest] = text.split(' ');
    const goal = rest.join(' ');
    const wrong = (why) => problems.push(`${quoted(text)}: ${why}`);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || id.length > MOMENTS.id) {
      wrong(`ID, then VERB, SECONDS and GOAL: the id is lowercase letters, digits and hyphens, at most ${MOMENTS.id} characters`);
      continue;
    }
    if (!VERBS.includes(verb.toLowerCase())) {
      wrong(`${verb ? `${quoted(verb)} is not` : 'the verb is'} one of ${list(VERBS)}`);
      continue;
    }
    const seconds = Number(secondsText);
    if (!/^\d+$/.test(secondsText) || seconds < MOMENTS.shortest || seconds > MOMENTS.read) {
      wrong(`lasts a whole number of seconds, ${MOMENTS.shortest} to ${MOMENTS.longest} (one up to ${MOMENTS.read} is played as a short challenge)`);
      continue;
    }
    if (!goal) {
      wrong('ends with its goal: what clears it');
      continue;
    }
    if (goal.length > MOMENTS.goal) {
      wrong(`its goal is ${goal.length} characters: at most ${MOMENTS.goal}`);
      continue;
    }
    if (moments.some((m) => m.id === id)) {
      wrong(`the id ${id} is given twice`);
      continue;
    }
    moments.push({ id, verb: verb.toLowerCase(), seconds, goal });
  }
  return { moments, problems };
}

/**
 * hub:short, hub:medium or hub:long, read: one tag a challenge, "ID VERB GOAL", as a moment reads but for the
 * seconds, which the kind gives. The hub reads them the same way (lib/hub/round.js, parseChallenges).
 */
export function readChallenges(texts) {
  const challenges = [];
  const problems = [];
  for (const raw of texts) {
    const text = squish(raw);
    if (!text) continue;
    const [id, verb = '', ...rest] = text.split(' ');
    const goal = rest.join(' ');
    const wrong = (why) => problems.push(`${quoted(text)}: ${why}`);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || id.length > MOMENTS.id) wrong(`ID, then VERB and GOAL: the id is lowercase letters, digits and hyphens, at most ${MOMENTS.id} characters`);
    else if (!VERBS.includes(verb.toLowerCase())) wrong(`${verb ? `${quoted(verb)} is not` : 'the verb is'} one of ${list(VERBS)}`);
    else if (!goal) wrong('ends with its goal: what clears it');
    else if (goal.length > MOMENTS.goal) wrong(`its goal is ${goal.length} characters: at most ${MOMENTS.goal}`);
    else if (challenges.some((c) => c.id === id)) wrong(`the id ${id} is given twice`);
    else challenges.push({ id, verb: verb.toLowerCase(), goal });
  }
  return { challenges, problems };
}

export function checkPage(html, { folder = null, parse = true, where = 'the page', minimumMoments = MOMENTS.least } = {}) {
  const page = readPage(html);
  const problems = [];
  let checks = 0;
  const error = (text) => problems.push({ level: 'error', text });
  const warning = (text) => problems.push({ level: 'warning', text });
  const check = (ok, fail) => {
    checks++;
    if (!ok) fail();
    return ok;
  };

  if (!check(page.hasHead, () => error('no </head>: the tags below go in the page\'s <head>'))) return { fields: {}, problems, checks };

  const tags = new Map();
  for (const meta of page.metas) {
    if (!tags.has(meta.name)) tags.set(meta.name, []);
    tags.get(meta.name).push(meta);
  }
  const one = (name) => tags.get(name)?.[0]?.content ?? '';
  for (const [name, found] of tags) if (found.length > 1 && !REPEATED.includes(name) && (name.startsWith('hub:') || ['description', 'theme-color', 'viewport'].includes(name))) error(`${name} is given ${found.length} times: give it once`);

  // Before anything else in the head: the scan reads the first 512 KB and takes the first of each tag.
  const client = sessionClient(page);
  check(page.lang, () => error('<html> has no lang: give the game\'s own language code'));
  if (check(page.charset, () => error('no <meta charset="utf-8">'))) {
    check(page.charset.value === 'utf-8', () => error(`<meta charset> is ${page.charset.value}: use utf-8`));
    check(Buffer.byteLength(page.text.slice(0, page.charset.end)) <= LIMITS.charset, () => error('<meta charset> sits in the first 1,024 bytes of the page'));
  }
  const firstOther = [...page.headScripts.filter((s) => s.start !== client?.start), ...page.headStyles].sort((a, b) => a.start - b.start)[0];
  if (firstOther) {
    const late = [];
    if (page.title && page.title.at > firstOther.start) late.push('<title>');
    for (const meta of page.metas) if (meta.at > firstOther.start && (meta.name.startsWith('hub:') || ['description', 'theme-color', 'viewport'].includes(meta.name))) late.push(meta.name);
    for (const link of page.links) if (/\bicon\b/.test(link.rel) && link.at > firstOther.start) late.push('the icon');
    check(!late.length, () => error(`${list([...new Set(late)])} come${late.length === 1 ? 's' : ''} after a script or style: put the catalogue's tags first in <head>, after <meta charset> and the session client`));
  }

  // The tags this page defines, and only those.
  for (const name of tags.keys()) {
    if (!name.startsWith('hub:')) continue;
    check(CATALOGUE_TAGS.includes(name) || isSessionTag(name), () => error(`${name} is not a tag of this page or the session protocol, so leave it out`));
  }
  check(one('hub:catalogue') === String(VERSION), () => error(tags.has('hub:catalogue') ? `hub:catalogue is ${quoted(one('hub:catalogue'))}: it is 1` : 'no <meta name="hub:catalogue" content="1">'));

  const viewport = one('viewport');
  check(/\bwidth\s*=\s*device-width\b/i.test(viewport), () => error('no <meta name="viewport" content="width=device-width, initial-scale=1">'));

  // Name and tagline: the title, split at its first separator, unless hub:name says otherwise.
  const titleText = page.title?.text ?? '';
  let { name, tagline } = splitTitle(titleText);
  check(titleText, () => error('no <title>: NAME — TAGLINE, or just NAME'));
  if (tags.has('hub:name')) {
    name = one('hub:name');
    tagline = tags.has('hub:tagline') ? one('hub:tagline') : tagline;
  } else if (tags.has('hub:tagline')) warning('hub:tagline only counts beside hub:name');
  if (titleText && !tags.has('hub:name') && separators(titleText) > 1) warning(`the title holds more than one separator: the wall reads the name as ${quoted(name)} and the tagline as ${quoted(tagline)}. If the name holds one, add hub:name and hub:tagline`);
  if (titleText) {
    check(name, () => error('the name is empty'));
    check(name.length <= LIMITS.name, () => error(`the name is ${name.length} characters: at most ${LIMITS.name}`));
    check(tagline.length <= LIMITS.tagline, () => error(`the tagline is ${tagline.length} characters: at most ${LIMITS.tagline}`));
  }

  const description = one('description');
  if (check(description, () => error('no <meta name="description">: one or two plain sentences'))) {
    check(description.length <= LIMITS.description, () => error(`the description is ${description.length} characters: at most ${LIMITS.description}`));
    check(!/<[a-z/!]/i.test(description), () => error('the description is plain text, without HTML'));
  }

  const theme = one('theme-color');
  check(/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(theme), () => error(theme ? `theme-color is ${quoted(theme)}: a colour as #RRGGBB` : 'no <meta name="theme-color" content="#RRGGBB">'));

  const icon = page.links.find((link) => /\bicon\b/.test(link.rel));
  if (check(icon?.href, () => error('no <link rel="icon">: a data: URI, or in a folder game a file beside the page'))) {
    if (icon.href.startsWith('data:')) {
      check(/^data:image\//i.test(icon.href), () => error('the icon is an image: data:image/…'));
      check(icon.href.length <= LIMITS.icon, () => error(`the icon is ${Math.round(icon.href.length / 1024)} KB: at most 32 KB`));
    } else if (!folder) error('a game in one file gives its icon as a data: URI');
    else {
      const file = safeJoin(icon.href);
      check(file && folder.files.has(file), () => error(`the icon ${icon.href} is not a file in the game's folder`));
    }
  }

  // The catalogue's fields.
  const type = one('hub:type');
  check(TYPES.includes(type), () => error(type ? `hub:type is ${quoted(type)}: one of ${list(TYPES)}` : `no hub:type: one of ${list(TYPES)}`));
  const genre = one('hub:genre');
  const genres = type === 'Game' || !TYPES.includes(type) ? GAME_GENRES : DEMO_GENRES;
  check(genres.includes(genre), () => error(genre ? `hub:genre is ${quoted(genre)}: for ${type === 'Game' || !type ? 'a game' : 'a tech demo or tool'}, one of ${list(genres)}` : `no hub:genre: one of ${list(genres)}`));

  const tagList = tags.has('hub:tags') ? one('hub:tags').split(',').map((t) => t.trim()).filter(Boolean) : [];
  if (check(tags.has('hub:tags'), () => error('no hub:tags: every tag from the list that fits, at least 2, comma-separated'))) {
    const unknown = tagList.filter((t) => !TAGS.includes(t));
    check(!unknown.length, () => error(`hub:tags has ${list(unknown.map(quoted))}, not in the list${unknown.map(near).filter(Boolean).map((s) => ` (${s})`).join('')}`));
    check(new Set(tagList).size === tagList.length, () => error('hub:tags names a tag twice'));
    check(tagList.length >= 2, () => error(`hub:tags has ${tagList.length}: at least 2`));
  }

  const controls = one('hub:controls');
  if (check(controls, () => error('no hub:controls: the controls, KEYS to ACTION, separated by ;'))) {
    check(controls.length <= LIMITS.controls, () => error(`hub:controls is ${controls.length} characters: at most ${LIMITS.controls}`));
    check(!/<[a-z/!]/i.test(controls), () => error('hub:controls is plain text, without HTML'));
    const plain = controls.split(';').map((c) => c.trim()).filter(Boolean).filter((c) => !opensWithKeys(c.split(',')[0]));
    if (plain.length) warning(`52in1 shows ${list(plain.slice(0, 3).map(quoted))} as words, not keycaps: start each control with its keys`);
  }

  const model = one('hub:model');
  if (check(model && !NO_VALUE.test(model), () => error('no hub:model: the model that wrote the game, as its maker names it'))) {
    check(!API_ID.test(model), () => error(`hub:model is ${quoted(model)}: write the model's name as its maker does, not its API id`));
    check(model.length <= LIMITS.model, () => error(`hub:model is ${model.length} characters: at most ${LIMITS.model}`));
  }
  const effort = one('hub:effort');
  if (tags.has('hub:effort')) check(EFFORTS.includes(effort), () => error(`hub:effort is ${quoted(effort)}: one of ${list(EFFORTS)}`));
  else warning(`no hub:effort: leave it out only when the model ran with no effort setting among ${list(EFFORTS)}`);
  const harness = one('hub:harness');
  if (tags.has('hub:harness')) check(harness && !NO_VALUE.test(harness) && harness.length <= LIMITS.harness, () => error(`hub:harness is ${quoted(harness)}: the agent tool's product name, at most ${LIMITS.harness} characters`));
  else warning('no hub:harness: the agent tool that ran the model');

  const source = one('hub:source');
  if (tags.has('hub:source')) {
    check(source && !NO_VALUE.test(source), () => error(`hub:source is ${quoted(source)}: leave it out for an original game`));
    check(source.length <= LIMITS.source, () => error(`hub:source is ${source.length} characters: at most ${LIMITS.source}`));
  }
  const series = one('hub:series');
  if (tags.has('hub:series')) {
    check(tags.has('hub:source'), () => error('hub:series goes with hub:source'));
    check(series && series.toLowerCase() !== source.toLowerCase(), () => error('leave hub:series out when the series is the source itself'));
    check(series.length <= LIMITS.series, () => error(`hub:series is ${series.length} characters: at most ${LIMITS.series}`));
  }

  const playersText = one('hub:players');
  let players = null;
  if (tags.has('hub:players')) {
    const m = playersText.match(/^(\d+)\s*[-–]\s*(\d+)$|^(\d+)$/);
    players = m ? [Number(m[1] ?? m[3]), Number(m[2] ?? m[3])] : null;
    if (check(players, () => error(`hub:players is ${quoted(playersText)}: MIN-MAX`))) {
      check(players[0] >= 1 && players[1] >= players[0], () => error(`hub:players is ${quoted(playersText)}: MIN-MAX, MIN at least 1`));
      check(players[1] >= 2, () => error('leave hub:players out for a game one person plays at a time'));
    }
  }
  if (tags.has('hub:webgpu')) check(one('hub:webgpu') === 'required', () => error('hub:webgpu is "required", or left out'));
  // How a game tagged vr is played in the headset: the wall sorts VR's games by it. Asked for since 2026-12-21, never required.
  const vr = one('hub:vr');
  if (tags.has('hub:vr')) {
    check(VR.includes(vr), () => error(`hub:vr is ${quoted(vr)}: one of ${list(VR)}`));
    check(tagList.includes('vr'), () => error('hub:vr is for a game tagged vr'));
  } else {
    check(!tagList.includes('vr'), () => warning('no hub:vr on a game tagged vr: controllers when VR controllers play all of it in the headset, gamepad when any of it needs a gamepad or a mouse and keyboard'));
  }
  if (tags.has('hub:play-start')) check(one('hub:play-start') === '1', () => error('hub:play-start is "1", or left out'));

  // A DualSense's extras: named from the list, each once, on a game that plays fully on any controller, and reached through AIHubSettings.
  if (tags.has('hub:dualsense')) {
    const extras = one('hub:dualsense').split(',').map((x) => x.trim()).filter(Boolean);
    if (check(extras.length, () => error('hub:dualsense is empty: leave it out for a game that uses none of the extras'))) {
      const unknown = extras.filter((x) => !DUALSENSE.includes(x));
      check(!unknown.length, () => error(`hub:dualsense has ${list(unknown.map(quoted))}: name extras from ${list(DUALSENSE)}`));
      check(new Set(extras).size === extras.length, () => error('hub:dualsense names an extra twice'));
    }
    check(tagList.includes('gamepad'), () => warning('hub:dualsense is on a game that plays fully on any controller: tag it gamepad too'));
    // A folder game's code may be in files of its own: only a game in one file is read for it.
    if (!folder) check(/\bAIHubSettings\b/.test(html), () => warning('hub:dualsense names extras, but the page never reads window.AIHubSettings, which hands them to it'));
  }
  check(!/\bnavigator\s*\.\s*hid\b/.test(html), () => warning("the page opens a controller itself (navigator.hid): in the hub it cannot, and a DualSense's extras come through window.AIHubSettings"));

  // The player's progress (AI Hub Saves v1): the localStorage keys it is under, each whole or ending in *, all the game's own.
  const bodies = page.scripts.slice(client ? 1 : 0).map((s) => html.slice(s.bodyStart, s.bodyEnd));
  if (tags.has('hub:saves')) {
    const text = one('hub:saves');
    const names = text.split(',').map((x) => x.trim()).filter(Boolean);
    if (check(names.length, () => error('hub:saves is empty: leave it out for a game that keeps nothing its player would miss'))) {
      check(text.length <= LIMITS.saves, () => error(`hub:saves is ${text.length} characters: at most ${LIMITS.saves}`));
      check(names.length <= LIMITS.saveNames, () => error(`hub:saves has ${names.length} names: at most ${LIMITS.saveNames}`));
      check(new Set(names).size === names.length, () => error('hub:saves names a key twice'));
      const odd = names.filter((name) => !/^[^\s*]{2,}\*?$/.test(name));
      check(!odd.length, () => error(`hub:saves has ${list(odd.map(quoted))}: a whole key, or the start of one with a * at its end, and no space in it`));
      const others = names.filter((name) => /^(?:ai-hub|lang):/.test(name));
      check(!others.length, () => error(`hub:saves has ${list(others.map(quoted))}: ai-hub: is the hub's own, and lang: the player's language, which stays on the device`));
      let shared = names[0];
      while (!names.every((name) => name.startsWith(shared))) shared = shared.slice(0, -1);
      check(shared.length >= 3, () => warning('hub:saves names keys with no prefix in common: every key of a game starts with one of its own'));
      // A folder game's code may be in files of its own.
      const unseen = folder ? [] : names.filter((name) => !bodies.some((body) => body.includes(name.replace(/\*$/, ''))));
      check(!unseen.length, () => warning(`hub:saves names ${list(unseen.map(quoted))}, which the page's code never writes out: look that the game stores under ${unseen.length === 1 ? 'that key' : 'those keys'}`));
    }
  } else check(!bodies.some((body) => /\blocalStorage\s*(?:\?\.|\.)\s*setItem\s*\(/.test(body)), () => warning('the game stores something and has no hub:saves: name the keys that hold the player\'s progress (https://52in1.com/lib/hub/saves.md), or leave it out when it stores the device\'s settings alone'));

  // Every way it plays together: hub:multiplayer names each, and the older tags agree with it.
  const multiplayerText = one('hub:multiplayer');
  const multiplayer = tags.has('hub:multiplayer') ? readMultiplayer(multiplayerText) : null;
  if (multiplayer) {
    for (const problem of multiplayer.problems) error(`hub:multiplayer ${problem}`);
    check(multiplayer.modes.length || multiplayer.problems.length, () => error('hub:multiplayer is empty: leave it out for a game one person plays at a time'));
  }
  const modes = multiplayer?.modes ?? [];
  const online = modes.filter((m) => MODES.includes(m.where));

  // Challenges (the session protocol, *Challenges*): a submission's moments are five or more. The hub supplies the
  // applicable minimum when auditing its published builds. A short, medium or long challenge gives the mode a round
  // of its own, whatever the moments.
  const momentTexts = (tags.get('hub:moment') ?? []).map((m) => m.content);
  const kindTexts = CHALLENGE_KINDS.map((kind) => [kind, (tags.get(`hub:${kind}`) ?? []).map((m) => m.content)]);
  const playsMoments = online.some((m) => m.where === 'moments') || (!multiplayer && one('hub:session-mode') === 'moments');
  if (momentTexts.length || kindTexts.some(([, texts]) => texts.length) || playsMoments) {
    const { moments, problems: momentProblems } = readMoments(momentTexts);
    for (const problem of momentProblems) error(`hub:moment ${problem}`);
    const ids = moments.map((m) => m.id);
    let others = 0;
    for (const [kind, texts] of kindTexts) {
      const { challenges, problems } = readChallenges(texts);
      for (const problem of problems) error(`hub:${kind} ${problem}`);
      others += challenges.length;
      ids.push(...challenges.map((c) => c.id));
    }
    const twice = ids.find((id, i) => ids.indexOf(id) !== i);
    if (twice) error(`the challenge id ${twice} is given twice: each challenge's id is its own, whatever its kind`);
    if (playsMoments) {
      const enough = check(moments.length >= minimumMoments || others > 0, () => error(`give at least ${minimumMoments} hub:moment tags that read, or a hub:short, hub:medium or hub:long (it has ${moments.length} moments)`));
      // What reads and is dealt otherwise than its tag says (round.js momentsOf, hasMoments): a moment over 15 seconds, from
      // before the kinds, is a short challenge, and moments too few for a round never come up. A game with either passes.
      const slow = moments.filter((m) => m.seconds > MOMENTS.longest);
      if (slow.length) warning(`hub:moment ${list(slow.map((m) => m.id))}: over ${MOMENTS.longest} seconds, so 52in1 plays ${slow.length === 1 ? 'it as a short challenge' : 'them as short challenges'}. A moment lasts ${MOMENTS.shortest} to ${MOMENTS.longest}; give a longer one as hub:short`);
      const quick = moments.length - slow.length;
      if (enough && quick && quick < minimumMoments) warning(`${quick} moment${quick === 1 ? '' : 's'} of ${MOMENTS.longest} seconds or less: 52in1 deals moments only from a game with at least ${minimumMoments}, so ${quick === 1 ? 'it never comes' : 'they never come'} up`);
    } else error('hub:moment, hub:short, hub:medium and hub:long go with moments in hub:multiplayer, the mode that plays them');
  }

  // Sessions: the protocol's tags and client, and what the wall asks of a game friends play together.
  const session = one('hub:session');
  check(['0', '1'].includes(session), () => error(tags.has('hub:session') ? `hub:session is ${quoted(session)}: 1 or 0` : 'no hub:session: 1 when the game follows the session protocol, 0 when it has no score, time or finish to play a round by'));
  const mode = one('hub:session-mode');
  let seats = null;
  if (session === '1') {
    const seatsText = one('hub:session-players');
    const m = seatsText.match(/^(\d+)\s*[-–]\s*(\d+)$|^(\d+)$/);
    seats = m ? [Number(m[1] ?? m[3]), Number(m[2] ?? m[3])] : null;
    check(seats && seats[0] >= 1 && seats[0] <= seats[1] && seats[1] <= 4, () => error(`hub:session-players is ${quoted(seatsText)}: MIN-MAX, between 1 and 4`));
    check(MODES.includes(mode), () => error(`hub:session-mode is ${quoted(mode)}: one of ${list(MODES)}`));
    const goal = one('hub:session-goal');
    const howto = one('hub:session-howto');
    check(goal && goal.length <= LIMITS.sessionGoal, () => error(`hub:session-goal is how to win, at most ${LIMITS.sessionGoal} characters${goal ? ` (it is ${goal.length})` : ''}`));
    check(howto && howto.length <= LIMITS.sessionHowto, () => error(`hub:session-howto is the controls, at most ${LIMITS.sessionHowto} characters${howto ? ` (it is ${howto.length})` : ''}`));
    if (tags.has('hub:session-minutes')) check(Number(one('hub:session-minutes')) > 0, () => error('hub:session-minutes is a number of minutes'));
    if (check(client, () => error('hub:session is 1 but the session client is not the page\'s first script: paste session.js, unmodified, as the first script in <head>, after <meta charset>'))) {
      check(page.charset && page.charset.end <= client.start, () => error('<meta charset> comes before the session client'));
    }
    check(type !== 'Tech demo' && type !== 'Tool', () => error(`sessions deal games only: a ${type.toLowerCase()} gives hub:session 0`));
    if (multiplayer) {
      // The session's tags sum up its online modes: the main one, and the seats of them all.
      if (check(online.length, () => error('hub:session is 1: hub:multiplayer names its online modes too, parallel, ghost, shared-world or moments'))) {
        check(online.some((o) => o.where === mode), () => error(`hub:session-mode is ${quoted(mode)}: the mode of one of its online modes in hub:multiplayer (${list([...new Set(online.map((o) => o.where))])}), the one it plays when nothing says which`));
        const union = [Math.min(...online.map((o) => o.seats[0])), Math.max(...online.map((o) => o.seats[1]))];
        const want = union[0] === union[1] ? String(union[0]) : `${union[0]}-${union[1]}`;
        check(seats && seats[0] === union[0] && seats[1] === union[1], () => error(`hub:session-players is ${quoted(seatsText)}: ${want}, the players of its online modes in hub:multiplayer`));
      }
      // The card's text for one mode of several: hub:session-goal-versus.
      const words = new Set(online.map((o) => (o.where === 'shared-world' ? o.play : o.where)));
      for (const name of tags.keys()) {
        const own = MODE_TEXT.exec(name);
        if (!own) continue;
        const [, part, word] = own;
        if (!check(words.has(word), () => error(`${name} is the card's text for an online mode called ${word}: hub:multiplayer has none`))) continue;
        const text = one(name);
        if (part === 'goal') check(text && text.length <= LIMITS.sessionGoal, () => error(`${name} is how to win in that mode, at most ${LIMITS.sessionGoal} characters`));
        else if (part === 'howto') check(text && text.length <= LIMITS.sessionHowto, () => error(`${name} is that mode's controls, at most ${LIMITS.sessionHowto} characters`));
        else check(Number(text) > 0, () => error(`${name} is a number of minutes`));
      }
    } else {
      for (const name of tags.keys()) if (MODE_TEXT.test(name)) error(`${name} goes with hub:multiplayer, which names the mode`);
      if (mode === 'ghost' || mode === 'shared-world') {
        const want = mode === 'ghost' ? ['race'] : ['co-op', 'versus'];
        check(tagList.some((t) => want.includes(t)), () => error(`a ${mode} game is tagged ${want.map(quoted).join(' or ')}`));
        const most = seats ? Math.min(4, seats[1]) : 4;
        check(players && players[0] === 1 && players[1] >= most && players[1] <= 4, () => error(`a ${mode} game gives hub:players as 1-N, N from ${most} to 4: the seats its session takes`));
      }
    }
  } else if (online.length) {
    error(`hub:multiplayer names ${list(online.map((o) => o.key))}, played online in a session: give hub:session 1 and follow the session protocol, or leave them out`);
  }
  if (multiplayer) {
    // hub:players is how many play at once, at most: the most any mode seats, a parallel one aside.
    const together = modes.filter((m) => m.where !== 'parallel' && m.where !== 'moments');
    if (together.length) {
      const most = Math.max(...together.map((m) => m.seats[1]));
      const least = Math.min(...together.map((m) => m.seats[0]));
      check(players && players[1] === most && players[0] <= least, () => error(`hub:players is ${tags.has('hub:players') ? quoted(playersText) : 'missing'}: MIN-${most}, the most its modes in hub:multiplayer seat, MIN 1 when one person can play alone`));
    } else check(!tags.has('hub:players'), () => error('hub:players counts players at once on one device or in a ghost or shared world: a game that plays only in parallel or moments leaves it out'));
    // The play tags say what a mode says, and no more.
    const has = (where, play) => modes.some((m) => (!where || m.where === where) && (!play || m.play === play));
    if (tagList.includes('co-op')) check(has(null, 'co-op'), () => error('hub:tags has "co-op": hub:multiplayer names no co-op mode'));
    if (tagList.includes('versus')) check(has(null, 'versus'), () => error('hub:tags has "versus": hub:multiplayer names no versus mode'));
    if (tagList.includes('race')) check(has('ghost'), () => error('hub:tags has "race": hub:multiplayer names no ghost mode'));
  } else {
    const together = session === '1' && (mode === 'ghost' || mode === 'shared-world');
    if (players && players[1] >= 2 && !together) check(tagList.includes('co-op') || tagList.includes('versus'), () => error('a game several people play on one screen is tagged "co-op" or "versus"'));
    if ((players && players[1] >= 2) || session === '1') warning('no hub:multiplayer: name every way it plays together, online and on one device (catalogue page, *Playing together*), so each one is dealt and found');
  }
  if (session !== '1') {
    const stray = SESSION_TAGS.filter((t) => tags.has(t));
    if (stray.length) warning(`${list(stray)} count only with hub:session 1`);
    if (client && session === '0') warning('the session client is only for hub:session 1');
  }

  // The page's code.
  const json = page.scripts.filter((s) => (s.attrs.type || '').toLowerCase() === 'application/json').map((s) => [s.bodyStart, s.bodyEnd]);
  const skip = [...json, ...(client ? [[client.bodyStart, client.bodyEnd]] : [])];
  const found = codeProblems(page.text, where, skip);
  checks += NETWORK.length + SHARED.length;
  problems.push(...found);
  for (const script of page.scripts) {
    if ((script.attrs.type || '').trim().toLowerCase() === 'importmap') problems.push(...importMapProblems(script.body, `${where}:${lineAt(page.text, script.start)}`));
  }
  if (parse) {
    page.scripts.forEach((script, i) => {
      const type = (script.attrs.type ?? '').trim();
      if (script.attrs.src !== undefined || !script.body.trim() || !JS_TYPES.test(type)) return;
      const message = parseError({ code: script.body, module: /^module$/i.test(type) });
      checks++;
      if (message) error(`script ${i + 1} (from line ${lineAt(page.text, script.start)}) does not parse, so the game never starts: ${message}`);
    });
  }

  const fields = {
    name, tagline, description, themeColor: theme, type, genre, tags: tagList, controls, model, effort, harness, source, series,
    players: playersText, multiplayer: multiplayerText, session, sessionMode: mode, sessionPlayers: one('hub:session-players'), lang: page.lang, client: client?.version ?? null,
  };
  return { fields, problems, checks };
}

/** The tag a near miss meant: "pixel-art" is "pixel art". */
function near(tag) {
  const key = (s) => s.toLowerCase().replace(/[^a-z0-9.]/g, '');
  const match = TAGS.find((t) => key(t) === key(tag));
  if (match) return `${tag} is ${quoted(match)}`;
  const aliases = { controller: 'gamepad', multiplayer: 'hub:multiplayer', 'local multiplayer': 'hub:multiplayer', 'split-screen': 'hub:multiplayer', 'split screen': 'hub:multiplayer', 'hot-seat': 'hub:multiplayer', 'hot seat': 'hub:multiplayer', couch: 'hub:multiplayer', pvp: 'versus', 'open-world': 'open world', destruction: 'demolition', 'webgpu-required': 'hub:webgpu' };
  return aliases[tag.toLowerCase()] ? `for ${tag}, use ${aliases[tag.toLowerCase()]}` : '';
}

/** A path inside a folder, or null when it leaves it or reaches another site. */
function safeJoin(href) {
  if (/^[a-z][a-z0-9+.-]*:|^\/|^#/i.test(href)) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(href.split(/[?#]/)[0]);
  } catch {
    return null;
  }
  const joined = path.posix.normalize(decoded);
  return joined.startsWith('../') || joined === '..' ? null : joined.replace(/^\.\//, '');
}

/* --- screenshots ------------------------------------------------------------- */

const STD_LUMA = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
const lumaFor = (q) => {
  const scale = q < 50 ? 5000 / q : 200 - 2 * q;
  return STD_LUMA.map((b) => Math.min(255, Math.max(1, Math.floor((b * scale + 50) / 100))));
};

/**
 * A JPEG's size, whether it is progressive, and the quality its luminance
 * table was made at (the standard table every common encoder scales).
 * `exact` is false when the table isn't a scaled standard one.
 */
export function jpegInfo(buffer) {
  const buf = Buffer.from(buffer);
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return { jpeg: false };
  const out = { jpeg: true, width: 0, height: 0, progressive: false, quality: null, exact: false };
  let luma = null;
  let i = 2;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = buf[i + 1];
    if (marker === 0xd8 || marker === 0x01 || marker === 0xff || (marker >= 0xd0 && marker <= 0xd7)) {
      i += marker === 0xff ? 1 : 2;
      continue;
    }
    const length = buf.readUInt16BE(i + 2);
    if (marker === 0xdb && !luma) {
      for (let j = i + 4; j < i + 2 + length && j < buf.length; ) {
        const precision = buf[j] >> 4;
        const id = buf[j] & 15;
        j++;
        const table = [];
        for (let k = 0; k < 64; k++, j += precision ? 2 : 1) table.push(precision ? buf.readUInt16BE(j) : buf[j]);
        if (id === 0) luma = table;
      }
    }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      out.height = buf.readUInt16BE(i + 5);
      out.width = buf.readUInt16BE(i + 7);
      out.progressive = marker === 0xc2 || marker === 0xc6 || marker === 0xca || marker === 0xce;
    }
    if (marker === 0xda) break;
    i += 2 + length;
  }
  if (luma) {
    const natural = new Array(64);
    ZIGZAG.forEach((at, k) => (natural[at] = luma[k]));
    let best = { quality: null, distance: Infinity };
    for (let q = 1; q <= 100; q++) {
      const table = lumaFor(q);
      const distance = table.reduce((sum, v, k) => sum + Math.abs(v - natural[k]), 0);
      if (distance < best.distance) best = { quality: q, distance };
    }
    out.quality = best.quality;
    out.exact = best.distance === 0;
  }
  return out;
}

/** Whether a strip was taken big, its 0.jpg 1920×1440: the hub keeps it and makes the wall's copy from it. */
export function isBigStrip(frames) {
  const info = jpegInfo(frames.get(STRIP.frames[0]) ?? Buffer.alloc(0));
  return info.width === STRIP.big.width && info.height === STRIP.big.height;
}

/** A strip's problems: covers/SLUG/0.jpg, 1.jpg and 2.jpg, 640×480 baseline JPEG at quality 58, no two alike. With `big`
 *  (a package's strip) it may be taken big instead, 1920×1440 at quality 90, the three one size. `frames` maps a name to
 *  its bytes. */
export function stripProblems(frames, where = 'covers/SLUG', { big = false } = {}) {
  const problems = [];
  const error = (text) => problems.push({ level: 'error', text: `${where}/${text}` });
  const seen = new Map();
  const spec = big && isBigStrip(frames) ? STRIP.big : STRIP;
  const size = (s) => `${s.width}×${s.height}`;
  const sizes = big ? `${size(STRIP.big)} or ${size(STRIP)}, the three one size` : size(STRIP);
  for (const name of STRIP.frames) {
    const data = frames.get(name);
    if (!data) {
      error(`${name} is missing: a strip is 0.jpg (the title or opening view), 1.jpg and 2.jpg (play)`);
      continue;
    }
    const info = jpegInfo(data);
    if (!info.jpeg) {
      error(`${name} is not a JPEG`);
      continue;
    }
    if (info.width !== spec.width || info.height !== spec.height) error(`${name} is ${info.width}×${info.height}: ${sizes}`);
    if (info.progressive) error(`${name} is a progressive JPEG: baseline`);
    if (info.quality !== spec.quality || !info.exact) error(`${name} is quality ${info.quality ?? '?'}${info.exact ? '' : ' or a table of its own'}: JPEG quality ${spec.quality}`);
    if (data.length < spec.small) problems.push({ level: 'warning', text: `${where}/${name} is ${(data.length / 1024).toFixed(1)} KB: very little in it, as in a blank, flat or loading screen` });
    const key = Buffer.from(data).toString('base64');
    if (seen.has(key)) error(`${name} is the same picture as ${seen.get(key)}: three different views`);
    else seen.set(key, name);
  }
  for (const name of frames.keys()) if (!STRIP.frames.includes(name)) problems.push({ level: 'warning', text: `${where}/${name} is not a frame: the hub ignores it` });
  return problems;
}

/* --- a game in a folder ------------------------------------------------------ */

const CLUTTER = /(^|\/)(node_modules|bower_components|\.git|\.svn|\.hg|\.idea|\.vscode|\.cache|__MACOSX|\.DS_Store|Thumbs\.db)(\/|$)/i;
const SECRET = /(^|\/)(\.env([-._ ~][^/]*)?|\.(aws|azure|docker|gnupg|kube|netlify|ssh|terraform|vercel)|\.npmrc|\.netrc|\.git-credentials|[^/]*\.(pem|key|p12|pfx|keystore|jks|ppk)|id_(rsa|dsa|ecdsa|ed25519)[^/]*|credentials\.json|client_secret[^/]*\.json|service[-_]account[^/]*\.json)(\/|$)/i;
const ROOT_REF = /\b(?:src|href|poster)\s*=\s*["']\/(?![/"'])[^"']*["']/gi;
const ROOT_IN_CODE = /["'`(]\/(?:assets|static|build|_app|src|js|css|img|images|audio|sounds|data)\//;

/** Every file in a folder, as posix paths relative to it. Links are not followed. */
export function filesIn(dir) {
  const out = [];
  const walk = (abs, rel) => {
    for (const entry of readdirSync(abs, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      const childAbs = path.join(abs, entry.name);
      if (entry.isSymbolicLink()) out.push({ rel: childRel, abs: childAbs, link: true, size: 0 });
      else if (entry.isDirectory()) walk(childAbs, childRel);
      else if (entry.isFile()) out.push({ rel: childRel, abs: childAbs, size: lstatSync(childAbs).size });
    }
  };
  walk(dir, '');
  return out;
}

/* --- a package --------------------------------------------------------------- */

/** One game: its page, its folder's files, and its strip when a package holds it. */
export function checkGame({ file, folder = null, coversDir = null, rel, library = null, parse = true }) {
  const problems = [];
  let checks = 0;
  const base = folder ? path.basename(folder) : path.basename(file).replace(/\.html?$/i, '');
  const { slug, version } = slugOf(base);
  if (!slug) problems.push({ level: 'error', text: `${rel}: the name makes no slug: letters, digits and hyphens` });
  else if (!/^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(base)) problems.push({ level: 'warning', text: `${rel}: name the file with letters, digits and hyphens (the wall calls it ${slug})` });

  let folderInfo = null;
  const waits = (size) => ({ level: 'warning', text: `${rel}: ${(size / MiB).toFixed(1)} MiB: a game over ${LIMITS.game / MiB} MiB waits for the owner's approval` });
  if (folder) {
    const files = filesIn(folder);
    folderInfo = { files: new Set(files.map((f) => f.rel)) };
    const total = files.reduce((n, f) => n + f.size, 0);
    checks += 3;
    if (files.length > LIMITS.folderFiles) problems.push({ level: 'error', text: `${rel}: ${files.length} files: at most ${LIMITS.folderFiles}` });
    if (total > LIMITS.game) problems.push(waits(total));
    for (const f of files) {
      if (f.link) problems.push({ level: 'error', text: `${rel}/${f.rel} is a link: put the file itself there` });
      else if (SECRET.test(f.rel)) problems.push({ level: 'error', text: `${rel}/${f.rel} looks like a key or login: never ship one` });
      else if (CLUTTER.test(f.rel)) problems.push({ level: 'error', text: `${rel}/${f.rel}: leave out ${f.rel.match(CLUTTER)[2]}` });
      else if (f.size > LIMITS.game) problems.push({ level: 'error', text: `${rel}/${f.rel} is ${(f.size / MiB).toFixed(1)} MiB: no file over ${LIMITS.game / MiB} MiB, as GitHub refuses it` });
      else if (/\.(m?js|css|html?)$/i.test(f.rel) && f.rel !== 'index.html') {
        const text = readFileSync(f.abs, 'utf8');
        problems.push(...codeProblems(text, `${rel}/${f.rel}`));
        const root = /\.html?$/i.test(f.rel) ? text.match(ROOT_REF) : text.match(ROOT_IN_CODE);
        if (root) problems.push({ level: 'error', text: `${rel}/${f.rel} loads ${root[0].trim()} from the site root: inside the hub that is the hub's, not the game's. Use a relative path` });
      }
    }
  } else {
    const size = lstatSync(file).size;
    checks++;
    if (size > LIMITS.game) problems.push(waits(size), { level: 'error', text: `${rel}: no file over ${LIMITS.game / MiB} MiB, as GitHub refuses it: a bigger game comes as a folder` });
  }

  const html = readFileSync(file, 'utf8');
  const result = checkPage(html, { folder: folderInfo, parse, where: folder ? `${rel}/index.html` : rel, minimumMoments: minimumMomentsForFile(file) });
  problems.push(...result.problems);
  checks += result.checks;
  if (folder) {
    const root = html.match(ROOT_REF);
    if (root) problems.push({ level: 'error', text: `${rel}/index.html loads ${root[0].trim()} from the site root: inside the hub that is the hub's, not the game's. Use a relative path` });
  }

  if (coversDir && slug) {
    const strip = path.join(coversDir, slug);
    checks++;
    if (!existsSync(strip)) problems.push({ level: 'error', text: `no screenshots: covers/${slug}/0.jpg, 1.jpg and 2.jpg` });
    else {
      // Regular files alone: a folder or a link beside the frames is no frame, and must not stop the check.
      const files = readdirSync(strip, { withFileTypes: true }).filter((entry) => !entry.name.startsWith('.') && entry.isFile());
      const frames = new Map(files.map((entry) => [entry.name, readFileSync(path.join(strip, entry.name))]));
      problems.push(...stripProblems(frames, `covers/${slug}`, { big: true }));
    }
  }

  if (library) problems.push(...libraryProblems({ slug, version, fields: result.fields }, library));
  return { path: rel, slug, version, name: result.fields.name, tagline: result.fields.tagline, fields: result.fields, problems, checks };
}

/** The games in a package's games/ folder: pages, and folders with an index.html. Anything else is reported. */
export function gamesIn(dir) {
  const games = [];
  const problems = [];
  const gamesDir = path.join(dir, 'games');
  for (const entry of readdirSync(gamesDir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (entry.name.startsWith('.') || entry.name.startsWith('_')) continue;
    const abs = path.join(gamesDir, entry.name);
    if (entry.isFile() && /\.html?$/i.test(entry.name)) games.push({ file: abs, rel: `games/${entry.name}` });
    else if (entry.isDirectory() && existsSync(path.join(abs, 'index.html'))) games.push({ file: path.join(abs, 'index.html'), folder: abs, rel: `games/${entry.name}` });
    else problems.push({ level: 'warning', text: `games/${entry.name}${entry.isDirectory() ? '/' : ''} is not a game: a package's games/ holds pages and folders with an index.html` });
  }
  return { games, problems };
}

/** Check a package folder, a game folder or a page. */
export function checkTarget(target, { library = null, parse = true } = {}) {
  const abs = path.resolve(target);
  const stats = lstatSync(abs);
  const packageProblems = [];
  let games = [];
  let coversDir = null;
  if (stats.isFile()) games = [{ file: abs, rel: path.basename(abs) }];
  else if (existsSync(path.join(abs, 'games'))) {
    const found = gamesIn(abs);
    games = found.games;
    packageProblems.push(...found.problems);
    coversDir = path.join(abs, 'covers');
    if (!games.length) packageProblems.push({ level: 'error', text: 'games/ holds no game' });
    for (const name of readdirSync(abs)) {
      if (!['games', 'covers'].includes(name) && !name.startsWith('.')) packageProblems.push({ level: 'warning', text: `${name} is not part of a package: only games/ and covers/ are imported` });
    }
  } else if (existsSync(path.join(abs, 'index.html'))) games = [{ file: path.join(abs, 'index.html'), folder: abs, rel: path.basename(abs) }];
  else throw new Error(`${target} is not a package (a folder with games/), a game folder or a page`);

  const results = games.map((game) => checkGame({ ...game, coversDir, library, parse }));
  const slugs = new Map();
  for (const result of results) {
    if (slugs.has(result.slug)) packageProblems.push({ level: 'error', text: `${result.path} and ${slugs.get(result.slug)} are both ${result.slug} on the wall: name them apart` });
    else slugs.set(result.slug, result.path);
  }
  if (coversDir && existsSync(coversDir)) {
    for (const name of readdirSync(coversDir)) {
      if (!name.startsWith('.') && !slugs.has(name)) packageProblems.push({ level: 'warning', text: `covers/${name} belongs to no game in games/ (the screenshots of games/NAME go in covers/ under its slug)` });
    }
  }
  const failed = results.filter((r) => r.problems.some((p) => p.level === 'error')).length + (packageProblems.some((p) => p.level === 'error') ? 1 : 0);
  return { version: VERSION, target, screenshots: Boolean(coversDir), games: results, problems: packageProblems, ok: failed === 0 };
}

/* --- the games already on the wall ------------------------------------------- */

const spelling = (s) => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const nameKey = (s) => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** What the wall already holds, for comparing a game with it: from games.json's games. */
export function indexLibrary(games) {
  const index = { slugs: new Map(), names: new Map(), sources: new Map(), series: new Map(), models: new Map(), harnesses: new Map() };
  const add = (map, value) => {
    if (typeof value !== 'string' || !value.trim()) return;
    const key = spelling(value);
    if (!map.has(key)) map.set(key, new Map());
    const spellings = map.get(key);
    spellings.set(value, (spellings.get(value) ?? 0) + 1);
  };
  for (const game of games) {
    index.slugs.set(game.slug, game);
    index.names.set(nameKey(game.plainName ?? game.name), game);
    if (game.source) {
      const series = game.series || game.source;
      if (!index.sources.has(game.source)) index.sources.set(game.source, new Map());
      const bySeries = index.sources.get(game.source);
      bySeries.set(series, (bySeries.get(series) ?? 0) + 1);
    }
    add(index.series, game.series);
    add(index.models, game.model);
    add(index.harnesses, game.harness);
  }
  index.sourceKeys = new Map();
  for (const source of index.sources.keys()) {
    const key = spelling(source);
    if (!index.sourceKeys.has(key)) index.sourceKeys.set(key, []);
    index.sourceKeys.get(key).push(source);
  }
  return index;
}

const mostOf = (counts) => [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];

/** A game against the wall: its slug free, its name its own, and its source, series, model and harness spelled as the wall spells them. */
export function libraryProblems({ slug, version, fields }, index) {
  const problems = [];
  const existing = index.slugs.get(slug);
  if (existing && !version) problems.push({ level: 'error', text: `the wall already has ${slug} (${existing.name}): choose another file name` });
  else if (existing) problems.push({ level: 'note', text: `${slug} is on the wall as ${existing.name}: this is its build ${version}` });
  const sameName = fields.name && index.names.get(nameKey(fields.name));
  if (sameName && sameName.slug !== slug) {
    // The wall tells namesakes apart in brackets: the model and effort, else the subtitle, else a nameTag (scripts/lib/names.mjs).
    const madeBy = [String(fields.model ?? '').replace(/^Claude\s+/i, ''), fields.effort].filter(Boolean).join(' ');
    problems.push({ level: 'warning', text: `the wall already shows a game called ${quoted(fields.name)} (${sameName.slug}): this one would show as ${quoted(`${fields.name} (${madeBy || 'its subtitle'})`)}, and a "nameTag" in data/overrides.json can choose other words` });
  }

  if (fields.source) {
    const exact = index.sources.get(fields.source);
    const sameKey = (index.sourceKeys.get(spelling(fields.source)) || []).filter((s) => s !== fields.source);
    if (!exact && sameKey.length) problems.push({ level: 'error', text: `hub:source is spelled ${quoted(sameKey[0])} on the wall` });
    const series = fields.series || fields.source;
    const known = exact || (sameKey.length && index.sources.get(sameKey[0]));
    if (known) {
      const theirs = mostOf(known);
      if (spelling(theirs) !== spelling(series)) problems.push({ level: 'error', text: theirs === (exact ? fields.source : sameKey[0]) ? `the wall files ${fields.source} under no series of its own: leave hub:series out` : `the wall files ${fields.source} under the series ${quoted(theirs)}: hub:series is ${quoted(theirs)}` });
      else if (theirs !== series && fields.series) problems.push({ level: 'error', text: `hub:series is spelled ${quoted(theirs)} on the wall` });
    } else if (fields.series) {
      const spellings = index.series.get(spelling(fields.series));
      if (spellings && !spellings.has(fields.series)) problems.push({ level: 'error', text: `hub:series is spelled ${quoted(mostOf(spellings))} on the wall` });
    }
  }
  for (const [field, map, tag] of [['model', index.models, 'hub:model'], ['harness', index.harnesses, 'hub:harness']]) {
    const value = fields[field];
    const spellings = value && map.get(spelling(value));
    if (spellings && !spellings.has(value)) problems.push({ level: 'warning', text: `${tag} is spelled ${quoted(mostOf(spellings))} on the wall` });
  }
  return problems;
}

/** The wall's games: from a games.json file, or the live catalogue. Null, with why, when they can't be had. */
export async function loadLibrary({ offline = false, file = null } = {}) {
  if (offline) return { index: null, note: 'not compared with the wall (--offline)' };
  try {
    const manifest = file ? JSON.parse(readFileSync(file, 'utf8')) : await (await fetch(LIBRARY_URL, { signal: AbortSignal.timeout(30000) })).json();
    if (!Array.isArray(manifest?.games)) throw new Error('no games in it');
    return { index: indexLibrary(manifest.games), note: `compared with the ${manifest.games.length} games on the wall` };
  } catch (error) {
    return { index: null, note: `not compared with the wall: ${file ?? LIBRARY_URL} could not be read (${error.message})` };
  }
}

/* --- the command ------------------------------------------------------------- */

function print(report, note) {
  const mark = { error: '✗', warning: '!', note: '·' };
  const out = [`\nAI Hub Catalogue v${VERSION} · ${report.target}`, `  ${note}`, ''];
  for (const p of report.problems) out.push(`  ${mark[p.level]} ${p.text}`);
  if (report.problems.length) out.push('');
  for (const game of report.games) {
    const errors = game.problems.filter((p) => p.level === 'error').length;
    out.push(`${errors ? '✗' : '✓'} ${game.path}  →  ${game.slug || '?'}${game.name ? `  "${game.name}${game.tagline ? ` — ${game.tagline}` : ''}"` : ''}`);
    for (const p of game.problems) out.push(`    ${mark[p.level]} ${p.text}`);
    out.push(`    ${game.checks} checks${errors ? `, ${errors} failed` : ''}`, '');
  }
  if (!report.screenshots) out.push('  Screenshots not checked: give the package folder (games/ and covers/) to check them.', '');
  const failed = report.games.filter((g) => g.problems.some((p) => p.level === 'error')).length;
  const total = report.games.length;
  out.push(report.ok ? `All ${total} game${total === 1 ? '' : 's'} pass. Look at every !.` : `${failed} of ${total} game${total === 1 ? '' : 's'} fail${failed === 1 ? 's' : ''}${report.problems.some((p) => p.level === 'error') ? ', and the package has problems' : ''}. Fix every ✗, and look at every !.`);
  console.log(out.join('\n') + '\n');
}

async function main(argv) {
  const flags = new Set(argv.filter((a) => a.startsWith('--')));
  const at = argv.indexOf('--library');
  const file = at === -1 ? null : argv[at + 1];
  const targets = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--library');
  if (targets.length !== 1 || flags.has('--help')) {
    console.log('Usage: node catalogue-check.mjs PACKAGE|GAME.html|FOLDER [--offline] [--library games.json] [--json]');
    return targets.length === 1 ? 0 : 1;
  }
  const { index, note } = await loadLibrary({ offline: flags.has('--offline'), file });
  let report;
  try {
    report = checkTarget(targets[0], { library: index });
  } catch (error) {
    console.error(error.message);
    return 1;
  }
  if (flags.has('--json')) console.log(JSON.stringify({ ...report, library: note }, null, 2));
  else print(report, note);
  return report.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!vm.SourceTextModule) {
    // Parsing a module script needs Node's flag; run again with it.
    const again = spawnSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', ...process.argv.slice(1)], { stdio: 'inherit' });
    process.exit(again.status ?? 1);
  }
  process.exit(await main(process.argv.slice(2)));
}
