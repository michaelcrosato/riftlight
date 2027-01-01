import { afterEach, describe, expect, it } from 'vitest';
import { strays as straysIn } from '../../../scripts/lang-strays.mjs';
import { Lang, textWidthPx } from '../../engine';
import { ACTOR_BASE } from '../combat/tuning';
import { describeMod, flat, inc, StatSheet } from '../core/mods';
import { Rng } from '../core/rng';
import { DAMAGE_COLORS } from '../core/types';
import type { MechanicInfo, WorldLoot } from '../game/ports';
import { controlLabel } from '../game/controls';
import { type Recap, RecapTracker, recapTip } from '../game/recap';
import { installLanguage, lang, riftlightLines, t } from '../lang';
import { bossHint, bossNameShown } from '../lang/monsters';
import { riftlightTranslations } from '../lang/translations';
import { skillNumbers, starterSockets } from '../loot/sockets';
import { DESIGNED_BOSSES } from '../monsters/bosses/designed';
import { WAYS } from '../trials/ways';
import { HERO_BASE_STATS, starterWeapon } from '../wire/progression';
import { miniCovers, miniWidth, type UiCanvas } from './kit';
import { CharacterSheet, Codex, DeathRecap, dialogue, LootWindow, SHEET_PAGES, SHEET_STATS, sourceLabel, talkPlace } from './panels';

// The panels' words are lines (docs/game/lang.md): drawn under the test language en-XA, every word
// they write themselves is bracketed; what they are handed (a monster's name, a mod, a mechanic)
// comes in the player's language from its own area.

const english = () => installLanguage(new Lang(riftlightLines()));
afterEach(english);

/** A canvas that keeps the text drawn on it (text, mini, buttons). */
function recorder(w = 480, h = 270): { ui: UiCanvas; drawn: string[] } {
  const drawn: string[] = [];
  const keep = (s: string) => (drawn.push(s), textWidthPx(s));
  const ui = {
    w,
    h,
    device: 'keyboard',
    padStyle: 'playstation',
    pointer: { x: -1, y: -1, down: false, used: false },
    measure: (s: string, scale = 1) => textWidthPx(s, scale),
    hover: () => false,
    text: (_x: number, _y: number, s: string) => keep(s),
    mini: (_x: number, _y: number, s: string) => keep(s),
    button: (r: unknown, label: string) => (keep(label), r),
    prompt: (_x: number, _y: number, _a: string, label: string) => keep(label),
    glyphWidth: () => 7,
    rect: () => {},
    outline: () => {},
    bar: () => {},
    panel: () => {},
    sprite: () => {},
  };
  return { ui: ui as unknown as UiCanvas, drawn };
}

/** Text drawn that isn't a line under en-XA (scripts/lang-strays.mjs: the audit's test). */
function strays(drawn: readonly string[]): string[] {
  return drawn.filter((s) => straysIn(s, riftlightLines().names).length);
}

/** Text cut to fit (`clip` ends it with a `.` where under en-XA a line ends with `]`). */
const cut = (drawn: readonly string[]) => drawn.filter((s) => /[^\].0-9]\.$/.test(s) && s.startsWith('['));

type Box = { x: number; y: number; w: number; h: number };
const meets = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** A recorder that also keeps where each word and each filled box stands. */
function placed(w: number, h: number) {
  const { ui } = recorder(w, h);
  const words: (Box & { s: string })[] = [];
  const fills: (Box & { color: string })[] = [];
  const note = (x: number, y: number, s: string, width: number, height: number, align = 'left') => (words.push({ x: align === 'right' ? x - width : align === 'center' ? Math.round(x - width / 2) : x, y, w: width, h: height, s }), width);
  Object.assign(ui, {
    rect: (x: number, y: number, bw: number, bh: number, color: string) => void fills.push({ x, y, w: bw, h: bh, color }),
    text: (x: number, y: number, s: string, o: { align?: string; scale?: number } = {}) => note(x, y, s, textWidthPx(s, o.scale), 7 * (o.scale ?? 1), o.align),
    mini: (x: number, y: number, s: string, _c: string, align?: string) => note(x, y, s, miniWidth(s), miniCovers(s) ? 5 : 7, align),
    button: (r: Box, label: string) => (note(r.x + r.w / 2, r.y + r.h / 2 - 4, label, textWidthPx(label), 7, 'center'), r),
  });
  return { ui, words, fills, rows: () => words.map((x) => x.s) };
}

