# Attacks: what a monster does to the hero

To add or change an attack of a monster or a boss, this page is enough: where it is, the rules it
keeps, and how to test and see it. Generator, brains and elites: docs/game/monsters.md; a boss's phases
and script: docs/game/bosses.md; the hero's skills: docs/game/combat.md *Add a skill*.

## Where an attack is

| what | where |
| --- | --- |
| the attack: role, range, cooldown, wind-up (`castTime`), clip, delivery, effects, sign, look | `MONSTER_SKILLS`, `monsters/brains/skills.ts` |
| who has it | `skills` of an archetype, `monsters/brains/archetypes.ts` |
| a boss's own: a pattern that comes with the blow of a skill it borrows | `BOSS_ATTACKS`, `monsters/bosses/attacks.ts`; the pattern in `wire/hazards.ts` |
| how it reaches people: strike, slam, nova, projectile, dash, spikes, curse… | `Delivery` (`core/types.ts`), a runtime each in `combat/deliveries/` |
| from the brain's choice to the blow: sign, wind-up, clip, release | `MonsterUnit` (`wire/monsters.ts`): `showTelegraph`, `useSkill`, `release` |

The brain starts a skill when its target is `minRange` to `range` metres off, edge to edge, in sight, and
no farther than its sign reaches; ranges and signs grow with the square root of its scale. Of several it takes
the one whose `role` scores most (`decide`, `brains/brain.ts`). `anim` is a clip every body plan can play
(`ATTACK_ANIMS`; a new one is a template in `ACTIONS`, `anim/actions.ts`, with a `hit` frame: the blow
lands there).

**A new delivery** is an entry of the `Delivery` union and a runtime in `combat/deliveries/`.
`npm run typecheck` then names every other place that must know it (which sign it lands on, how it is
fitted to that, its scaling, its DPS, what the death screen calls it), and
`wire/levelGpu.headless.test.ts` a mesh whose shader the loading screen must build (`fightKinds`).

- **A save-state** keeps a delivery by its `save()`: `{ ...this.saved(), …its own plain data }`. `RESTORE`
  makes it again from that, with its meshes and none of its start-up. Cast it in the scripted fight of
  `combat/saved.test.ts`, which goes red until every delivery is in it.
- **An online round** needs nothing: the host tells every copy each skill and sign as it starts
  (docs/game/shared-world.md). A new request to the world is a `MonsterEvent`, told the same way.

## Fair fights

What a player may rely on (`wire/fair*.test.ts`, `actors/status.test.ts` and `combat/worth.headless.test.ts`
hold it):

- **What hits is what was shown**, to where someone's feet stand and no further (`covers`,
  `combat/footprint.ts`): an area its circle; a shot, a charge or a row of spikes its line; a swing its arc,
  wherever whoever strikes has been shoved by then (`CastOptions.within`, `onTarget` in
  `wire/monsters.ts`); a hazard's strike, wave, beam or patch as it is drawn. Nobody starts what would land
  short of its target (`MonsterBrain.farthest`). At most four long shots or shells are aimed at once
  (`MOST_AIMED`).
- **What hurts a lot shows itself first.** Between a sign on the ground and its blow there are never
  less than `WIRE_TUNING.warn.least` seconds (0.45), however fast whoever strikes is. Only a light swing or
  bolt of an ordinary monster has no sign (it reaches from the edge of its body); every blow of a boss
  has one (`heavySign`), for a swing the half circle before it: step back out of it, or run round. It takes as
  long as stepping out from the boss's very feet does (`stepBack`), however large or enraged it is.
  `wire/fair.signs.headless.test.ts` has every archetype fight with its brain on, rare, as big as a boss, and
  enraged, and looks for a sign under each blow.
- **A sign lies till its blow has landed**, whatever its monster does next (`MonsterUnit.landing`), and
  **who falls takes the blow along**: the sign goes, and no spike, shot, shell or pattern of it comes (a light
  bolt with no sign, once thrown, flies on). A
  boss's pattern comes with the blow it winds up for, later when that is slowed.
