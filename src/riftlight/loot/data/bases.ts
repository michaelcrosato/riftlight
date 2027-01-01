/**
 * Item bases, hand-made in level tiers. Each base is plain data: slot, minimum item level,
 * implicit mods, base stats and tags. Affixes find the bases they roll on through tags
 * (`Affix.on`), the generator picks bases by weight among those at or under the item level.
 *
 * Base stats (`base`):
 *   weapons  physical [min, max], aps (attacks/s), crit (fraction), range (m)
 *   armour   armour, evasion, es; shields add block (fraction)
 *
 * Tags: the slot ('weapon', 'helm', ...), the class (`look`: 'sword', 'bow', ...),
 * 'onehand' | 'twohand', 'melee' | 'ranged', 'attack' or 'caster', defence types
 * 'ar' | 'ev' | 'es', 'armour' (helm/body/gloves/boots/shield) and 'jewellery'.
 */
import { flat, inc } from '../../core/mods';
import type { ItemBase } from '../../core/types';

type B = Omit<ItemBase, 'slot' | 'implicit' | 'tags' | 'look'> & { implicit?: ItemBase['implicit']; tags?: readonly string[] };

const weapon = (look: string, hands: 1 | 2, kind: 'melee' | 'ranged' | 'caster', extra: readonly string[] = []) =>
  (b: B): ItemBase => ({
    ...b,
    slot: 'weapon',
    look,
    implicit: b.implicit ?? [],
    tags: ['weapon', look, hands === 1 ? 'onehand' : 'twohand', ...(kind === 'caster' ? ['caster'] : ['attack', kind]), ...extra, ...(b.tags ?? [])],
  });

const armour = (slot: ItemBase['slot'], def: 'ar' | 'ev' | 'es') =>
  (b: B): ItemBase => ({ ...b, slot, look: slot, implicit: b.implicit ?? [], tags: [slot, 'armour', def, ...(b.tags ?? [])] });

const offhand = (look: 'shield' | 'quiver' | 'focus', def?: 'ar' | 'ev' | 'es') =>
  (b: B): ItemBase => ({
    ...b,
    slot: 'offhand',
    look,
    implicit: b.implicit ?? [],
    tags: ['offhand', look, ...(look === 'shield' ? ['armour'] : []), ...(look === 'focus' ? ['caster'] : []), ...(def ? [def] : []), ...(b.tags ?? [])],
  });

const jewel = (slot: 'amulet' | 'ring' | 'belt') =>
  (b: B): ItemBase => ({ ...b, slot, look: slot, implicit: b.implicit ?? [], tags: [slot, ...(slot === 'belt' ? [] : ['jewellery']), ...(b.tags ?? [])] });

const sword = weapon('sword', 1, 'melee');
const sword2 = weapon('sword', 2, 'melee');
const axe = weapon('axe', 1, 'melee');
const axe2 = weapon('axe', 2, 'melee');
const mace = weapon('mace', 1, 'melee');
const mace2 = weapon('mace', 2, 'melee');
const dagger = weapon('dagger', 1, 'melee');
const bow = weapon('bow', 2, 'ranged', ['projectile']);
const staff = weapon('staff', 2, 'caster');
const wand = weapon('wand', 1, 'caster');
const sceptre = weapon('sceptre', 1, 'caster', ['melee', 'attack']);

