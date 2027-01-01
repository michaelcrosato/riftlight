/**
 * The lines of events (levels/events/, docs/game/events.md): what their people say, what a prompt
 * offers, and the banner the first time a player meets each. docs/game/lang.md has the rules for a line.
 */
import { type LineArea, lineKey } from './area';
import { lang, t } from './index';

/** Who says it, for the translator. */
const HOARDER = 'Said by the Hoarder, a greedy little thief with a sack far too big for it, in a small speech bubble over its head: a few words, childish and funny, read at a glance from a sofa.';
const CHEST = 'Said by the cursed chest, a spiteful, boastful old chest with eyes, in a small speech bubble over it: a few words, a bit wicked and a bit silly.';
const CAPTIVE = 'Said by somebody from the town of Emberfall, locked in a cage (any of five people: never gendered here), in a small speech bubble: a few words, warm and a bit funny.';
const FREED = 'set free from a cage by the hero. A speech bubble, informal you.';

/** What is said, by what is going on: one of these at a time (`event.<who>.<what>.<n>`); the events know how many there are (`SAYS`). */
const SAID: readonly { readonly of: string; readonly when: string; readonly lines: readonly string[] }[] = [
  { of: 'hoarder.busy', when: `${HOARDER} It is counting other people’s things into its sack, and has not seen the hero.`, lines: ['Mine. Mine. Also mine.', 'Ooh! Shiny!', 'One for me...', 'They won’t miss it.'] },
  { of: 'hoarder.startled', when: `${HOARDER} A shriek: it has just noticed the hero.`, lines: ['EEP!', 'AAAH!'] },
  { of: 'hoarder.flight', when: `${HOARDER} It is running away from the hero.`, lines: ['Not the sack!', 'Mine! Mine!', 'Go away!', 'Can’t catch me!'] },
  { of: 'hoarder.puffed', when: `${HOARDER} It is out of breath.`, lines: ['Huff... puff...', 'So... heavy...'] },
  { of: 'hoarder.hit', when: `${HOARDER} A blow has just shaken gold out of its sack.`, lines: ['Ow! My gold!', 'Hey! That’s mine!', 'Ouch!'] },
  { of: 'hoarder.tearing', when: `${HOARDER} It scratches a hole in the air to escape through.`, lines: ['Home! Now!', 'Open, open, open!'] },
  { of: 'hoarder.stuck', when: `${HOARDER} It is stuck in the hole, for its sack is too big; "Breathe in!" it says to itself, pulling its belly in.`, lines: ['It... won’t... fit!', 'Too... much... stuff!', 'Breathe in!'] },
  { of: 'hoarder.gone', when: `${HOARDER} It has got away.`, lines: ['Hee hee!', 'Bye-bye!'] },

  { of: 'cursed.calls', when: `${CHEST} It wants the hero, who walks by, to open it.`, lines: ['Open me.', 'I dare you.', 'Psst! Treasure!', 'Scared?'] },
  { of: 'cursed.open', when: `${CHEST} The hero has just opened it: a trap. It laughs, and calls the dead out of the ground.`, lines: ['Ha ha ha! Fools!', 'Rise, my friends!'] },
  { of: 'cursed.wave', when: `${CHEST} More monsters climb out of the ground round the hero.`, lines: ['More! MORE!', 'Again!', 'Not tired yet?'] },
  { of: 'cursed.leave', when: `${CHEST} The hero has stepped out of the ring they have to hold.`, lines: ['Leaving so soon?', 'Running away?'] },
  { of: 'cursed.lost', when: `${CHEST} The hero left the ring too long: it has shut for good.`, lines: ['Coward!', 'I knew it.', 'Too slow!'] },
  { of: 'cursed.won', when: `${CHEST} The hero has won, and it has to give up its treasure.`, lines: ['Nooooo!', 'Fine. Take it.', 'My treasure!'] },

  { of: 'captive.calls', when: `${CAPTIVE} To the hero, who has just come into view.`, lines: ['Help! In here!', 'Over here! Please!', 'Psst! Get me out!'] },
  { of: 'captive.cheers', when: `${CAPTIVE} Cheering on the hero, who is fighting the guards.`, lines: ['Behind you!', 'That one! Get that one!', 'Yes! Like that!', 'Mind your head!'] },
  { of: 'captive.bye', when: `${CAPTIVE} Free now, they walk home through a portal.`, lines: ['See you at home!', 'I’ll put the kettle on!'] },
];

