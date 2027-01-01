// Riftlight's 52in1 head (scripts/hub/riftlight.mjs, written by build:single): the tags pass the
// hub's own checker, and each one says what the game does: the controls are its bindings, the
// DualSense extras are the ones its code uses, and couch co-op is a way to play on one device,
// never a session's (docs/game/hub.md *What the head says*).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkPage, DUALSENSE, opensWithKeys, readMultiplayer, TAGS as WALL_TAGS } from '../../../scripts/hub/catalogue-check.mjs';
import { hubHead, hubPage, readHead } from '../../../scripts/hub/head.mjs';
import { CATALOGUE, riftlightTags } from '../../../scripts/hub/riftlight.mjs';
import { headSession, TOUCHPAD_KEYS, VOICE_KEYS } from '../../engine';
import { COOP } from '../game/coop';
import { KEYS, MOUSE } from '../game/controls';
import { newProfile, newSave, PROGRESS_KEYS, SaveStore, SLOT_COUNT } from '../game/save';
import { SETTINGS_KEY } from '../game/settings';
import { RIFTLIGHT_OPTIONS } from '../index';
import { riftlightLines } from '../lang';
import { trialTags } from '../trials/words';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const { tags, session, challenges } = riftlightTags({ model: 'Claude Opus 5.6', effort: 'max', saves: PROGRESS_KEYS, challenges: trialTags() });
/** The page's head as build:single writes it, on a page with no game code but the hub settings it reads and the storage keys it writes. */
const page = hubPage(
  `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n</head>\n<body><script type="module">window.AIHubSettings?.addEventListener("change", () => {});\n${readFileSync(join(root, 'src/riftlight/game/save.ts'), 'utf8')}</script></body>\n</html>\n`,
  hubHead({
    client: true,
    title: `${CATALOGUE.name} — ${CATALOGUE.tagline}`,
    description: CATALOGUE.description,
    themeColor: CATALOGUE.themeColor,
    icon: `data:image/svg+xml;base64,${readFileSync(join(root, 'public/favicon.svg')).toString('base64')}`,
    tags,
    session,
    challenges,
    lines: riftlightLines(),
  }),
  'en',
);
const head = readHead(page);
const one = (name: string) => head.one(name) ?? '';

