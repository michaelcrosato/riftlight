# Build systems: charges, curses, totems, traps, auras, minions

What the deep end of the tree and the build-defining loot plug into. Each is a small module in
`combat/`, and each is visible: pips, runes, totems, traps and the mana globe say what is going on.

| system | where | stats | what it does |
| --- | --- | --- | --- |
| charges | `combat/charges.ts` (`Actor.charges`) | `endurance.max`, `frenzy.max`, `power.max` (+ base 3), `charge.duration` (base 10 s), `charge.onKill` / `onHit` / `onCrit` / `onStun` (chances, scoped by the charge's tag: `flat('charge.onKill', 0.1, ['frenzy'])`) | per charge: endurance 4% physical reduction and +4% elemental resistances; frenzy 4% more damage, 4% attack and cast speed; power 40% increased crit chance, +5% crit multiplier. One timer per kind, refreshed on gain; the `charges` stat source. Pips orbit the hero (orange, lime, cyan; one height per kind) and the HUD buff row shows each kind with its count |
| curses | `combat/curses.ts` (`Actor.curses`), `combat/deliveries/curse.ts` | `curse.count` (+ base 1 per target), `curse.effect`, `curse.duration`, `curse.immune` | a curse gem hexes an area at the aim point; each enemy inside gets the curse as a `curse:<id>` source. The oldest of a caster's curses makes way past its limit. Cursed actors stand on a turning rune circle in the curse's colour, with a shard over the head and a tint. `curse.immune` (Hexproof and Juggernaut elites, a corruption) shrugs them off; a Hexer elite curses the hero (Enfeeble) |
| totems | `combat/totems.ts` | `totem.count` (+ base 1), `totem.life` (60% of yours), `totem.speed` (planting) | a totem support makes the skill plant a carved pole that casts it at the nearest enemy in reach, for 12 s × duration, with a snapshot of your stats; monsters can break it. Its hits carry `totem` (Ancestral Bond's `cannotDealDamage.self` spares them); its kills count for you, as your minions' and your traps' do (`Actor.onKill`: what you gain on kill) |
| traps | `combat/deliveries/trap.ts` | `trap.count` (+ base 3 armed), `trap.speed` (throwing), `trap.arm` | trap and mine skills, and any skill with the Trap support: thrown at the aim, armed, sprung by the first enemy that comes near. A supported skill is released from the trap at that enemy (a stand-in caster with your live sheet, `proxyOf`) |
| auras | `combat/deliveries/aura.ts`, `Actor.reserve` | `mana.reservation`, `aura.effect`, `aura.radius`, `auras.selfOnly` | an aura gem's `reserve` (Haste 25%, Wrath 35%, Determination 40%) × the supports' cost multipliers (Enlighten) × `mana.reservation` is held while it is on, instead of a cost per toggle; it won't turn on without room. Blood Magic reserves life. The mana globe seals the reserved share off. One that is on is the bar's (`Aura.refit`, each time the hero's skills are resolved): its gem taken out it goes off, with other links, a gem level or other gear it goes on with those, and it goes off where the pool has no room for it any more. It stays on from stage to stage, through a fall and in the save (`RealHero.auras`, `Combat.resume`): only its key, its gem or the pool switches it off |

Gems that use them: **Vulnerability**, **Elemental Weakness**, **Enfeeble**, **Temporal Chains**
(curses), **Discharge** (spends every charge: 60% more damage per charge), **Enduring Cry**
(+2 endurance), **Frenzy Strikes** (a frenzy charge on a quarter of hits), **Wrath** and
**Determination** (auras); supports **Spell Totem**, **Ballista Totem**, **Trap**, **Power Charge
on Critical**, **Endurance Charge on Melee Stun**, **Frenzy Charge on Hit**. A support's
`placement: 'totem' | 'trap'` turns its skill into one (`ResolvedSkill.placement` and `.inner`).

**Triggers**: a support's `trigger: 'crit' | 'hurt'` (Cast on Critical, Cast when Hurt) has the linked
spell cast itself too, free and at once, when another skill of its caster crits, or each time a fifth of
their life is gone; at most every `TRIGGER.again` seconds, and what it does sets nothing off in turn
(`HeroController.castThemselves`; its hits carry `triggered`).

**Minions** (`combat/minions.ts`) walk the stage as everyone does, and step to their owner's side when
left behind or walled off. `CombatOptions.minionBody` gives them bodies: in the game a skeleton and a
spectre from the monster generator (`wire/raised.ts`); without it, boxes.

Smaller stats: `<ailment>.duration` (`stun.duration`: the support above, Might passives) scales
that ailment's duration; attacks carry the equipped weapon's class as a tag (`weapon.axe` →
`axe`, `weapon.twohand` → `twohand`, two weapons `dualwield`: `WEAPON_CLASS_TAGS`), so class-scoped passives reach them;
`thorns.reflect` deals that share of melee damage taken back to the attacker; `action.speed`
(base 1) slows everything an actor does (Temporal Chains).

`npm run test:e2e -- riftlight-builds` shows each of them in the arena and a mechanic affix in
level 1, with frames in `.scratch/e2e/riftlight-builds-*.png`; `combat/builds.arena.test.ts` and
`builds.level.test.ts` play them headless, and `combat/builds.test.ts` and `levels/affixes.test.ts`
pin the numbers.