export const WEAPON_BASES: readonly ItemBase[] = [
  // swords: crit multiplier implicit
  sword({ id: 'rusted-blade', name: 'Rusted Blade', level: 1, base: { physical: [6, 11], aps: 1.5, crit: 0.05, range: 1.6 }, implicit: [flat('crit.multi', 0.1)] }),
  sword({ id: 'arming-sword', name: 'Arming Sword', level: 12, base: { physical: [9, 20], aps: 1.5, crit: 0.05, range: 1.6 }, implicit: [flat('crit.multi', 0.15)] }),
  sword({ id: 'ember-sabre', name: 'Ember Sabre', level: 28, base: { physical: [16, 34], aps: 1.55, crit: 0.055, range: 1.6 }, implicit: [flat('crit.multi', 0.2)] }),
  sword({ id: 'riftsteel-blade', name: 'Riftsteel Blade', level: 50, base: { physical: [26, 55], aps: 1.6, crit: 0.06, range: 1.7 }, implicit: [flat('crit.multi', 0.25)] }),
  sword2({ id: 'bastard-sword', name: 'Bastard Sword', level: 5, base: { physical: [11, 22], aps: 1.25, crit: 0.05, range: 2.1 }, implicit: [flat('crit.multi', 0.2)] }),
  sword2({ id: 'greatsword', name: 'Greatsword', level: 30, base: { physical: [34, 70], aps: 1.25, crit: 0.05, range: 2.2 }, implicit: [flat('crit.multi', 0.3)] }),
  sword2({ id: 'starforged-claymore', name: 'Starforged Claymore', level: 55, base: { physical: [56, 116], aps: 1.3, crit: 0.055, range: 2.3 }, implicit: [flat('crit.multi', 0.4)] }),
  // axes: no implicit, highest damage
  axe({ id: 'hatchet', name: 'Hatchet', level: 2, base: { physical: [6, 13], aps: 1.4, crit: 0.05, range: 1.5 } }),
  axe({ id: 'bearded-axe', name: 'Bearded Axe', level: 22, base: { physical: [14, 33], aps: 1.4, crit: 0.05, range: 1.5 } }),
  axe({ id: 'cinder-cleaver', name: 'Cinder Cleaver', level: 45, base: { physical: [26, 58], aps: 1.45, crit: 0.05, range: 1.6 } }),
  axe2({ id: 'woodsplitter', name: 'Woodsplitter', level: 6, base: { physical: [14, 27], aps: 1.2, crit: 0.05, range: 2.0 } }),
  axe2({ id: 'executioner-axe', name: 'Executioner Axe', level: 35, base: { physical: [44, 90], aps: 1.2, crit: 0.05, range: 2.1 } }),
  axe2({ id: 'gravewell-reaver', name: 'Gravewell Reaver', level: 60, base: { physical: [70, 140], aps: 1.25, crit: 0.05, range: 2.2 } }),
  // maces: knockback implicit
  mace({ id: 'club', name: 'Club', level: 1, base: { physical: [6, 10], aps: 1.4, crit: 0.05, range: 1.5 }, implicit: [inc('knockback', 0.2)] }),
  mace({ id: 'flanged-mace', name: 'Flanged Mace', level: 20, base: { physical: [14, 26], aps: 1.4, crit: 0.05, range: 1.5 }, implicit: [inc('knockback', 0.3)] }),
  mace({ id: 'stormhammer', name: 'Stormhammer', level: 48, base: { physical: [28, 50], aps: 1.4, crit: 0.05, range: 1.6 }, implicit: [inc('knockback', 0.4)] }),
  mace2({ id: 'maul', name: 'Maul', level: 8, base: { physical: [16, 30], aps: 1.15, crit: 0.05, range: 2.0 }, implicit: [inc('area', 0.1)] }),
  mace2({ id: 'war-hammer', name: 'War Hammer', level: 32, base: { physical: [44, 82], aps: 1.15, crit: 0.05, range: 2.0 }, implicit: [inc('area', 0.15)] }),
  mace2({ id: 'collapse-maul', name: 'Collapse Maul', level: 58, base: { physical: [72, 134], aps: 1.2, crit: 0.05, range: 2.1 }, implicit: [inc('area', 0.2)] }),
  // daggers: crit chance implicit
  dagger({ id: 'shiv', name: 'Shiv', level: 1, base: { physical: [4, 12], aps: 1.6, crit: 0.065, range: 1.3 }, implicit: [inc('crit.chance', 0.3)] }),
  dagger({ id: 'kris', name: 'Kris', level: 18, base: { physical: [8, 28], aps: 1.6, crit: 0.07, range: 1.3 }, implicit: [inc('crit.chance', 0.4)] }),
  dagger({ id: 'gloomfang', name: 'Gloomfang', level: 42, base: { physical: [16, 54], aps: 1.65, crit: 0.075, range: 1.3 }, implicit: [inc('crit.chance', 0.5)] }),
  // bows
  bow({ id: 'short-bow', name: 'Short Bow', level: 1, base: { physical: [5, 14], aps: 1.4, crit: 0.05, range: 14 } }),
  bow({ id: 'recurve-bow', name: 'Recurve Bow', level: 16, base: { physical: [11, 32], aps: 1.35, crit: 0.06, range: 15 } }),
  bow({ id: 'galebow', name: 'Galebow', level: 38, base: { physical: [22, 62], aps: 1.4, crit: 0.06, range: 16 }, implicit: [inc('projectile.speed', 0.2)] }),
  bow({ id: 'riftstring-longbow', name: 'Riftstring Longbow', level: 62, base: { physical: [38, 104], aps: 1.35, crit: 0.065, range: 18 }, implicit: [flat('projectiles', 1)] }),
  // staves: block implicit, spell damage
  staff({ id: 'gnarled-staff', name: 'Gnarled Staff', level: 3, base: { physical: [8, 16], aps: 1.2, crit: 0.06, range: 2.0 }, implicit: [flat('block.chance', 0.12), inc('damage', 0.15, ['spell'])] }),
  staff({ id: 'quarterstaff', name: 'Quarterstaff', level: 24, base: { physical: [22, 44], aps: 1.25, crit: 0.06, range: 2.0 }, implicit: [flat('block.chance', 0.15), inc('damage', 0.25, ['spell'])] }),
  staff({ id: 'stormspire-staff', name: 'Stormspire Staff', level: 52, base: { physical: [40, 80], aps: 1.25, crit: 0.065, range: 2.1 }, implicit: [flat('block.chance', 0.18), inc('damage', 0.4, ['spell'])] }),
  // wands: spell damage implicit
  wand({ id: 'driftwood-wand', name: 'Driftwood Wand', level: 1, base: { physical: [4, 8], aps: 1.4, crit: 0.07, range: 12 }, implicit: [inc('damage', 0.1, ['spell'])] }),
  wand({ id: 'bone-wand', name: 'Bone Wand', level: 20, base: { physical: [8, 15], aps: 1.4, crit: 0.07, range: 12 }, implicit: [inc('damage', 0.18, ['spell'])] }),
  wand({ id: 'prism-wand', name: 'Prism Wand', level: 46, base: { physical: [15, 28], aps: 1.45, crit: 0.075, range: 13 }, implicit: [inc('damage', 0.26, ['spell'])] }),
  // sceptres: elemental damage implicit, attack or cast
  sceptre({ id: 'stone-sceptre', name: 'Stone Sceptre', level: 4, base: { physical: [7, 12], aps: 1.3, crit: 0.06, range: 1.5 }, implicit: [inc('fire.damage', 0.1), inc('cold.damage', 0.1), inc('lightning.damage', 0.1)] }),
  sceptre({ id: 'crystal-sceptre', name: 'Crystal Sceptre', level: 26, base: { physical: [16, 26], aps: 1.3, crit: 0.06, range: 1.5 }, implicit: [inc('fire.damage', 0.16), inc('cold.damage', 0.16), inc('lightning.damage', 0.16)] }),
  sceptre({ id: 'riftlight-sceptre', name: 'Riftlight Sceptre', level: 54, base: { physical: [30, 48], aps: 1.35, crit: 0.065, range: 1.6 }, implicit: [inc('fire.damage', 0.22), inc('cold.damage', 0.22), inc('lightning.damage', 0.22)] }),
];