/** Is `text` among the drawn rows from its first letter to its last, wherever it wraps (a word longer than a row breaks in two)? */
const whole = (drawn: readonly string[], text: string) => drawn.join('').replaceAll(' ', '').includes(text.replaceAll(' ', ''));

const RECT = (w: number, h: number) => ({ x: 10, y: 10, w, h });

describe('the panels in any language', () => {
  it('the character sheet: a label line per stat, every source of a bonus named by a line', () => {
    const lines = riftlightLines().lines;
    for (const stat of SHEET_STATS) expect(lines[`panel.character.stat.${stat.replace(/\./g, '_')}`], stat).toBeTypeOf('string');
    expect(sourceLabel('tree')).toBe('Passive tree');
    expect(sourceLabel('item:ring2')).toBe('Ring 2');
    expect(sourceLabel('item:tail')).toBe('Gear');
    expect(sourceLabel('mechanic:mire:haste')).toBe('Rift mechanic');
    expect(sourceLabel('e2e')).toBe('Other');
  });

  it('under en-XA every word the panels write is a line (wide and on a phone)', () => {
    installLanguage(new Lang(riftlightLines(), {}, { code: 'en-XA' }));
    lang().controlLabel = (a) => controlLabel(a, 'keyboard');
    const outside = new Set<string>();
    const sheet = new StatSheet({ life: 120, mana: 40, 'move.speed': 4.2, 'crit.chance': 0.05 });
    const mod = flat('life', 25);
    sheet.set('item:helm', [mod]);
    sheet.set('mechanic:mire', [flat('life', 3)]);
    outside.add(describeMod(mod)).add(describeMod(flat('life', 3)));
    const mechanic: MechanicInfo = { id: 'mire', name: '[Míré]', description: '[Múd slóws.]', bypass: '[Wálk áróúñd.]', exploit: '[Dásh.]' } as MechanicInfo;
    const recap: Recap = {
      byType: { physical: 40, fire: 120, cold: 0, lightning: 3, chaos: 0 },
      total: 163,
      hits: 9,
      sources: [{ name: '[Çíñdér Hóúñd]', total: 140, hits: 6 }],
      killer: '[Çíñdér Hóúñd]',
      killingBlow: { total: 52, type: 'fire', crit: true },
      last: { seconds: 5, total: 110, causes: [{ label: '[Çíñdér Hóúñd: blást]', type: 'fire', total: 80 }, { label: '[Thórñs]', type: 'physical', total: 30 }] },
      tips: [{ id: 'death.tip.blow', values: { share: { share: 0.6 } } }, { id: 'death.tip.resist', values: { type: { type: 'fire' }, share: { share: 0.7 }, resist: { share: 0.1 }, cap: { share: 0.75 } } }, { id: 'death.tip.flask', values: { count: 2 } }],
      hint: { boss: '[Vórgáth]', hint: '[Lúré ít.]' },
    };
    const loot = [{ label: '[Íróñ Swórd]', color: 'white' }] as unknown as WorldLoot[];
    for (const [w, h] of [
      [480, 270],
      [124, 260],
    ] as const) {
      const { ui, drawn } = recorder(w, h);
      const fit = <P extends { fit(w: number, h: number): void; size: { w: number; h: number } }>(p: P) => (p.fit(w - 8, h - 30), RECT(p.size.w, p.size.h));
      const character = new CharacterSheet(() => sheet, () => '[Lévél 3]');
      for (const page of SHEET_PAGES) {
        for (let i = 0; i < page.stats.length; i++) {
          character.draw(ui, fit(character));
          character.input({ kind: 'nav', dir: 'down' });
        }
        character.input({ kind: 'tab', dir: 1 }); // the next page
      }
      expect(SHEET_PAGES.flatMap((p) => p.stats).sort(), 'every stat on a page').toEqual([...SHEET_STATS].sort());
      const codex = new Codex(() => [mechanic, { ...mechanic, id: 'gale' }], () => ['mire']);
      codex.draw(ui, fit(codex));
      codex.input({ kind: 'nav', dir: 'down' });
      codex.draw(ui, fit(codex));
      if (codex.narrow) {
        codex.input({ kind: 'confirm' });
        codex.draw(ui, fit(codex));
      }
      for (const r of [recap, { ...recap, killer: null, killingBlow: null, sources: [], last: { seconds: 5, total: 0, causes: [] }, tips: [], hint: null }]) {
        const death = new DeathRecap(r, { xp: 1200, gold: 45 } as never, '[Déptħ 3]', () => {});
        death.draw(ui, fit(death));
        death.input({ kind: 'tab', dir: 1 }); // its tables
        death.draw(ui, fit(death));
      }
      for (const items of [loot, Array.from({ length: 9 }, () => loot[0]!), []]) {
        const window = new LootWindow(() => items, () => ['[Çléáréd] · [12 kíllś]'], () => true, () => {}, { room: () => ({ bag: false, stash: true }), send: () => true });
        window.draw(ui, fit(window));
      }
      dialogue(ui, talkPlace(ui, 'town.npc.brann.talk.1', [{ ...RECT(200, 100), y: 60 }])); // room above the panel: one wide box
      const titles = [character, codex, new DeathRecap(recap, { xp: 0, gold: 0 } as never, '', () => {}), new LootWindow(() => [], () => [], () => true, () => {})].map((p) => p.title);
      const tips = recap.tips.map(recapTip); // (a wrapped tip's row may end with one of its sentences)
      const told = tips.filter((tip) => drawn.some((s) => s.length > 9 && tip.startsWith(s)));
      expect(told, 'what matters most is told').toContain(tips[0]);
      for (const tip of told) expect(whole(drawn, tip), `told whole: ${tip}`).toBe(true);
      expect(strays([...drawn, ...titles].filter((s) => !outside.has(s))), `${w}x${h}`).toEqual([]);
      // the wide panels make room for a longer language; a phone's sheet shortens its labels (the last resort)
      if (w > 300) expect(cut(drawn.filter((s) => !tips.some((tip) => tip.includes(s)))), 'cut to fit').toEqual([]);
      expect(drawn.length).toBeGreaterThan(40);
    }
  });

  it('numbers in the panels are the language’s; a count picks its plural form', () => {
    expect(t('panel.loot.more', { count: 1 })).toBe('+1 more');
    expect(t('panel.death.lost', { xp: 12500, gold: 3 })).toBe('Lost 12,500 XP and 3 gold');
    installLanguage(new Lang(riftlightLines(), { de: { by: 'test', lines: { 'panel.death.lost': '{xp} EP und {gold} Gold verloren' } } }, { code: 'de' }));
    expect(t('panel.death.lost', { xp: 12500, gold: 3 })).toBe('12.500 EP und 3 Gold verloren');
    const { ui, drawn } = recorder();
    const stats = new StatSheet({ 'move.speed': 4.25 });
    stats.set('item:weapon', [flat('weapon.crit', 0.12)]);
    const sheet = new CharacterSheet(() => stats, () => '');
    sheet.draw(ui, RECT(330, 176));
    expect(drawn).toContain(`${lang().formatNumber(4.3, { minimumFractionDigits: 1 })} m/s`);
    expect(drawn).toContain('12\u00a0%'); // German puts a no-break space before %
  });

  it('the character sheet reads what combat does: the crit chance from the weapon’s base, evasion, block and chaos resistance, and the main skill’s damage a second first', () => {
    const stats = new StatSheet({ ...ACTOR_BASE, ...HERO_BASE_STATS });
    stats.set('starter', starterWeapon());
    stats.set('item:offhand', [flat('evasion', 120), flat('block.chance', 0.24), flat('res.chaos', 0.11)]);
    stats.set('tree', [inc('crit.chance', 1)]);
    const bar = starterSockets(new Rng(1));
    const main = skillNumbers(bar[0]!, stats)!;
    const character = new CharacterSheet(() => stats, () => '', () => bar[0]!);
    const page = (n: number) => {
      const { ui, drawn } = recorder();
      character.page = n;
      character.draw(ui, RECT(character.size.w, character.size.h));
      return drawn;
    };
    const [offence, defence, resistances] = [page(0), page(1), page(2)];
    // each label with its value after it, as drawn
    const value = (drawn: string[], label: string) => drawn[drawn.indexOf(label) + 1];
    expect(offence.indexOf('Damage a second'), 'the first row').toBeLessThan(offence.indexOf('Attack damage'));
    expect(value(offence, 'Damage a second')).toBe(main.dps.toFixed(1));
    expect(offence.join(' '), 'explained by the skill it is').toContain(`${main.name} lv1`);
    expect(value(offence, 'Crit chance'), 'the starter sword’s 5%, doubled').toBe('10%');
    expect([value(defence, 'Evasion'), value(defence, 'Block chance')]).toEqual(['120', '24%']);
    expect(value(resistances, 'Chaos res')).toBe('11%');
    // the crit row says where it comes from: the weapon, the tree
    character.page = 0;
    for (let i = 0; i < 4; i++) character.input({ kind: 'nav', dir: 'down' });
    expect(page(0).join(' ')).toMatch(/Starter weapon.*Passive tree/);
  });

  it('the loot window on a phone breaks its lines between their parts, and never leaves a level’s number alone on a row', () => {
    const window = new LootWindow(() => [], () => ['I · Embers cleared in 0:13', '38 kills · +4,105 XP · +91 gold'], () => true, () => {});
    const { ui, drawn } = recorder(130, 282);
    window.fit(122, 250);
    window.draw(ui, RECT(window.size.w, window.size.h));
    expect(drawn.slice(0, 4)).toEqual(['I · Embers cleared', 'in 0:13', '38 kills', '+4,105 XP']);
  });

  it('the loot window shows the rows it holds: none under its buttons, however long the words over them or many the things', () => {
    for (const code of ['en', 'en-XA'] as const) {
      installLanguage(new Lang(riftlightLines(), {}, { code }));
      for (const [w, h, tap] of [[118, 236, 15], [132, 222, 18], [300, 170, 22], [400, 240, 0]] as const) {
        for (const many of [1, 3, 5, 9]) {
          const items = Array.from({ length: many }, (_, i) => ({ id: i, label: `Thing ${i}`, color: 'white' }) as unknown as WorldLoot);
          const window = new LootWindow(() => items, () => [t('loot_window.cleared', { level: 'XII · Collapse', time: '12:34' }), t('loot_window.summary', { kills: t('loot_window.kills', { count: 105 }), xp: t('loot_window.xp', { count: 123456 }), gold: t('loot_window.gold', { count: 12345 }) })], () => false, () => {});
          window.fit(w, h, tap);
          window.activate('takeAll'); // the bag is full: the longest words
          window.fit(w, h, tap);
          window.draw(recorder(w, h).ui, { x: 0, y: 0, ...window.size });
          const { rects } = window as unknown as { rects: { y: number; h: number }[] };
          const [rows, buttons] = [rects.slice(0, -2), rects.slice(-2)];
          const where = `${code}, ${w}×${h}, a tap ${tap}, ${many} things: ${JSON.stringify([rows, buttons])}`;
          expect(rows.length, where).toBeGreaterThan(0);
          const more = many > rows.length ? 7 : 0; // "+3 more" under them
          expect(Math.max(...rows.map((r) => r.y + r.h)) + more, where).toBeLessThanOrEqual(Math.min(...buttons.map((b) => b.y)));
        }
      }
    }
  });

  it('the death recap’s tables say what their numbers are: damage, and in how many hits', () => {
    const recap = { byType: { physical: 0, fire: 170, cold: 0, lightning: 0, chaos: 0 }, total: 170, hits: 22, sources: [{ name: 'Ember Imp', total: 169, hits: 21 }, { name: 'Brute', total: 1, hits: 1 }], killer: null, killingBlow: null, last: { seconds: 5, total: 0, causes: [] }, tips: [], hint: null } satisfies Recap;
    const death = new DeathRecap(recap, { xp: 0, gold: 0 } as never, '', () => {});
    death.input({ kind: 'tab', dir: 1 });
    const { ui, drawn } = recorder();
    death.draw(ui, RECT(300, 170));
    expect(drawn).toEqual(expect.arrayContaining(['169 in 21 hits', '1 in 1 hit']));
  });

  it('the death recap’s last seconds: each cause its bar against the worst, clear of every word, on a TV and on a phone, however deep the rift', () => {
    const causes = [{ label: 'Hasted Cinder Hound: ground', type: 'fire' as const, total: 124337 }, { label: 'Vexithas: blast', type: 'chaos' as const, total: 62000 }, { label: 'Thorns', type: 'physical' as const, total: 15 }];
    const recap: Recap = { byType: { physical: 15, fire: 124337, cold: 0, lightning: 0, chaos: 62000 }, total: 186352, hits: 7, sources: [], killer: 'Vexithas', killingBlow: null, last: { seconds: 5, total: 186352, causes }, tips: [], hint: null };
    for (const [w, h] of [[300, 170], [118, 236]] as const) {
      const death = new DeathRecap(recap, { xp: 0, gold: 0 } as never, '', () => {});
      const { ui, words, fills } = placed(w + 20, h + 20);
      death.fit(w, h);
      death.draw(ui, RECT(w, h));
      const bars = fills.filter((f) => f.h <= 4 && causes.some((c) => DAMAGE_COLORS[c.type] === f.color));
      expect(bars.map((f) => f.color), `${w} wide`).toEqual(causes.map((c) => DAMAGE_COLORS[c.type]));
      expect(bars[1]!.w / bars[0]!.w).toBeCloseTo(0.5, 1);
      expect(bars[2]!.w, 'a little is still seen').toBeGreaterThan(0);
      const all = words.map((x) => x.s).join(' ');
      for (const c of causes) expect(all, `${w} wide`).toContain(lang().formatNumber(c.total));
      expect(all, 'each named whole').toContain('Hasted Cinder Hound: ground');
      for (const f of bars) expect([words.filter((x) => meets(f, x)).map((x) => x.s), f.x + f.w <= 10 + w - 3], `${w} wide: a bar clear of the words, in the panel`).toEqual([[], true]);
    }
  });

  it('the death recap’s advice, in every stored language: what matters most first, each line whole or not at all, nothing over anything else', () => {
    const tips = ['blow', 'flask', 'resist', 'armour'].map((id) => ({ id: `death.tip.${id}`, values: { share: { share: 0.72 }, count: 2, type: { type: 'lightning' as const }, resist: { share: 0.12 }, cap: { share: 0.75 }, armour: { share: 0.12 } } }));
    const causes = [{ label: 'Hasted Cinder Hound: ground', type: 'fire' as const, total: 1243 }, { label: 'Vexithas: blast', type: 'chaos' as const, total: 620 }, { label: 'Thorns', type: 'physical' as const, total: 15 }];
    const boss = DESIGNED_BOSSES.reduce((a, b) => (b.flavour.length > a.flavour.length ? b : a));
    const translations = riftlightTranslations();
    for (const code of ['en', ...Object.keys(translations)]) {
      installLanguage(new Lang(riftlightLines(), code === 'en' ? {} : { [code]: translations[code]! }, { code }));
      const hint = bossHint(boss.id)!;
      const recap: Recap = { byType: { physical: 15, fire: 1243, cold: 0, lightning: 0, chaos: 620 }, total: 1900, hits: 7, sources: [], killer: bossNameShown(boss), killingBlow: { total: 620, type: 'chaos', crit: true }, last: { seconds: 5, total: 1878, causes }, tips, hint };
      const ways = WAYS.all().map((w) => t('way.fell.learn', { way: t(`way.${w.id}.name`) }));
      const longest = ways.reduce((a, b) => (textWidthPx(b) > textWidthPx(a) ? b : a));
      for (const other of [null, { label: () => longest, go: () => {} }]) for (const [w, h, tap] of [[300, 170, 0], [300, 169, 22], [118, 236, 15], [118, 184, 15], [150, 236, 15]] as const) {
        if (other && h === 184) continue; // (no screen held upright is that short: `RIFTLIGHT_OPTIONS.layouts`)
        const death = new DeathRecap(recap, { xp: 1200, gold: 45 } as never, 'XI · Gravewell', () => {}, other);
        const { ui, words, rows } = placed(w + 20, h + 20);
        death.fit(w, h, tap);
        death.draw(ui, RECT(death.size.w, Math.min(h, death.size.h)));
        const at = `${code}, ${w}×${h}${other ? ', another way offered' : ''}`;
        if (other) expect(whole(rows(), longest), `${at}: ${longest}`).toBe(true);
        const told = [recapTip(tips[0]!), t('panel.death.hint', hint), ...tips.slice(1).map(recapTip)].filter((line) => rows().some((s) => s.length > 9 && line.startsWith(s)));
        expect(told[0], `${at}: what matters most`).toBe(recapTip(tips[0]!));
        for (const line of told) expect(whole(rows(), line), `${at}: whole: ${line}`).toBe(true);
        expect(words.flatMap((a, i) => words.slice(i + 1).filter((b) => meets(a, b)).map((b) => `${a.s} / ${b.s}`)), `${at}: words over words`).toEqual([]);
      }
    }
  }, 30_000);

  it('the death recap says whole what the fall cost, or that it cost nothing, in every stored language, on a phone too', () => {
    const recap: Recap = { byType: { physical: 15, fire: 1243, cold: 0, lightning: 0, chaos: 620 }, total: 1900, hits: 7, sources: [], killer: null, killingBlow: null, last: { seconds: 5, total: 0, causes: [] }, tips: [], hint: null };
    const translations = riftlightTranslations();
    for (const code of ['en', ...Object.keys(translations)]) {
      installLanguage(new Lang(riftlightLines(), code === 'en' ? {} : { [code]: translations[code]! }, { code }));
      for (const penalty of [{ xp: 1234567, gold: 234567 }, null])
        for (const [w, h] of [[300, 170], [118, 236], [118, 184]] as const) {
          const death = new DeathRecap(recap, penalty, '', () => {});
          const { ui, words, rows } = placed(w + 20, h + 20);
          death.fit(w, h, w < 300 ? 15 : 0);
          death.draw(ui, RECT(death.size.w, Math.min(h, death.size.h)));
          const line = penalty ? t('panel.death.lost', penalty) : t('panel.death.won');
          expect(rows().join(' | '), `${code}: where the button leads`).toContain(t(penalty ? 'panel.button.return_to_town' : 'panel.button.to_portal'));
          expect(whole(rows(), line), `${code}, ${w}×${h}: ${line} in ${rows().join(' | ')}`).toBe(true);
          expect(words.flatMap((a, i) => words.slice(i + 1).filter((b) => meets(a, b)).map((b) => `${a.s} / ${b.s}`)), `${code}, ${w}×${h}: words over words`).toEqual([]);
        }
    }
  }, 30_000);

  it('the death recap’s tip names the control of the device in use when it is drawn, not when the hero died', () => {
    let device: 'keyboard' | 'pad' = 'pad'; // what the engine's controls follow (input.device)
    lang().controlLabel = (a) => controlLabel(a, device);
    const tracker = new RecapTracker();
    const hero = { actor: { stats: new StatSheet(), level: 5 } as never, vitals: () => ({ life: 0, maxLife: 100, mana: 0, maxMana: 0, es: 0, maxEs: 0 }) };
    tracker.record({ source: { id: 7, name: 'Brute' }, tags: [], damage: { physical: 90 } } as never, { total: 90, byType: { physical: 90 }, crit: true, killed: true, ailments: [] }, 1, hero); // one great blow: to be rolled
    tracker.fell(1, hero, 1, null);
    const death = new DeathRecap(tracker.recap(), { xp: 0, gold: 0 } as never, '', () => {});
    const tip = () => {
      const { ui, drawn } = recorder();
      death.draw(ui, RECT(330, 200));
      return drawn.join(' ');
    };
    expect(tip()).toContain('One blow took 90%');
    expect(tip()).toContain('(Circle)'); // died on a pad
    device = 'keyboard'; // then the keyboard is used, the recap still open
    expect(tip()).toContain('(Space)');
    expect(tip()).not.toContain('Circle');
  });
});
