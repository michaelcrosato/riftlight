import { describe, expect, it } from 'vitest';
import { Rng } from '../../core/rng';
import { flat } from '../../core/mods';
import type { Item, ItemBase } from '../../core/types';
import { equipmentBases } from '../../loot/content';
import { currencyItem, makeUnique, rollGem, rollItem } from '../../loot/generate';
import { RARITY_COLOURS } from '../../loot/filter';
import { TEXTURE_LIBRARY } from '../../../engine/texture';
import { ITEM_SIZES, itemSize } from '../../loot/inventory';
import { drawIcon } from './icons';
import { ITEM_SHAPES, itemArt } from './itemArt';
import { Lang } from '../../../engine';
import { installLanguage, riftlightLines } from '../../lang';
import type { Painter } from './paint';
import { textWidth, wrap } from './paint';
import { COMPARED, drawTooltip, measureTooltip, TIP_W, tooltipLines } from './tooltip';
import { messageText, padOrbHint, windowHint } from './ItemsUi';

const texts = (item: Item, opts = {}) => tooltipLines(item, opts).map((l) => l.text);

describe('tooltips', () => {
  it('lead with the name in the rarity colour, then base stats and mods', () => {
    const it = rollItem(new Rng(3), { base: 'arming-sword', itemLevel: 40, rarity: 'rare' });
    const lines = tooltipLines(it);
    expect(lines[0]!.text).toBe(it.name);
    expect(lines[0]!.color).toBe(RARITY_COLOURS.rare);
    const t = lines.map((l) => l.text).join('\n');
    expect(t).toContain('Arming Sword');
    expect(t).toMatch(/physical damage: \d+-\d+/);
    expect(t).toMatch(/Attacks per second/);
    expect(t).toMatch(/critical strike multiplier/); // the sword implicit
    expect(lines.every((l) => textWidth(l.text) <= TIP_W)).toBe(true);
  });

  it('show affix tiers with Alt, flavour for uniques, comparisons in green and red', () => {
    const it = rollItem(new Rng(4), { base: 'plate-vest', itemLevel: 60, rarity: 'rare' });
    expect(texts(it).some((t) => /^(Prefix|Suffix) /.test(t))).toBe(false);
    expect(texts(it, { showTiers: true }).filter((t) => /^(Prefix|Suffix) '.+' T\d$/.test(t)).length).toBe(it.affixes.length);
    const u = makeUnique(new Rng(1), 'emberheart');
    expect(texts(u).join(' ')).toContain('The braziers of Embers');
    const cmp = tooltipLines(it, {
      compare: [
        { stat: 'life', before: 1, after: 2, delta: 1, better: true, text: '+1 maximum life' },
        { stat: 'armour', before: 2, after: 1, delta: -1, better: false, text: '-1 armour' },
      ],
    });
    // under the name whether it is better (what doesn't change left out), and its price: in view however long the rest is
    const told = texts(it, { verdict: { damage: 0.184, toughness: -0.042, stops: [] }, price: { kind: 'buy', gold: 412 } });
    expect(told.slice(2, 5)).toEqual(['+18% damage', '-4% toughness', 'Buy: 412 gold']);
    expect(texts(it, { verdict: { damage: 0, toughness: 0.02, stops: [] } }).slice(2, 4)).toEqual(['+2% toughness', '']);
    expect(texts(it, { verdict: { damage: 0.001, toughness: 0, stops: [] } })[2]).toBe('Damage and toughness as now');
    // what it would stop comes first, and with the first skill of the bar there is no measure of its damage
    const stops = [{ id: 'split-arrow', needs: 'bow' }, { id: 'rain-of-arrows', needs: 'bow' }] as const;
    expect(texts(it, { verdict: { damage: null, toughness: 0.02, stops } }).slice(2, 6)).toEqual(['Needs a bow: Split Arrow, Rain of', 'Arrows', '+2% toughness', '']);
    expect(texts(it, { verdict: { damage: 0, toughness: 0, stops: stops.slice(0, 1) } }).slice(2, 4)).toEqual(['Needs a bow: Split Arrow', '']);
    expect(texts(it, { verdict: { damage: 0, toughness: 0, stops: [stops[0], stops[0]] } })[2], 'twice on the bar, named once').toBe('Needs a bow: Split Arrow');
    expect(texts(rollItem(new Rng(4), { base: 'hide-quiver', itemLevel: 1, rarity: 'normal' }))).toContain('Quiver, worn with a bow');
    // a long comparison: the most telling first, and how many more there are; all of them with Alt
    const many = Array.from({ length: 14 }, (_, i) => ({ stat: i === 13 ? 'weapon.physical.max' : `light.${i}`, before: 0, after: 1, delta: 1, better: true, text: `stat ${i}` }));
    const cut = texts(it, { compare: many });
    expect(cut.slice(cut.indexOf('Compared to equipped:') + 1)).toEqual(['stat 13', ...Array.from({ length: COMPARED - 2 }, (_, i) => `stat ${i}`), '+5 more']);
    expect(texts(it, { compare: many, showTiers: true }).filter((x) => x.startsWith('stat '))).toHaveLength(14);
    const life = cmp.find((l) => l.text === '+1 maximum life')!;
    const armour = cmp.find((l) => l.text === '-1 armour')!;
    expect(life.color).not.toBe(armour.color);
  });

  it('describe currency, gems and corrupted implicits', () => {
    expect(texts(currencyItem(new Rng(1), 'kindling-shard', 3)).join(' ')).toMatch(/normal item to a magic item/);
    expect(texts(rollGem(new Rng(1), 30, false)).join(' ')).toMatch(/Skill gem, level \d+/);
    const it: Item = { ...rollItem(new Rng(2), { base: 'iron-hat', itemLevel: 10, rarity: 'normal' }), corrupted: true, implicits: [{ id: 'corrupt-life', tier: 0, mods: [{ stat: 'life', kind: 'inc', value: 0.06 }] }] };
    expect(texts(it)).toContain('Corrupted');
    expect(texts(it)).toContain('6% increased maximum life');
    expect(texts({ ...it, affixes: [{ id: 'life', tier: 0, mods: [flat('life', 12)] }] })).toContain('+12 maximum life');
  });

  it('paint inside their measured box', () => {
    const lines = tooltipLines(makeUnique(new Rng(1), 'galecaller'));
    const size = measureTooltip(lines);
    let maxX = 0;
    let maxY = 0;
    const p: Painter = {
      rect: (x, y, w, h) => {
        maxX = Math.max(maxX, x + w);
        maxY = Math.max(maxY, y + h);
      },
      text: (x, y, s) => {
        maxX = Math.max(maxX, x + s.length * 6 - 1);
        maxY = Math.max(maxY, y + 7);
        return s.length * 6;
      },
    };
    expect(drawTooltip(p, 10, 20, lines)).toEqual(size);
    expect(maxX).toBeLessThanOrEqual(10 + size.w);
    expect(maxY).toBeLessThanOrEqual(20 + size.h);
  });

  it('wraps words to the line width, measured as drawn (6 px a letter in the pixel font)', () => {
    expect(wrap('aaa bbb ccc', 7 * 6 - 1)).toEqual(['aaa bbb', 'ccc']);
    expect(wrap('abcdefghij', 4 * 6 - 1)).toEqual(['abcd', 'efgh', 'ij']);
    // accents ride on their letter: a French line is as wide as its letters
    expect(textWidth('Épée lourde')).toBe(11 * 6 - 1);
  });

  it('every word on a tooltip is a line (en-XA brackets each one)', () => {
    installLanguage(new Lang(riftlightLines(), {}, { code: 'en-XA' }));
    try {
      // a rare sword (its name, class, numbers, mods, tiers), an orb, a gem
      const items = [rollItem(new Rng(5), { base: 'rusted-blade', itemLevel: 20, rarity: 'rare' }), currencyItem(new Rng(1), 'kindling-shard', 3), rollGem(new Rng(1), 30, false)];
      for (const item of items) {
        const lines = tooltipLines(item, { price: { kind: 'buy', gold: 1200 }, showTiers: true }).filter((l) => !l.sep);
        // a line wrapped across rows is checked whole: join the rows back
        let text = lines.map((l) => l.text).join(' ');
        for (let prev = ''; prev !== text; ) {
          prev = text;
          text = text.replace(/\[[^[\]]*\]/g, ' ');
        }
        expect(text.match(/[A-Za-z]{2,}/g) ?? [], `${item.base}: ${text}`).toEqual([]);
      }
    } finally {
      installLanguage(new Lang(riftlightLines()));
    }
  });
});