- **Walls stop everything**: shots, curses, minions, totems; a blast, a wave, a beam, a gale or a pull
  reaches whom no wall hides from where it starts (`Hazards.victims`, a level's own blasts `inBlast`),
  and its sign leaves out the floor behind (`wallCut`, `combat/telegraph.ts`). Nobody notices, shoots at,
  calls lightning on or stages a boss's attack for whom a wall hides from it: it comes round (`seek`).
- **Freeze and stun** come from a real share of the target's life (`stun.threshold`, `freeze.threshold`,
  base 1), and leave a pause before the next (`stop.recovery`: the hero 0.8 s, a boss 4 s).
- **Hit-stop** holds a body at most `HIT_STOP.most` frames in half a second (a boss `HIT_STOP.boss`),
  so many small hits don't freeze a fight; statuses run on through it.
- **Damage over time** is resisted once and amplified once; of one ailment only the strongest acts
  (poison alone stacks, to `AILMENT_STACKS`). Its bonuses are scoped by the ailment's id.
- **Thorns** prick once per `THORNS_EVERY`, for at most 5% of the attacker's life from a monster.
- **One volley** gives a target its first projectile whole and `VOLLEY_REPEAT` of each after it.
- **What costs mana is worth it**: every skill that deals damage does more than the free attack on one foe,
  on three abreast or on eight all around (not Molten Shell, Dash, nor Discharge with no charges).
- **A boss's phases come in turn and are seen**, however strong the hero and whatever state it is in:
  nothing takes its life below a phase's line before that phase has begun (`Actor.floor`), and then it
  shakes off what holds it, takes 80% less for 2.5 s and blinks (`WIRE_TUNING.monster.steeled`); the next
  waits till that is over. So no one blow fells a boss: a test does with `actor.die(by)`.
- **Arriving**: nobody stands within `QUIET` metres' walk of the entrance or in plain view that near,
  nobody notices from farther than `NOTICES` (16 m), a hero who has done nothing yet isn't noticed at
  all, and nothing hurts them for `ARRIVAL` seconds (`HeroPort.shelter`).

## Signs on the floor

`telegraph: { shape, size, width, at }` of a skill is where it lands, as big as it is drawn: that sets the
reach, whatever the delivery's own. `combat/telegraph.ts` draws it (`createTelegraph(shape, colour)`): a
2 px rim and a stippled sweep whose front meets the rim on the hit frame, blinking hot in the last 20%,
coloured by damage type (`DAMAGE_WORLD_COLORS`), under the actors. `{ cut: wallCut(wall, middle, size) }`
leaves out the floor a wall hides; `createWave` is a band rolling out; `{ zone: true }` is the calm look for
lasting hazards; `tint(type)` recolours one once its attack is known. A mesh that comes out of the ground or
flies needs something that shines (`glow`, `combat/visuals.ts`): stone alone is lost on a floor of its colour.

## Test and look at an attack

1. **Test it.** Copy `monsters/attack.headless.test.ts`: `rl.spawn({ archetype, plan, elite, rank, x, z })`
   puts the monster you mean 3 m from the hero, or at x, z (in a wall: on the floor beside it; its `at` says
   where), `rl.attack(id, 'slam')` has it attack now and answers `true`, or what keeps it from that, and
   `rl.dev.ai = false` keeps everything else still. Step past the arrival first (its card is on screen for
   some seconds), then on, and ask the game what happened. Then add it where its kind is tested:
   `wire/fair.shown.test.ts` (its sign, to the edge and not past it).
2. **To try something** with no test file: `npm run headless -- .scratch/try.ts` (docs/engine/headless.md).
3. **Look at it**, staged the same way in the real renderer (10 s). `.scratch/look/all.png` shows the
   frames side by side: does the warning read on this floor, does the hit land inside it? Look on a dark
   floor and a bright one (depths 1, 4, 7).

   ```bash
   npm run look -- "?game=riftlight" --frames 20,50,70 --do "rl.newRun({ seed: 1 }); await rl.enterDepth(4);
     rl.dev.ai = false; engine.step(300); const m = rl.spawn({ archetype: 'tank' }); return rl.attack(m.id, 'slam')"
   ```
4. If its damage changed, or who has it: `npm run balance -- --depths 1-12`, and `npm run trial -- check`.
   An archetype's skills are its bosses' too: `bosses/hints.headless.test.ts`.