const shield = offhand('shield');
export const OFFHAND_BASES: readonly ItemBase[] = [
  offhand('shield', 'ev')({ id: 'buckler', name: 'Buckler', level: 1, base: { evasion: 18, block: 0.2 } }),
  offhand('shield', 'ev')({ id: 'scouts-targe', name: "Scout's Targe", level: 24, base: { evasion: 90, block: 0.22 } }),
  offhand('shield', 'ev')({ id: 'duskwing-targe', name: 'Duskwing Targe', level: 46, base: { evasion: 210, block: 0.24 }, implicit: [inc('move.speed', 0.04)] }),
  offhand('shield', 'ar')({ id: 'kite-shield', name: 'Kite Shield', level: 10, base: { armour: 40, block: 0.24 } }),
  offhand('shield', 'ar')({ id: 'tower-shield', name: 'Tower Shield', level: 34, base: { armour: 130, block: 0.26 }, implicit: [flat('life', 20)] }),
  offhand('shield', 'ar')({ id: 'riftgate-bulwark', name: 'Riftgate Bulwark', level: 60, base: { armour: 300, block: 0.28 }, implicit: [flat('life', 45)] }),
  offhand('shield', 'es')({ id: 'spirit-shield', name: 'Spirit Shield', level: 20, base: { es: 22, block: 0.22 }, implicit: [inc('damage', 0.1, ['spell'])] }),
  offhand('shield', 'es')({ id: 'halo-shield', name: 'Halo Shield', level: 44, base: { es: 54, block: 0.24 }, implicit: [inc('damage', 0.16, ['spell'])] }),
  shield({ id: 'mirrored-shield', name: 'Mirrored Shield', level: 50, base: { armour: 120, es: 34, block: 0.25 }, tags: ['ar', 'es'], implicit: [flat('res.fire', 0.06), flat('res.cold', 0.06), flat('res.lightning', 0.06)] }),
  offhand('quiver')({ id: 'hide-quiver', name: 'Hide Quiver', level: 1, base: {}, implicit: [flat('added.physical.min', 1, ['attack', 'projectile']), flat('added.physical.max', 4, ['attack', 'projectile'])] }),
  offhand('quiver')({ id: 'feathered-quiver', name: 'Feathered Quiver', level: 13, base: {}, implicit: [inc('crit.chance', 0.25, ['projectile'])] }),
  offhand('quiver')({ id: 'serrated-quiver', name: 'Serrated Quiver', level: 25, base: {}, implicit: [flat('bleed.chance', 0.15, ['projectile'])] }),
  offhand('quiver')({ id: 'stormfletch-quiver', name: 'Stormfletch Quiver', level: 48, base: {}, implicit: [inc('projectile.speed', 0.25), inc('attack.speed', 0.06, ['projectile'])] }),
  offhand('focus', 'es')({ id: 'twig-focus', name: 'Twig Focus', level: 2, base: { es: 12 }, implicit: [inc('cast.speed', 0.04)] }),
  offhand('focus', 'es')({ id: 'amber-focus', name: 'Amber Focus', level: 15, base: { es: 22 }, implicit: [inc('cast.speed', 0.06)] }),
  offhand('focus', 'es')({ id: 'lens-focus', name: 'Lens Focus', level: 30, base: { es: 38 }, implicit: [inc('cast.speed', 0.08)] }),
  offhand('focus', 'es')({ id: 'star-focus', name: 'Star Focus', level: 52, base: { es: 66 }, implicit: [inc('cast.speed', 0.1)] }),
];