describe('Riftlight’s 52in1 head', () => {
  it('passes the hub’s checker with nothing to say', () => {
    expect(checkPage(page).problems).toEqual([]);
  });

  it('has every tag of the wall’s that fits, its inputs and its ways to play together among them', () => {
    const own = one('hub:tags').split(', ');
    expect(own.filter((x) => !WALL_TAGS.includes(x))).toEqual([]);
    expect(own).toEqual(expect.arrayContaining(['pixel art', 'isometric', 'action-rpg', 'loot', 'touch', 'gamepad']));
    // the together ones say what hub:multiplayer does
    const ways = one('hub:multiplayer');
    expect(own.filter((x) => ['co-op', 'versus', 'race'].includes(x)).sort()).toEqual([...(ways.includes('co-op') ? ['co-op'] : []), ...(ways.includes('versus') ? ['versus'] : []), ...(ways.includes('ghost') ? ['race'] : [])].sort());
  });

  it('the card before a round has a row for each control, keys first', () => {
    const rows = one('hub:session-howto').split('; ');
    expect(rows.length).toBeGreaterThan(2);
    for (const row of rows) expect(opensWithKeys(row), row).toBe(true);
    expect(one('hub:session-howto').length).toBeLessThanOrEqual(80);
  });

  it('names the keys the game binds, then a pad or touch, then couch co-op’s pads', () => {
    const controls = one('hub:controls').split('; ');
    // each keycap the head names, as the game's codes (game/controls.ts)
    const NAMED: Record<string, readonly string[]> = { WASD: ['KeyW', 'KeyA', 'KeyS', 'KeyD'], click: [MOUSE.left[0]], 'right click': [MOUSE.right[0]], Space: ['Space'], Tab: ['Tab'], Esc: ['Escape'] };
    const codesOf = (key: string): readonly string[] | undefined => {
      if (/^[A-Z]$/.test(key)) return [`Key${key}`];
      if (/^\d$/.test(key)) return [`Digit${key}`];
      const digits = /^(\d)–(\d)$/.exec(key);
      if (digits) return Array.from({ length: Number(digits[2]) - Number(digits[1]) + 1 }, (_, i) => `Digit${Number(digits[1]) + i}`);
      return NAMED[key];
    };
    // what each action is bound to
    const BOUND: Record<string, readonly string[]> = {
      move: [...KEYS.up, ...KEYS.down, ...KEYS.left, ...KEYS.right],
      attack: [MOUSE.left[0], ...KEYS.attack],
      skills: [MOUSE.right[0], ...KEYS.skill.flat()],
      dodge: KEYS.dodge,
      interact: KEYS.interact,
      'the map': KEYS.map,
      pause: KEYS.pause,
      heal: KEYS.flask,
    };
    const wrong = (rows: readonly string[]) =>
      rows.filter((c) => {
        const m = /^(.+?) (?:to|for) (.+)$/.exec(c);
        const codes = m?.[1]!.split(' or ').map(codesOf);
        const bound = BOUND[m?.[2] ?? ''];
        return !codes || !bound || codes.some((k) => !k || k.some((code) => !bound.includes(code)));
      });
    const keyed = controls.filter((c) => !c.startsWith('gamepad'));
    expect(controls.slice(keyed.length)).toEqual(['gamepad or touch to play', 'gamepads for players 2–4']);
    expect(wrong(keyed)).toEqual([]);
    // the card before a round is all its player is told (no guide speaks in one): what saves a hero is on it
    for (const word of ['co-op', 'versus', 'ghost', 'parallel', 'moments']) {
      const rows = one(`hub:session-howto-${word}`).split('; ');
      expect(wrong(rows), word).toEqual([]);
      expect(rows.map((row) => row.replace(/^.+? (?:to|for) /, '')), word).toEqual(expect.arrayContaining(['attack', 'dodge', 'heal']));
    }
  });

  it('names the DualSense extras its code uses, and no others', () => {
    const code = (dir: string): string =>
      readdirSync(dir, { withFileTypes: true })
        .map((e) => (e.isDirectory() ? code(join(dir, e.name)) : e.name.endsWith('.ts') && !e.name.includes('.test.') ? readFileSync(join(dir, e.name), 'utf8') : ''))
        .join('\n');
    const src = code(join(root, 'src/riftlight'));
    const uses: Record<string, boolean> = {
      'light bar': /\bdualsense\.light\(/.test(src),
      // R2's latch (game/padFeel.ts `LATCH`): pushed on R2, the interact button, and the shell asks for it every frame
      'adaptive triggers': /\bdualsense\.trigger\('right', LATCH\)/.test(src) && /\bthis\.feel\.latch\(/.test(src) && (KEYS.interact as readonly string[]).includes('PadRT'),
      haptics: /\binput\.rumble\(/.test(src),
      motion: RIFTLIGHT_OPTIONS.settings?.motion === true && /\bmotionTurn\b/.test(src),
      // its gestures, not only its press (which a browser reports as a button with 52in1's touchpad off): the game reads them, and a binding uses one
      touchpad: /\binput\.touchpad = true\b/.test(src) && Object.values(TOUCHPAD_KEYS).some((code) => (Object.values(KEYS).flat(2) as string[]).includes(code)),
      speaker: /\bbus: 'speaker'/.test(src),
      // its shouts: the voice feature on (the settings' Microphone row), the game listening (`input.voice` set to more than false), and a binding of the shout
      microphone: RIFTLIGHT_OPTIONS.settings?.voice === true && /\binput\.voice = (?!false\b)/.test(src) && (Object.values(KEYS).flat(2) as string[]).includes(VOICE_KEYS.shout),
    };
    expect(one('hub:dualsense')).toBe(DUALSENSE.filter((x) => uses[x]).join(', '));
    expect(one('hub:dualsense')).toBe('light bar, adaptive triggers, haptics, motion, touchpad, speaker, microphone');
  });

  it('names the storage of the player’s progress, and nothing of the device’s', () => {
    const names = one('hub:saves').split(', ');
    const named = (key: string) => names.some((n) => (n.endsWith('*') ? key.startsWith(n.slice(0, -1)) : n === key));
    // a run in every slot, what outlives a run, and the settings: where each really goes
    const kept = new Map<string, string>();
    const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
    const store = new SaveStore(storage);
    for (let slot = 0; slot < SLOT_COUNT; slot++) expect(store.save(slot, newSave(1))).toBe(true);
    expect(store.saveProfile({ ...newProfile(), codex: ['embers'] })).toBe(true);
    expect([...kept.keys()].filter((k) => !named(k))).toEqual([]);
    expect(kept.size).toBe(SLOT_COUNT + 1);
    for (const n of names) expect(n).toMatch(/^riftlight:/);
    for (const k of [SETTINGS_KEY, 'pixel-engine:settings:riftlight', 'pixel-engine:audio:riftlight']) expect(named(k), k).toBe(false);
  });

  it('says when play begins', () => {
    expect(one('hub:play-start')).toBe('1');
  });

  it('offers couch co-op on one device, and only the online modes to a session', () => {
    const ways = readMultiplayer(one('hub:multiplayer')).modes.map((m) => `${m.key} ${m.seats.join('-')}`);
    // couch co-op as the game seats it (game/coop.ts): player 1 and a guest at the fewest, `COOP.seats` at the most
    const couch = `same-screen co-op 2-${COOP.seats}`;
    expect(ways).toEqual(['shared-world co-op 1-4', 'shared-world versus 2-4', 'ghost 1-4', 'parallel 1-4', 'moments 1-4', couch]);
    expect([one('hub:players'), one('hub:session-players'), one('hub:session-mode')]).toEqual(['1-4', '1-4', 'shared-world']);
    // what the page joins a session with (src/main.ts): the online four, never the couch
    expect(headSession((name) => head.one(name) ?? null)).toEqual({ modes: ['shared-world', 'ghost', 'parallel', 'moments'], seats: [1, 4] });
    // a card for each online mode, none for the couch
    const cards = Object.keys(session).filter((k) => /^hub:session-(goal|howto)-/.test(k));
    expect(cards.map((k) => k.replace(/^hub:session-(goal|howto)-/, '')).filter((w, i, all) => all.indexOf(w) === i)).toEqual(['co-op', 'versus', 'ghost', 'parallel', 'moments']);
    for (const k of ['hub:session-howto', ...cards.filter((k) => k.includes('howto'))]) expect(one(k).length, k).toBeLessThanOrEqual(80);
  });
});