describe('item icons (ui/items/icons.ts: the one way an item is drawn)', () => {
  // the names a library icon for a Riftlight item class would take
  const NAMES: Readonly<Record<string, readonly string[]>> = { helm: ['helmet'], body: ['armor', 'armour'], shield: ['round-shield'] };
  // a gem draws its skill's glyph (skills/icons.ts), not a cut gem: the library's `gem-icon` is
  // the guides' `hudSprite` example, nothing an item shows
  const DRAWN_ELSEWHERE = new Set(['gem']);
  const CELL = 10; // ItemsUi's
  const draw = (of: string | ItemBase, w: number, h: number) => {
    const rects: [number, number, number, number, number][] = [];
    const p: Painter = { rect: (x, y, rw, rh, c) => void rects.push([x, y, rw, rh, c]), text: () => 0 };
    drawIcon(p, of, 0, 0, w, h, 0xffffff);
    return rects;
  };
  /** The bag's box for so many cells, less drawItem's frame (ItemsUi: cells * CELL - 1, then 1 px a side). */
  const box = (cw: number, ch: number) => [cw * CELL - 3, ch * CELL - 3] as const;

  it('every item class has its own, for the place where one goes', () => {
    for (const [look, [cw, ch]] of Object.entries(ITEM_SIZES)) {
      const rects = draw(look, ...box(cw, ch));
      expect(rects.length, `${look} draws`).toBeGreaterThan(0);
      if (look !== 'orb' && look !== 'gem') expect(JSON.stringify(rects), `${look} has its own icon (not the fallback)`).not.toBe(JSON.stringify(draw('no-such-look', ...box(cw, ch))));
    }
  });

  it('every base fills its box in the bag and stays inside it, and looks like no other base', () => {
    const seen = new Map<string, string>();
    for (const b of equipmentBases()) {
      const size = itemSize({ base: b.id } as Item);
      const [w, h] = box(size.w, size.h);
      const rects = draw(b, w, h);
      for (const [x, y, rw, rh] of rects) expect(x >= 0 && y >= 0 && x + rw <= w && y + rh <= h, `${b.id}: a rect ${x},${y} ${rw}×${rh} inside ${w}×${h}`).toBe(true);
      const art = itemArt(b)!;
      expect([art.w, art.h], `${b.id}: drawn for its box`).toEqual([w, h]);
      const as = JSON.stringify(rects);
      expect(seen.get(as) ?? null, `${b.id} looks like`).toBeNull();
      seen.set(as, b.id);
    }
  });

  it('its shapes are as wide and as tall as they say: whole rows, or halves to mirror', () => {
    for (const [id, s] of Object.entries(ITEM_SHAPES))
      for (const rows of [s.rows, ...(s.ornate ? [s.ornate] : [])]) {
        expect(rows.length, id).toBe(s.rows.length);
        for (const [i, r] of rows.entries()) {
          expect([s.w, (s.w + 1) / 2], `${id} row ${i}: ${r}`).toContain(r.length);
          expect(r, `${id} row ${i}`).toMatch(/^[.mtbcsogw]+$/);
        }
      }
  });

  it('the texture library has no icon for a Riftlight item class (editing one would change nothing)', () => {
    for (const look of Object.keys(ITEM_SIZES)) {
      if (DRAWN_ELSEWHERE.has(look)) continue;
      for (const name of [look, ...(NAMES[look] ?? [])]) for (const id of [name, `${name}-icon`]) expect(TEXTURE_LIBRARY.has(id), `library texture '${id}'`).toBe(false);
    }
  });
});