/** One line of armour, its tiers in order: [id, name, level, what it protects by, implicit]. */
const line = (slot: ItemBase['slot'], def: 'ar' | 'ev' | 'es', tiers: readonly (readonly [id: string, name: string, level: number, value: number, ...implicit: ItemBase['implicit']])[]): ItemBase[] =>
  tiers.map(([id, name, level, value, ...implicit]) => armour(slot, def)({ id, name, level, base: { [{ ar: 'armour', ev: 'evasion', es: 'es' }[def]]: value }, implicit }));

/**
 * Armour in six tiers a line: a new one every ten levels or so through the campaign, two more in the deep rifts,
 * each about half as good again as the one before it (the weapons' step).
 */
export const ARMOUR_BASES: readonly ItemBase[] = [
  ...line('helm', 'ar', [['iron-hat', 'Iron Hat', 1, 14], ['barbute', 'Barbute', 11, 32], ['visored-sallet', 'Visored Sallet', 20, 56], ['great-helm', 'Great Helm', 30, 92], ['cinder-helm', 'Cinder Helm', 45, 165], ['titan-helm', 'Titan Helm', 62, 285]]),
  ...line('helm', 'ev', [['leather-cap', 'Leather Cap', 1, 14], ['ranger-hat', 'Ranger Hat', 10, 30], ['wolf-hood', 'Wolf Hood', 19, 54], ['hunter-hood', 'Hunter Hood', 28, 88], ['gloamveil', 'Gloamveil', 44, 160], ['stormcrest', 'Stormcrest', 61, 275]]),
  ...line('helm', 'es', [['circlet', 'Circlet', 3, 8], ['silver-circlet', 'Silver Circlet', 13, 15], ['moon-tiara', 'Moon Tiara', 22, 24], ['riftseer-crown', 'Riftseer Crown', 32, 36, inc('light.radius', 0.1)], ['starglass-diadem', 'Starglass Diadem', 47, 58, inc('light.radius', 0.1)], ['oracles-halo', "Oracle's Halo", 63, 92, inc('light.radius', 0.1)]]),
  ...line('body', 'ar', [['plate-vest', 'Plate Vest', 1, 24], ['ring-mail', 'Ring Mail', 12, 64], ['half-plate', 'Half Plate', 22, 115], ['full-plate', 'Full Plate', 34, 190], ['bastion-plate', 'Bastion Plate', 48, 330], ['ruinforged-plate', 'Ruinforged Plate', 64, 560]]),
  ...line('body', 'ev', [['padded-jacket', 'Padded Jacket', 1, 24], ['studded-leather', 'Studded Leather', 11, 60], ['brigandine', 'Brigandine', 20, 106], ['shadow-coat', 'Shadow Coat', 30, 170], ['nightfeather-coat', 'Nightfeather Coat', 46, 310], ['galeskin', 'Galeskin', 62, 530]]),
  ...line('body', 'es', [['simple-robe', 'Simple Robe', 2, 16], ['acolytes-robe', "Acolyte's Robe", 13, 30], ['runed-robe', 'Runed Robe', 24, 50], ['starweave-vestment', 'Starweave Vestment', 36, 76], ['aurora-vestment', 'Aurora Vestment', 49, 122], ['hollow-star-raiment', 'Hollow Star Raiment', 64, 190]]),
  ...line('gloves', 'ar', [['iron-gauntlets', 'Iron Gauntlets', 1, 8], ['splint-gauntlets', 'Splint Gauntlets', 12, 23], ['knuckled-gauntlets', 'Knuckled Gauntlets', 21, 42], ['ember-gauntlets', 'Ember Gauntlets', 30, 70], ['pylon-grips', 'Pylon Grips', 46, 125], ['colossus-fists', 'Colossus Fists', 62, 215]]),
  ...line('gloves', 'ev', [['rawhide-gloves', 'Rawhide Gloves', 1, 8], ['archers-gloves', "Archer's Gloves", 11, 22], ['lynx-gloves', 'Lynx Gloves', 20, 40], ['gale-wraps', 'Gale Wraps', 28, 66], ['duskhide-gloves', 'Duskhide Gloves', 45, 120], ['whisper-wraps', 'Whisper Wraps', 61, 205]]),
  ...line('gloves', 'es', [['wool-gloves', 'Wool Gloves', 2, 6], ['silk-gloves', 'Silk Gloves', 12, 11], ['glyph-gloves', 'Glyph Gloves', 22, 17], ['conjurer-gloves', 'Conjurer Gloves', 32, 26], ['mirrorweave-gloves', 'Mirrorweave Gloves', 47, 42], ['voidtouch-gloves', 'Voidtouch Gloves', 63, 66]]),
  ...line('boots', 'ar', [['iron-greaves', 'Iron Greaves', 1, 8], ['splint-greaves', 'Splint Greaves', 11, 23], ['soldiers-sabatons', "Soldier's Sabatons", 21, 42], ['warden-boots', 'Warden Boots', 30, 70], ['basalt-treads', 'Basalt Treads', 45, 125], ['gravewell-sabatons', 'Gravewell Sabatons', 62, 215]]),
  ...line('boots', 'ev', [['rawhide-boots', 'Rawhide Boots', 1, 8], ['trail-boots', 'Trail Boots', 10, 22], ['lynx-boots', 'Lynx Boots', 19, 40], ['stalker-boots', 'Stalker Boots', 28, 66], ['duskhide-boots', 'Duskhide Boots', 44, 120, inc('move.speed', 0.04)], ['windrunners', 'Windrunners', 61, 205, inc('move.speed', 0.06)]]),
  ...line('boots', 'es', [['wool-shoes', 'Wool Shoes', 2, 6], ['silk-slippers', 'Silk Slippers', 13, 11], ['glyph-slippers', 'Glyph Slippers', 23, 17], ['riftwalker-slippers', 'Riftwalker Slippers', 32, 26, inc('move.speed', 0.04)], ['mirrorweave-slippers', 'Mirrorweave Slippers', 47, 42, inc('move.speed', 0.05)], ['comet-striders', 'Comet Striders', 63, 66, inc('move.speed', 0.06)]]),
];

