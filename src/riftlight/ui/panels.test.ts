import { afterEach, describe, expect, it } from 'vitest';
import { strays as straysIn } from '../../../scripts/lang-strays.mjs';
import { Lang, textWidthPx } from '../../engine';
import { ACTOR_BASE } from '../combat/tuning';
import { describeMod, flat, inc, StatSheet } from '../core/mods';
import { Rng } from '../core/rng';
import type { MechanicInfo, WorldLoot } from '../game/ports';
import { controlLabel } from '../game/controls';
import { type Recap, RecapTracker } from '../game/recap';
import { installLanguage, lang, riftlightLines, t } from '../lang';
import { skillNumbers, starterSockets } from '../loot/sockets';
import { HERO_BASE_STATS, starterWeapon } from '../wire/progression';
import { miniWidth, type UiCanvas } from './kit';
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
      tip: { id: 'death.tip.fire' },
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
      for (const r of [recap, { ...recap, killer: null, killingBlow: null, sources: [] }]) {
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
      expect(strays([...drawn, ...titles].filter((s) => !outside.has(s))), `${w}x${h}`).toEqual([]);
      // the wide panels make room for a longer language; a phone's sheet shortens its labels (the last resort)
      if (w > 300) expect(cut(drawn), 'cut to fit').toEqual([]);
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
    const recap = { byType: { physical: 0, fire: 170, cold: 0, lightning: 0, chaos: 0 }, total: 170, hits: 22, sources: [{ name: 'Ember Imp', total: 169, hits: 21 }, { name: 'Brute', total: 1, hits: 1 }], killer: null, killingBlow: null, tip: { id: 'death.tip.fire' } } satisfies Recap;
    const death = new DeathRecap(recap, { xp: 0, gold: 0 } as never, '', () => {});
    death.input({ kind: 'tab', dir: 1 });
    const { ui, drawn } = recorder();
    death.draw(ui, RECT(300, 170));
    expect(drawn).toEqual(expect.arrayContaining(['169 in 21 hits', '1 in 1 hit']));
  });

  it('the death recap’s bars end before their numbers on a phone, however deep the rift', () => {
    const byType = { physical: 15, fire: 124337, cold: 0, lightning: 1234, chaos: 0 };
    const death = new DeathRecap({ byType, total: 125586, hits: 7, sources: [], killer: null, killingBlow: null, tip: { id: 'death.tip.fire' } } satisfies Recap, { xp: 0, gold: 0 } as never, '', () => {});
    const { ui } = recorder(130, 282);
    const bars: number[] = [];
    const numbers: number[] = [];
    Object.assign(ui, {
      bar: (x: number, _y: number, w: number) => void bars.push(x + w),
      mini: (x: number, _y: number, s: string, _c: string, align = 'left') => (align === 'right' && /^[\d,]+$/.test(s) && numbers.push(x - miniWidth(s)), miniWidth(s)),
    });
    death.fit(118, 240);
    death.draw(ui, RECT(118, 236));
    expect([bars.length, numbers.length]).toEqual([5, 5]);
    expect(Math.max(...bars)).toBeLessThan(Math.min(...numbers));
  });

  it('the death recap’s tip names the control of the device in use when it is drawn, not when the hero died', () => {
    let device: 'keyboard' | 'pad' = 'pad'; // what the engine's controls follow (input.device)
    lang().controlLabel = (a) => controlLabel(a, device);
    const tracker = new RecapTracker();
    tracker.record({ source: null } as never, { total: 30, byType: { physical: 30 }, crit: true, killed: true, ailments: [] }); // a crit: its tip wraps the physical one
    const death = new DeathRecap(tracker.recap(), { xp: 0, gold: 0 } as never, '', () => {});
    const tip = () => {
      const { ui, drawn } = recorder();
      death.draw(ui, RECT(330, 200));
      return drawn.join(' ');
    };
    expect(tip()).toContain('critical strike');
    expect(tip()).toContain('(Circle)'); // died on a pad
    device = 'keyboard'; // then the keyboard is used, the recap still open
    expect(tip()).toContain('(Space)');
    expect(tip()).not.toContain('Circle');
  });
});