describe('hints for the device that drives the windows', () => {
  it('name the pad’s button in the player’s style with the pad cursor, the mouse’s words otherwise, a phone’s on a narrow screen', () => {
    expect(windowHint('item.vendor.hint', 'PadY', 'pad', 'playstation')).toBe('Triangle: buy / sell');
    expect(windowHint('item.vendor.hint', 'PadY', 'pad', 'xbox')).toBe('Y: buy / sell');
    expect(windowHint('item.vendor.hint', 'PadY', 'mouse', 'playstation')).toBe('Ctrl-click: buy / sell');
    expect(windowHint('item.vendor.hint', 'PadY', 'touch', 'playstation')).toBe('Tap twice: buy. Drop: sell');
    expect(windowHint('item.skill.hint', 'PadX', 'pad', 'playstation')).toBe('Square on a gem in your bag to socket it');
    expect(windowHint('item.bench.orb_hint', 'PadA', 'pad', 'xbox')).toBe('A on an orb to use it');
    // the keys driving the focus: the key that does it (Enter, X, V), whatever the pad's style
    expect(windowHint('item.vendor.hint', 'PadY', 'keys', 'playstation')).toBe('V: buy / sell');
    expect(windowHint('item.skill.hint', 'PadX', 'keys', 'xbox')).toBe('X on a gem in your bag to socket it');
    expect(windowHint('item.bench.orb_hint', 'PadA', 'keys', 'playstation')).toBe('Enter on an orb to use it');
  });

  it('an orb says how to use it with the pad cursor: Square, then Cross on an item (X, then A)', () => {
    const orb = currencyItem(new Rng(1), 'kindling-shard', 3);
    expect(texts(orb).join(' ')).toContain('Right-click, then click an item to use');
    expect(padOrbHint('playstation')).toBe('Square, then Cross on an item to use');
    expect(padOrbHint('xbox')).toBe('X, then A on an item to use');
    const pad = texts(orb, { orbHint: padOrbHint('playstation') });
    expect(pad.join(' ')).toContain('Square, then Cross on an item to use');
    expect(pad.join(' ')).not.toMatch(/click/i);
    expect(messageText({ id: 'item.say.apply_orb_pad', values: { orb: 'Kindling Shard' }, pad: 'PadA' }, 'playstation')).toBe('Apply Kindling Shard: Cross on an item');
    expect(messageText({ id: 'item.say.apply_orb_pad', values: { orb: 'Kindling Shard' }, pad: 'PadA' }, 'xbox')).toBe('Apply Kindling Shard: A on an item');
    expect(messageText({ id: 'item.say.apply_orb', values: { orb: 'Kindling Shard' } }, 'xbox')).toBe('Apply Kindling Shard: click an item');
    // with the keys on the focus: X, then Enter
    expect(padOrbHint('playstation', 'keys')).toBe('X, then Enter on an item to use');
    expect(messageText({ id: 'item.say.apply_orb_pad', values: { orb: 'Kindling Shard' }, key: 'Enter' }, 'playstation')).toBe('Apply Kindling Shard: Enter on an item');
  });
});