/** The rest: names, prompts, banners, and what each of five people says and does. */
const OTHERS: readonly (readonly [id: string, line: LineArea['lines'][string], note: string])[] = [
  ['hold.left', { one: 'Hold the ring: {count}', other: 'Hold the ring: {count}' }, 'At the top of the screen while the player has to stay inside a ring on the floor: {count} seconds more. Short: it has to fit across a phone.'],
  ['hold.back', { one: 'Back in the ring! {count}', other: 'Back in the ring! {count}' }, 'At the top of the screen, blinking: nobody stands in the ring, and in {count} seconds it is lost. Short: it has to fit across a phone.'],

  ['hoarder.name', 'The Hoarder', 'The name of a creature met now and then in a level: on a banner.'],
  ['hoarder.first', 'It runs, and it is rich. Catch it!', 'Under "The Hoarder" on the banner, the first time a player sees one: it runs away with a sack of gold.'],

  ['cursed.name', 'The Cursed Chest', 'The name of a talking chest in chains, met now and then in a level: on a banner.'],
  ['cursed.first', 'Open it, and hold the ring. Leave, and it shuts for good.', 'Under "The Cursed Chest" on the banner, the first time a player sees one: opening it calls up monsters, and the player has to stay inside a ring on the floor.'],
  ['cursed.open', 'Open the cursed chest', 'After the button that does it, by the chest: "[F] Open the cursed chest"; also over the chest when the mouse points at it.'],
  ['cursed.dare', 'Hold its ring: 20 seconds', 'Under "Open the cursed chest", before the player does: what they let themselves in for.'],
  ['cursed.verb', 'Open', 'On a phone’s round button by the chest: one short word.'],

  ['captive.name', 'A Captive', 'On a banner: one of the townsfolk of Emberfall, locked in a cage in a level (any of five people: never gendered here).'],
  ['captive.first', 'Somebody from Emberfall! Fell the guards, and the cage opens.', 'Under "A Captive" on the banner, the first time a player sees one.'],
  ['captive.thanks.ilsa', 'They wanted to sell ME! Here, and come by the stall.', `Ilsa the merchant (a woman), a cheerful haggler, ${FREED} She hands over a purse of gold.`],
  ['captive.thanks.brann', 'Ha! Another hour and I had bent those bars. Take these.', `Brann the blacksmith (a man), gruff and proud, ${FREED} He hands over crafting orbs.`],
  ['captive.thanks.oru', 'I foresaw you. Not the cage. Take my blessing.', `Oru the mystic (masked, never gendered), calm and cryptic, ${FREED} They bless the hero.`],
  ['captive.thanks.villager', 'I only wanted mushrooms! Here, have some bread. Still warm.', `Wren, a villager (never gendered), friendly and chatty, ${FREED} They hand over bread, which heals.`],
  ['captive.thanks.villager2', 'I told myself: watch your step. I found this. It hums.', `Pell, a villager (never gendered), a little uneasy, ${FREED} They hand over a magic gem they found (it hums).`],
  ['captive.blessing', 'A friend’s blessing', 'An effect on the hero (its icon’s name, under the mouse): somebody they set free blessed them, or gave them bread: life comes back faster for a while.'],
  ['captive.home.ilsa', 'Ilsa: {percent} off everything, this visit', 'A line at the side of the screen as the hero comes home: Ilsa the merchant, whom they set free, sells cheaper until they leave. {percent} is "25%".'],
  ['captive.home.brann', 'Brann made you this: {item}', 'A line at the side of the screen as the hero comes home: a present from Brann the blacksmith, whom they set free. {item} is its name.'],
  ['captive.full.brann', 'Brann made you something: make room in your bag', 'A line at the side of the screen as the hero comes home with a full bag: Brann the blacksmith, whom they set free, keeps a present for them until there is room for it.'],
  ['captive.home.oru', 'Oru: passive points undone for free, this visit', 'A line at the side of the screen as the hero comes home: Oru the mystic, whom they set free, gives passive points back without asking gold for it until they leave.'],
  ['captive.home.villager', 'Wren: one more draught in your flask, next rift', 'A line at the side of the screen as the hero comes home: Wren, whom they set free, packed them a larger flask for the next level they enter.'],
  ['captive.home.villager2', 'Pell’s savings: +{gold} gold', 'A line at the side of the screen as the hero comes home: a present from Pell, whom they set free.'],
];

const all = [...SAID.flatMap(({ of, when, lines }) => lines.map((line, i) => [`event.${of}.${i + 1}`, line, when] as const)), ...OTHERS.map(([id, line, note]) => [`event.${id}`, line, note] as const)];

export const EVENT_LINES: LineArea = {
  lines: Object.fromEntries(all.map(([id, line]) => [id, line])),
  notes: Object.fromEntries(all.map(([id, , note]) => [id, note])),
  max: { 'event.cursed.verb': 5 },
};

/** An event's name ("The Hoarder"); an unknown one shows its id. */
export function eventName(id: string): string {
  const key = lineKey('event', id, 'name');
  return lang().has(key) ? t(key) : id;
}
