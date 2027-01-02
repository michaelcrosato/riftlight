# One shared world: a level several copies play (`src/riftlight/session/shared.ts`, `remote.ts`)

What a 52in1 round is, its modes and its checks: docs/game/session.md. A new attack, elite mod or boss
pattern needs nothing here as long as the unit starts it: skills, signs, states and requests to the world
(`MonsterObserver`) reach every copy by themselves.

## A hero between copies (`session/remote.ts`)

**Every copy owns its own hero.** It moves, fights, is hit and falls there alone, on its player's
screen, whoever hosts. Thirty times a second that copy tells the others what it did and where it stood:
a `HeroStep` (`HeroFeed`: the game time, the intent's move and aim, what it began since the last one
(`HeroPort.began`: a swing, a dodge, a skill), what it holds, its life, and its place), sent with
`session.step`, so none is lost and none holds the rest up.

In the other copies each of them is a hero that **follows** (`HeroPort.follow`; `RemoteHero`,
`OtherHeroes`): it begins what its own copy began, a little behind time (one `RemoteClock` a player,
as short as the network allows), and is nudged toward where it really stands (put there at once when
more than 2.5 m off). So it runs, swings and dodges exactly as its player did, with the same clips and
skills. Without steps for half a second it stands still; a fallen one lies a moment, and is hidden until
its player rises. Every display frame each copy says where it draws every player (`session.drawn`),
which 52in1's harness measures.

## The host and its clients (`session/shared.ts`)

- **The host** (`HostWorld`) runs the monsters for real, against every player's hero (its own, and the
  others' following their copies in the level's combat world: `CombatWorld` holds several heroes, the
  player's own first). Monsters chase the nearest hero (the level's flow field leads to every hero:
  `LevelNav.setTargets`), and each hero wakes what it walks into (`LevelContext.heroes`). It sends a
  stream, the frame of the world (`WorldFrame`: as many monsters as fit one packet, those that matter most
  now and were told longest ago first, with place, facing and life; the score; the damage
  numbers), and as they happen (`LevelStage.observer`) what its monsters start: skills, telegraphs, what
  their brains ask of the world (an elite's nova, a boss's pattern). An add with its genome, a death and what
  goes off in the level (below) go reliably.
- **What goes off once is decided once.** A shrine, a lantern, a brazier: `MechanicLevel.decide` asks the
  level whether this copy may set it off. In a game of one's own always; here only in the host's, where
  every hero walks (`everyone`: its own and those that follow), which tells the others which, and the
  players who have what it gives (`SharedLevel.tell`, `HostMessage.f`): there `Level.told` has the same
  happen. In co-op that is everyone, as on a couch; in versus whoever took it. So a shrine's strength is on
  a hero in its player's copy and in the host's, where its blows count, or in neither. A guest's blow on a
  brazier waits for the host as one on a monster does. The round's depths have Embers, Gloom and Gale
  (wind by the clock: the known gap below); another mechanic there has to decide its own this way first
  (`decided.test.ts` lists them).
- **The end is decided once too** (`HostWorld.decided`): when the boss falls, or at time-up. In co-op a team
  win (`won: true`) or loss, standings by kills (`killStandings`); in versus (`info.play`) no team result,
  standings by points (`versusScores`: kills, and `BOSS_POINTS` shared out by the boss's life each took).
  From then on nothing counts and nobody is hurt (`LevelStage.settle`), the last word on the world goes to
  every copy (`Last`: who still stands and with what life, the score), which puts right whatever was
  lost on the way, and the hub ends the round once all have it (`session.finish`'s `last`:
  docs/engine/hub.md). The last thing everyone sees is the same: the boss down, the same score.
- **A client** (`ClientWorld`) builds the same level from the same seed (the same monsters with the
  same ids), then makes every monster a **puppet** (`MonsterUnit.makePuppet`: no brain; it walks to
  the host's pose and starts what the host starts, enraged or in a frenzy when that is, so wind-ups,
  telegraphs and projectiles are the host's). They land here, on this copy's hero alone: what a player sees is what hits them, and a dodge
  that worked on their screen worked. Its hero's hits show at once (a puppet returns the damage it
  would take, flashes, and shows the number) and take life when the host says so. An add the host makes
  joins by its genome (`LevelStage.spawnPuppet`); a puppet makes none itself. Who has fallen is forgotten
  at once (`ClientWorld.fell`). An attack
  told while the copy's last one is still ending starts all the same (`replaySkill`). On the host a boss's
  patterns and its brood go for the hero it is after (`MonsterUnit.quarry`), another copy's too; on the
  other copies what a boss drops falls by that copy's own hero.
- **A server** (the hub's copy with no player of its own) is a host whose own hero sits the round
  out (hidden, out of the fight); its camera follows the first player.
- In a shared world nobody gains experience (the host's hero would outgrow the others'), and
  nothing drops (`LevelSpec.spoils: false`: the score is kills; a drop is no one's), so no chest stands
  there: a shrine does, in its place, and none that is good for loot and levels alone; in every other round,
  and in a trial from the board, gold and globes alone (`LevelDeps.things`: nobody there could pick a thing
  up, wear or keep it). A kill counts for the
  hero behind it: its minions', totems' and traps' too, and where nobody's blow made it (a void, a
  brazier's blast, the fire it left) for whoever hit it, or struck the brazier, last (`LevelStage.owes`).
- **The score in versus** is on the HUD all along (`SharedWorld.strips`, `ui/hud.ts` `drawScore`): a strip a
  player, one's own first and framed, the total in gold for whoever leads, beside it the kills (a skull)
  and the points for the boss (a crown) it is made of; on a phone held upright the total alone where there is
  no more room. In co-op the strips show the others' life.
- Known gap: hazards and level mechanics run on every copy by its own game time, so a hazard's beat can
  be a little apart between two screens. Each player's hero is hurt by what its own screen shows.
