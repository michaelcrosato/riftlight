import { afterEach, describe, expect, it } from 'vitest';
import { Lang } from '../../engine';
import { AILMENTS } from '../combat/ailments';
import { CHARGE_TYPES } from '../combat/charges';
import { MECHANIC_ORDER } from '../levels/mechanics';
import { SHRINES } from '../levels/plan';
import { installLanguage, riftlightLines, t } from '../lang';
import { SKILLS } from '../skills/actives';
import { activeIcon } from '../skills/icons';
import { FAVOURS } from '../town/favours';
import { buffIcon, buffName } from './buffs';

const buff = (id: string) => ({ id, name: id, color: 'sand' as const });

describe('what is on the hero', () => {
  afterEach(() => void installLanguage(new Lang(riftlightLines())));

  it('every shrine, ailment and charge has a shape of its own; a skill has its gem’s; what has none is a square', () => {
    const ids = [...SHRINES.all().map((s) => `shrine:${s.id}`), ...AILMENTS.all().map((a) => `ailment:${a.id}`), ...CHARGE_TYPES.map((c) => `charge:${c}`), 'mechanic:gloom:shrine', 'buff:rampage', 'curse:hex'];
    const shapes = ids.map((id) => buffIcon(buff(id))!.rows);
    expect(new Set(shapes.map((r) => r.join('/'))).size, 'no two alike').toBe(ids.length);
    for (const [i, rows] of shapes.entries()) {
      expect(rows.length, ids[i]).toBeLessThanOrEqual(7);
      for (const r of rows) expect(r, ids[i]).toMatch(/^[.hcd]{7}$/);
    }
    expect(buffIcon(buff('buff:war-cry'))).toEqual(activeIcon(SKILLS.get('war-cry')));
    // whoever blessed them: a friend's, and a mark of its own
    for (const { id } of FAVOURS.all().filter((f) => f.bless)) {
      expect(buffIcon(buff(`favour:${id}`))!.rows, id).not.toEqual(buffIcon(buff('buff:something-new'))!.rows);
      expect(buffName(buff(`favour:${id}`))).toBe('A friend’s blessing');
    }
    const aura = SKILLS.all().find((s) => s.delivery.kind === 'aura')!;
    expect(buffIcon(buff(`buff:aura:${aura.id}`))).toEqual(activeIcon(aura));
    expect(buffIcon(buff('potion:of-something'))).toBeNull();
    // a shrine's icon has the colour the shrine glows in
    expect(SHRINES.all().map((s) => buffIcon(buff(`shrine:${s.id}`))!.colors.c)).toEqual(['lime', 'orange', 'sand', 'cyan', 'green', 'sky', 'white', 'red', 'plum']);
  });

  it('is named in the player’s language, whatever it is', () => {
    expect(['shrine:fortune', 'ailment:ignite', 'buff:war-cry', 'mechanic:embers:chain', 'buff:rampage', 'buff:mud-wave', 'buff:something-new'].map((id) => buffName(buff(id)))).toEqual(['Shrine of Fortune', 'Ignite', 'War Cry', 'Embers', 'Rampage', 'Slowed', 'Buff']);
    installLanguage(new Lang(riftlightLines(), {}, { code: 'en-XA' }));
    const all = [...SHRINES.all().map((s) => `shrine:${s.id}`), ...AILMENTS.all().map((a) => `ailment:${a.id}`), ...CHARGE_TYPES.map((c) => `charge:${c}`), ...MECHANIC_ORDER.map((m) => `mechanic:${m}:x`), ...SKILLS.all().map((s) => `buff:${s.id}`), 'curse:frostbite', 'buff:rampage', 'buff:elementalOverload'];
    for (const id of all.filter((x) => x !== 'curse:frostbite')) expect(buffName(buff(id)), id).toMatch(/^\[/);
    expect(t('hud.buff.slowed')).toMatch(/^\[/);
  });
});
