/**
 * Uniques: fixed, build-defining mods on a known base, with flavour text. Many of them
 * bend a level mechanic (docs/game/levels.md *The 12 designed levels*): the level systems read
 * the same stats (`brazier.selfIgnite`, `well.immune`, ...) from the hero's StatSheet.
 *
 * `level` is the minimum item level to drop and the level requirement. `weight` is
 * relative rarity among the uniques that can drop (default 1; chase uniques lower).
 * `boss`: a trophy, dropped by that boss alone (`DROPS.trophy`), at a level it falls at
 * (`hoarder`: what only that event leaves, now and then).
 */
import { flag, flat, inc, more } from '../../core/mods';
import type { UniqueDef } from '../../core/types';

export const UNIQUES: readonly UniqueDef[] = [
  {
    id: 'emberheart', name: 'Emberheart', base: 'full-plate', level: 34, tags: ['fire', 'mechanic'],
    mods: [flag('brazier.selfIgnite'), more('damage', 0.1, undefined, 'ignited'), inc('brazier.damage', 0.6), flat('life', 60), flat('res.fire', 0.3)],
    flavour: 'The braziers of Embers never go out. Neither does he.',
  },
  {
    id: 'gloomwalker', name: 'Gloomwalker', base: 'stalker-boots', level: 28, tags: ['mechanic', 'speed'],
    mods: [inc('light.radius', -0.3), inc('damage', 0.4, undefined, 'inDark'), inc('move.speed', 0.25, undefined, 'inDark'), flat('evasion', 80)],
    flavour: 'Lanterns are for those who fear what they cannot see.',
  },
  {
    id: 'galecaller', name: 'Galecaller', base: 'galebow', level: 38, tags: ['mechanic', 'projectile'],
    mods: [flat('projectiles', 1, undefined, 'inWind'), inc('projectile.speed', 0.4), inc('wind.resist', -0.5), inc('local.physical', 0.8), inc('local.attack.speed', 0.1)],
    flavour: 'Loose with the gust, and the gust will carry it home.',
  },
  {
    id: 'frostglass-edge', name: 'Frostglass Edge', base: 'arming-sword', level: 16, tags: ['mechanic', 'cold'],
    mods: [flat('shatter.chance', 1), flat('local.added.cold.min', 6), flat('local.added.cold.max', 14), inc('move.speed', 0.2, undefined, 'onIce'), flat('freeze.chance', 0.1)],
    flavour: 'Cut once. The cold does the rest.',
  },
  {
    id: 'thornmothers-embrace', name: "Thornmother's Embrace", base: 'shadow-coat', level: 30, tags: ['mechanic', 'physical'],
    mods: [flag('thorns.immune'), flat('thorns.reflect', 0.5), inc('local.evasion', 1.2), flat('life', 50)],
    flavour: 'The vines know their mother. They part for her children.',
  },
  {
    id: 'stormspire-conductor', name: 'Stormspire Conductor', base: 'stormspire-staff', level: 52, tags: ['mechanic', 'lightning'],
    mods: [flat('pylon.chain', 3), inc('lightning.damage', 0.6), flat('skill.level', 1, ['lightning']), flat('shock.chance', 0.2), inc('cast.speed', 0.12)],
    flavour: 'Every spire on the hill hums when it passes.',
  },
  {
    id: 'mirestride', name: 'Mirestride', base: 'warden-boots', level: 30, tags: ['mechanic', 'speed'],
    mods: [flag('mire.immune'), inc('haste.duration', 1), inc('move.speed', 0.15), inc('local.armour', 0.9)],
    flavour: 'The bog swallowed a hundred men. It spat this one out.',
  },
  {
    id: 'second-voice', name: 'The Second Voice', base: 'lapis-amulet', level: 40, tags: ['mechanic'],
    mods: [flag('echo.repeatsSkills'), more('echo.damage', 0.3), inc('echo.delay', -0.25), flat('mana', 40)],
    flavour: 'Say it once. Hear it twice. Mean it both times.',
  },
  {
    id: 'gatewardens-key', name: "Gatewarden's Key", base: 'gold-ring', level: 36, tags: ['mechanic'],
    mods: [inc('gate.damage', 0.5), inc('cooldown.recovery', 0.15), inc('move.speed', 0.1, undefined, 'recentlyGated'), flat('res.chaos', 0.15)],
    flavour: 'It opens every door, and none of them lead home.',
  },
  {
    id: 'bloodmoon-chalice', name: 'Bloodmoon Chalice', base: 'bone-wand', level: 44, tags: ['mechanic', 'fire'],
    mods: [inc('explosion.damage', 0.8), flat('life.onKill', 20), inc('damage', 0.3, ['spell']), inc('area', 0.15)],
    flavour: 'Drink deep when the moon is red. Then run.',
  },
  {
    id: 'gravewell-anchor', name: 'Gravewell Anchor', base: 'heavy-belt', level: 46, tags: ['mechanic'],
    mods: [flag('well.immune'), inc('armour', 0.3), flat('life', 50), inc('knockback', -0.5)],
    flavour: 'Some things refuse to fall. This is one of them.',
  },
  {
    id: 'collapse-runner', name: 'Collapse Runner', base: 'rawhide-boots', level: 24, tags: ['mechanic', 'speed'],
    mods: [inc('move.speed', 0.3), inc('collapse.bonusLoot', 0.5), flag('collapse.fallImmune'), flat('life', -20)],
    flavour: 'Never look back. There is nothing back there anymore.',
  },
  {
    id: 'lantern-of-the-lost', name: 'Lantern of the Lost', base: 'lens-focus', level: 30, tags: ['mechanic', 'light'],
    mods: [inc('light.radius', 0.5), inc('lantern.duration', 1), flat('mana', 60), inc('local.energy.shield', 0.8)],
    flavour: 'Lit by the last traveller who needed it. Pass it on.',
  },
  {
    id: 'riftlight-crown', name: 'Riftlight Crown', base: 'riftseer-crown', level: 60, weight: 0.3, tags: ['skill'],
    mods: [flat('skill.level', 1), inc('local.energy.shield', 1.5), inc('light.radius', 0.25), flat('mana', 50)],
    flavour: 'The rift remembers every king it ever crowned.',
  },
  {
    id: 'ashen-fang', name: 'Ashen Fang', base: 'kris', level: 18, tags: ['fire', 'ailment'],
    mods: [flat('ignite.chance', 0.25), inc('fire.damage', 0.4), flat('local.added.fire.min', 8), flat('local.added.fire.max', 16), inc('local.attack.speed', 0.1)],
    flavour: 'Forged in Embers, quenched in blood.',
  },
  {
    id: 'widowmaker', name: 'Widowmaker', base: 'executioner-axe', level: 35, tags: ['crit', 'physical'],
    mods: [flat('crit.multi', 0.5), flat('life.leech', 0.012), inc('local.physical', 1.4), inc('local.crit.chance', 0.4)],
    flavour: 'It has never needed a second swing.',
  },
  {
    id: 'starfall', name: 'Starfall', base: 'crystal-sceptre', level: 26, tags: ['spell', 'elemental'],
    mods: [inc('cast.speed', 0.15), inc('fire.damage', 0.3), inc('cold.damage', 0.3), inc('lightning.damage', 0.3), flat('projectiles', 1, ['spell'])],
    flavour: 'Wish on it. It will answer, loudly.',
  },
  {
    id: 'iron-saint', name: 'The Iron Saint', base: 'tower-shield', level: 34, tags: ['defence', 'block'],
    mods: [flag('block.spells'), flat('local.block', 0.06), flat('res.fire', 0.15), flat('res.cold', 0.15), flat('res.lightning', 0.15), inc('move.speed', -0.05)],
    flavour: 'Saints are made of faith. This one was made of iron.',
  },
  {
    id: 'quickfletch', name: 'Quickfletch', base: 'hide-quiver', level: 12, tags: ['projectile', 'speed'],
    mods: [inc('attack.speed', 0.15, ['projectile']), flat('projectiles', 1, ['attack']), inc('damage', -0.15, ['projectile'])],
    flavour: 'Two arrows in the air before the first one lands.',
  },
  {
    id: 'bonechime', name: 'Bonechime', base: 'bone-wand', level: 20, tags: ['minion'],
    mods: [flat('skill.level', 2, ['minion']), inc('damage', 0.4, ['minion']), inc('minion.life', 0.3), flat('mana', 30)],
    flavour: 'They hear it, wherever they were buried.',
  },
  {
    id: 'heartseeker', name: 'Heartseeker', base: 'iron-ring', level: 22, tags: ['crit', 'life'],
    mods: [flat('life.leech', 0.008), inc('crit.chance', 0.3), flat('crit.multi', 0.2), flat('life', 20)],
    flavour: 'It always knows where the heart is.',
  },
  {
    id: 'goldtooth', name: 'Goldtooth', base: 'gold-ring', level: 20, tags: ['find'],
    mods: [inc('gold.find', 0.6), inc('item.rarity', 0.2), flat('life', -15), flat('res.chaos', -0.1)],
    flavour: 'Bit a coin to test it. Kept the coin. Kept the tooth.',
  },
  {
    id: 'weeping-moon', name: 'The Weeping Moon', base: 'war-hammer', level: 32, tags: ['area', 'physical'],
    mods: [inc('knockback', 0.5), inc('area', 0.25), more('damage', 0.2, undefined, 'lowLife'), inc('local.physical', 1.2)],
    flavour: 'It falls slowly, and then all at once.',
  },
  {
    id: 'mantle-of-storms', name: 'Mantle of Many Storms', base: 'starweave-vestment', level: 36, tags: ['lightning', 'spell'],
    mods: [flat('res.lightning', 0.4), flat('added.lightning.min', 4, ['spell']), flat('added.lightning.max', 40, ['spell']), flat('shock.chance', 0.15), inc('local.energy.shield', 1)],
    flavour: 'Woven on Stormspire, between strikes.',
  },
  {
    id: 'kingsbane', name: 'Kingsbane Gauntlets', base: 'ember-gauntlets', level: 30, tags: ['attack', 'physical'],
    mods: [inc('attack.speed', 0.1), flat('added.physical.min', 6, ['attack']), flat('added.physical.max', 12, ['attack']), flat('life.onKill', 15), inc('local.armour', 0.8)],
    flavour: 'Three crowns rolled under these knuckles.',
  },
  {
    id: 'hollow-halo', name: 'Hollow Halo', base: 'hunter-hood', level: 28, tags: ['mana'],
    mods: [inc('mana.cost', -0.3), inc('life', -0.1), inc('mana.regen', 0.6), inc('local.evasion', 1)],
    flavour: 'There is nothing inside. That is the point.',
  },
  {
    id: 'cinderwake', name: 'Cinderwake', base: 'riftwalker-slippers', level: 32, tags: ['fire', 'speed', 'mechanic'],
    mods: [inc('move.speed', 0.2), flat('ignite.chance', 0.15), inc('brazier.area', 0.4), flat('res.fire', 0.25)],
    flavour: 'Every step a spark. Every spark a brazier waiting.',
  },
  {
    id: 'pact-of-the-abyss', name: 'Pact of the Abyss', base: 'coral-amulet', level: 42, weight: 0.5, tags: ['chaos'],
    mods: [inc('chaos.damage', 0.5), flat('res.chaos', 0.3), flat('skill.level', 1, ['chaos']), flat('life.regen', -10)],
    flavour: 'Sign here. And here. And here, in red.',
  },
  {
    id: 'featherfall-sash', name: 'Featherfall Sash', base: 'leather-belt', level: 14, tags: ['mechanic'],
    mods: [flag('collapse.fallImmune'), inc('dodge.recovery', 0.3), flat('life', 30), inc('wind.resist', 0.3)],
    flavour: 'The floor gave way. She did not.',
  },
  {
    id: 'twinfang', name: 'Twinfang', base: 'riftsteel-blade', level: 50, weight: 0.5, tags: ['attack', 'mechanic'],
    mods: [more('echo.damage', 0.5), inc('local.attack.speed', 0.2), inc('local.physical', 1.1), flat('life.leech', 0.006)],
    flavour: 'One blade for you. One for the echo.',
  },
  {
    id: 'dawnbreaker', name: 'Dawnbreaker', base: 'kite-shield', level: 10, tags: ['light', 'defence'],
    mods: [inc('light.radius', 0.4), flat('res.fire', 0.2), flat('res.cold', 0.2), flat('life', 30), inc('damage', 0.2, undefined, 'inDark')],
    flavour: 'Raise it, and the Gloom remembers morning.',
  },
  {
    id: 'pilgrims-staff', name: "Pilgrim's Staff", base: 'gnarled-staff', level: 3, tags: ['starter'],
    mods: [inc('move.speed', 0.1), flat('mana', 25), flat('life', 25), inc('damage', 0.25, ['spell'])],
    flavour: 'It has walked further than any of its owners.',
  },
  // ------------------------------------------------ rules a build is made of
  {
    id: 'everburning-cask', name: 'Everburning Cask', base: 'leather-belt', level: 5, tags: ['life'],
    mods: [flat('flask.charges', 1), inc('flask.fill', 0.3), flat('life', 15)],
    flavour: 'Drink it to the last drop. There is no last drop.',
  },
  {
    id: 'drumbeat-grips', name: 'Drumbeat Grips', base: 'rawhide-gloves', level: 7, tags: ['attack', 'speed'],
    mods: [flat('charge.onHit', 0.08, ['frenzy']), flat('frenzy.max', 1), inc('attack.speed', 0.06), inc('local.evasion', 1)],
    flavour: 'Faster. Faster. The drum does not tire; why should you?',
  },
  {
    id: 'headsmans-due', name: "Headsman's Due", base: 'woodsplitter', level: 8, tags: ['attack', 'physical'],
    mods: [flag('cull'), inc('local.physical', 0.8), flat('life.onKill', 8)],
    flavour: 'He was paid by the head. He was a rich man.',
  },
  {
    id: 'left-hand-path', name: 'The Left-Hand Path', base: 'hatchet', level: 10, tags: ['attack', 'speed'],
    mods: [inc('damage', 0.35, ['dualwield']), inc('attack.speed', 0.12, ['dualwield']), flat('block', 0.05, ['dualwield']), inc('local.physical', 0.6)],
    flavour: 'It was made without its twin. Find it one.',
  },
  {
    id: 'steadfast-treads', name: 'Steadfast Treads', base: 'iron-greaves', level: 9, tags: ['defence'],
    mods: [flat('avoid.stun', 0.5), flat('avoid.freeze', 0.5), inc('local.armour', 1.2), inc('move.speed', 0.08)],
    flavour: 'Push. Go on. Push.',
  },
  {
    id: 'cinderfrost', name: 'Cinderfrost', base: 'driftwood-wand', level: 9, tags: ['spell', 'fire', 'cold'],
    mods: [flat('convert.cold.fire', 0.5), flat('ignite.chance', 0.12), flat('chill.chance', 0.12), inc('damage', 0.3, ['spell'])],
    flavour: 'It burned so cold that nobody could agree which it was.',
  },
  {
    id: 'spellturn-gloves', name: 'Spellturn Gloves', base: 'wool-gloves', level: 10, tags: ['spell', 'block'],
    mods: [flat('spell.block', 0.18), inc('cast.speed', 0.08), inc('local.energy.shield', 1.5)],
    flavour: 'Catch it. Now throw it back.',
  },
  {
    id: 'crowded-grave', name: 'The Crowded Grave', base: 'circlet', level: 12, tags: ['minion'],
    mods: [flat('minions', 1), inc('minion.speed', 0.15), more('minion.life', -0.15), inc('local.energy.shield', 1)],
    flavour: 'They dug it for one. They were not consulted.',
  },
  {
    id: 'twinned-fletching', name: 'Twinned Fletching', base: 'recurve-bow', level: 16, tags: ['attack', 'projectile'],
    mods: [flat('fork', 1, ['projectile']), inc('local.physical', 0.9), more('damage', -0.1, ['projectile'])],
    flavour: 'Every arrow it looses has somewhere else to be.',
  },
  {
    id: 'needles-eye', name: "Needle's Eye", base: 'amber-amulet', level: 18, tags: ['elemental', 'crit'],
    mods: [flat('pen.fire', 0.1), flat('pen.cold', 0.1), flat('pen.lightning', 0.1), inc('crit.chance', 0.25)],
    flavour: 'There is always a gap. Look through this.',
  },
  {
    id: 'echoing-locket', name: 'The Echoing Locket', base: 'lapis-amulet', level: 20, tags: ['spell'],
    mods: [flat('repeats', 1, ['spell']), more('damage', -0.35, ['spell']), inc('mana.cost', 0.25)],
    flavour: 'Open it and hear yourself, a moment ago.',
  },
  {
    id: 'stormglass-crown', name: 'Stormglass Crown', base: 'iron-hat', level: 22, tags: ['defence', 'res'],
    mods: [flat('res.max.elemental', 0.03), flat('res.elemental', 0.12), inc('local.armour', 3)],
    flavour: 'Lightning struck the king nine times. He asked for a tenth.',
  },
  // ------------------------------------------------ trophies: one from each boss of the designed levels
  {
    id: 'emberhide-wraps', name: 'Emberhide Wraps', base: 'iron-gauntlets', level: 3, boss: 'vorgath', tags: ['fire', 'attack'],
    mods: [flat('ignite.chance', 0.15), flat('added.fire.min', 2, ['attack']), flat('added.fire.max', 5, ['attack']), flat('res.fire', 0.2), inc('brazier.damage', 0.3)],
    flavour: 'Still warm. Still angry.',
  },
  {
    id: 'swallowed-light', name: 'The Swallowed Light', base: 'coral-amulet', level: 5, boss: 'nyx-hollow', tags: ['light'],
    mods: [inc('damage', 0.3, undefined, 'inDark'), inc('light.radius', 0.25), flat('life.onKill', 5), flat('mana', 15)],
    flavour: 'The last lantern it ate is still burning in there.',
  },
  {
    id: 'galemothers-plume', name: "Gale Mother's Plume", base: 'leather-cap', level: 7, boss: 'skraal', tags: ['speed', 'projectile'],
    mods: [inc('move.speed', 0.08), inc('projectile.speed', 0.25), inc('damage', 0.15, ['projectile']), inc('wind.resist', 0.4), inc('local.evasion', 1.2)],
    flavour: 'It points into the wind, and leans.',
  },
  {
    id: 'matriarchs-shard', name: "Matriarch's Shard", base: 'shiv', level: 9, boss: 'kryssa', tags: ['cold', 'crit'],
    mods: [flat('local.added.cold.min', 4), flat('local.added.cold.max', 10), flat('freeze.chance', 0.12), flat('shatter.chance', 0.4), inc('local.physical', 0.5)],
    flavour: 'Break it and there are only more of them.',
  },
  {
    id: 'rootbound-girdle', name: 'Rootbound Girdle', base: 'leather-belt', level: 11, boss: 'bramblemaw', tags: ['life', 'defence'],
    mods: [flat('life', 40), flat('life.regen', 6), flat('thorns.reflect', 0.25), inc('flask.effect', 0.2)],
    flavour: 'Buckle it, and something underground takes hold.',
  },
  {
    id: 'crown-of-antlers', name: 'Crown of Antlers', base: 'iron-hat', level: 13, boss: 'volthorn', tags: ['lightning'],
    mods: [flat('chain', 1, ['lightning']), inc('lightning.damage', 0.25), flat('shock.chance', 0.1), flat('res.lightning', 0.2), inc('local.armour', 1.5)],
    flavour: 'Wear it on a hill, in a storm, once.',
  },
  {
    id: 'sovereigns-slick', name: "Sovereign's Slick", base: 'rawhide-boots', level: 15, boss: 'gulgoth', tags: ['chaos', 'speed'],
    mods: [flag('mire.immune'), flat('poison.chance', 0.2), inc('poison.damage', 0.3), inc('move.speed', 0.12), flat('res.chaos', 0.1)],
    flavour: 'They never dry. You get used to it.',
  },
  {
    id: 'twice-struck-band', name: 'Twice-Struck Band', base: 'iron-ring', level: 17, boss: 'aurelion', tags: ['attack'],
    mods: [flat('repeats', 1, ['strike']), more('damage', -0.35, ['strike']), more('echo.damage', 0.3)],
    flavour: 'Forged on two anvils, or on one, twice.',
  },
  {
    id: 'wardens-carapace', name: "Warden's Carapace", base: 'plate-vest', level: 19, boss: 'xal-vey', tags: ['defence'],
    mods: [flat('life', 45), inc('local.armour', 4), inc('cooldown.recovery', 0.1), inc('gate.damage', 0.35)],
    flavour: 'It has stood on both sides of every door.',
  },
  {
    id: 'red-moon-talon', name: 'Red Moon Talon', base: 'kris', level: 21, boss: 'sanguine', tags: ['attack', 'physical'],
    mods: [flat('bleed.chance', 0.3), inc('bleed.damage', 0.5), flat('life.leech', 0.01), inc('local.physical', 1)],
    flavour: 'It keeps the wound open so the moon can see in.',
  },
  {
    id: 'hollow-star', name: 'The Hollow Star', base: 'twig-focus', level: 23, boss: 'vexithas', tags: ['spell', 'cold', 'chaos'],
    mods: [inc('area', 0.2), flat('skill.level', 1, ['spell']), inc('damage', 0.2, ['area']), inc('local.energy.shield', 2)],
    flavour: 'Something was in the middle of it. It is not there now.',
  },
  {
    id: 'titans-keystone', name: "Titan's Keystone", base: 'maul', level: 25, boss: 'korrak', tags: ['attack', 'physical', 'area'],
    mods: [inc('local.physical', 2), inc('area', 0.25), inc('stun.duration', 0.4), flag('collapse.fallImmune')],
    flavour: 'Pull it out and the whole ruin comes down. He tried.',
  },
  // ------------------------------------------------ out of the Hoarder's sack (levels/events/hoarder.ts), and out of nothing else
  {
    id: 'bottomless-sack', name: 'The Bottomless Sack', base: 'leather-belt', level: 6, boss: 'hoarder', tags: ['find', 'speed'],
    mods: [inc('item.quantity', 0.12), inc('gold.find', 0.35), inc('move.speed', 0.08), flat('life', -10)],
    flavour: 'There is somebody’s hat in there. Somebody is still wearing it.',
  },
];