export const JEWELLERY_BASES: readonly ItemBase[] = [
  jewel('amulet')({ id: 'coral-amulet', name: 'Coral Amulet', level: 1, base: {}, implicit: [flat('life.regen', 2)] }),
  jewel('amulet')({ id: 'amber-amulet', name: 'Amber Amulet', level: 8, base: {}, implicit: [inc('damage', 0.08)] }),
  jewel('amulet')({ id: 'lapis-amulet', name: 'Lapis Amulet', level: 16, base: {}, implicit: [flat('mana', 25)] }),
  jewel('amulet')({ id: 'lantern-amulet', name: 'Lantern Amulet', level: 30, base: {}, implicit: [inc('light.radius', 0.15), flat('res.chaos', 0.07)] }),
  jewel('amulet')({ id: 'onyx-amulet', name: 'Onyx Amulet', level: 42, base: {}, implicit: [flat('res.fire', 0.08), flat('res.cold', 0.08), flat('res.lightning', 0.08)] }),
  jewel('amulet')({ id: 'riftglass-amulet', name: 'Riftglass Amulet', level: 56, base: {}, implicit: [inc('damage', 0.18)] }),
  jewel('ring')({ id: 'iron-ring', name: 'Iron Ring', level: 1, base: {}, implicit: [flat('added.physical.min', 1, ['attack']), flat('added.physical.max', 4, ['attack'])] }),
  jewel('ring')({ id: 'ruby-ring', name: 'Ruby Ring', level: 5, base: {}, implicit: [flat('res.fire', 0.2)] }),
  jewel('ring')({ id: 'sapphire-ring', name: 'Sapphire Ring', level: 5, base: {}, implicit: [flat('res.cold', 0.2)] }),
  jewel('ring')({ id: 'topaz-ring', name: 'Topaz Ring', level: 5, base: {}, implicit: [flat('res.lightning', 0.2)] }),
  jewel('ring')({ id: 'moonstone-ring', name: 'Moonstone Ring', level: 14, base: {}, implicit: [flat('energy.shield', 12)] }),
  jewel('ring')({ id: 'gold-ring', name: 'Gold Ring', level: 20, base: {}, implicit: [inc('item.rarity', 0.12)] }),
  jewel('ring')({ id: 'prism-ring', name: 'Prism Ring', level: 24, base: {}, implicit: [flat('res.fire', 0.08), flat('res.cold', 0.08), flat('res.lightning', 0.08)] }),
  jewel('ring')({ id: 'amethyst-ring', name: 'Amethyst Ring', level: 36, base: {}, implicit: [flat('res.chaos', 0.14)] }),
  jewel('ring')({ id: 'twin-sun-band', name: 'Twin Sun Band', level: 50, base: {}, implicit: [inc('attack.speed', 0.05), inc('cast.speed', 0.05)] }),
  jewel('belt')({ id: 'leather-belt', name: 'Leather Belt', level: 1, base: {}, implicit: [flat('life', 20)] }),
  jewel('belt')({ id: 'heavy-belt', name: 'Heavy Belt', level: 10, base: {}, implicit: [flat('armour', 40)] }),
  jewel('belt')({ id: 'chain-belt', name: 'Chain Belt', level: 22, base: {}, implicit: [flat('energy.shield', 15)] }),
  jewel('belt')({ id: 'studded-girdle', name: 'Studded Girdle', level: 35, base: {}, implicit: [flat('life', 50)] }),
  jewel('belt')({ id: 'plated-girdle', name: 'Plated Girdle', level: 48, base: {}, implicit: [flat('armour', 150)] }),
  jewel('belt')({ id: 'starbelt', name: 'Starbelt', level: 58, base: {}, implicit: [flat('energy.shield', 45)] }),
];

/** Every equippable base (gems and currency have their own registries). */
export const EQUIPMENT_BASES: readonly ItemBase[] = [...WEAPON_BASES, ...OFFHAND_BASES, ...ARMOUR_BASES, ...JEWELLERY_BASES];
