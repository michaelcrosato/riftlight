import { Vector3 } from 'three/webgpu';
import { afterEach, describe, expect, it } from 'vitest';
import { Lang } from '../../engine';
import { Rng } from '../core/rng';
import { headlessRiftlight } from '../headless';
import { installLanguage, riftlightLines } from '../lang';
import { bubbleText, Npc, NPCS, talkText } from './npcs';

// Emberfall's words are lines (docs/game/lang.md): the townsfolk's names, titles, barks and talk
// come from the registry (NPCS) and show in the player's language; what a save keeps is a line's id.

const english = () => installLanguage(new Lang(riftlightLines()));
afterEach(english);

describe("the townsfolk's words", () => {
  it('every name, title, bark and talk is a line, as the registry says it; a talk line is just the speech', () => {
    const lines = riftlightLines().lines;
    for (const def of Object.values(NPCS)) {
      expect(lines[`town.npc.${def.id}.name`]).toBe(def.name);
      expect(lines[`town.npc.${def.id}.title`]).toBe(def.title);
      def.barks.forEach((b, i) => expect(lines[`town.npc.${def.id}.bark.${i + 1}`]).toBe(b));
      def.lines.forEach((l, i) => {
        expect(lines[`town.npc.${def.id}.talk.${i + 1}`]).toBe(l);
        expect(l, `${def.id}: no speaker in the speech`).not.toMatch(/^\w+: "/);
      });
      expect(riftlightLines().notes?.[`town.npc.${def.id}.bark.1`], 'who speaks to whom').toMatch(/to the hero/);
      for (const what of ['twelve', 'first_clear', 'boss', 'died'] as const) {
        expect(lines[`town.npc.${def.id}.news.${what}`], `${def.id}, ${what}`).toBe(def.news[what]);
        expect(def.news[what]!.length, `${def.id}, ${what}: a bubble's worth`).toBeLessThanOrEqual(56);
      }
    }
  });

  it('a talk is the speech in a bubble and, with the speaker, the header over the panel, in the player’s language', () => {
    const brann = new Npc(NPCS.brann!, new Vector3(), 0, new Rng('brann'));
    const said = brann.talk();
    expect(said).toMatch(/^town\.npc\.brann\.talk\.\d+$/);
    const speech = riftlightLines().lines[said] as string;
    expect(bubbleText(brann.bubble!)).toBe(speech);
    expect(talkText(said)).toBe(`Brann: "${speech}"`);
    // a translation puts the speaker and the quotes where its language does
    installLanguage(new Lang(riftlightLines(), { fr: { by: 'test', lines: { 'town.talk.said': '« {speech} », dit {name}', [said]: 'Pose-le sur l’enclume.' } } }, { code: 'fr' }));
    expect(bubbleText(brann.bubble!)).toBe('Pose-le sur l’enclume.');
    expect(talkText(said)).toBe('« Pose-le sur l’enclume. », dit Brann');
    brann.dispose();
  });

  it('a villager with nothing to say but barks says one; the cat says its lines', () => {
    const wren = new Npc(NPCS.villager!, new Vector3(), 0, new Rng('wren'));
    expect(wren.talk()).toMatch(/^town\.npc\.villager\.bark\.\d+$/);
    expect(talkText(wren.bubble!.line!)).toMatch(/^Wren: "/);
    wren.dispose();
    expect(bubbleText({ line: 'town.cat.meow' })).toBe('Meow');
  });

  it('news of the hero’s trip: the most telling thing they have words for, said once as the hero comes near or talks, the boss named in the player’s language', () => {
    const vex = new Npc(NPCS.vex!, new Vector3(), 0, new Rng('vex'));
    const near = new Vector3(0, 0, 2);
    const far = new Vector3(0, 0, 20);
    const steps = (n: number, at: Vector3) => {
      for (let i = 0; i < n; i++) vex.update(1 / 60, at);
    };
    steps(300, near); // greeted; the hero stands there as they leave
    vex.hear(['full', 'boss', 'died'], 'Vorgath, the Ember Tyrant'); // Vex has nothing to say of a bag
    vex.load(JSON.parse(JSON.stringify(vex.save())) as ReturnType<Npc['save']>); // a save-state keeps it
    steps(1, near);
    expect(bubbleText(vex.bubble!), 'at once, whenever the last greeting was').toBe('Vorgath is gone. The next door is open.');
    expect(JSON.stringify(vex.save()), 'the state holds no finished words').not.toContain('is gone');
    steps(300, far);
    steps(900, near);
    expect(vex.bubble ? bubbleText(vex.bubble) : '', 'once').not.toContain('Vorgath');
    vex.hear(['died'], null);
    const said = vex.talk();
    expect(talkText(said)).toBe('Vex: "The rift gave you back. This time."');
    expect(vex.talk(), 'then as ever').toMatch(/^town\.npc\.vex\.talk\.\d+$/);
    vex.hear(['boss'], 'Vorgath, the Ember Tyrant');
    installLanguage(new Lang(riftlightLines(), { fr: { by: 'test', lines: { 'town.npc.vex.news.boss': '{boss} est tombé.', 'town.talk.said': '{name} : « {speech} »', 'monster.boss.vorgath.name': 'Vorgath, le Tyran des Braises' } } }, { code: 'fr' }));
    expect(talkText(vex.talk())).toMatch(/^Vex : « .*Vorgath.* est tombé\. »$/);
    vex.hear([], null);
    expect(vex.talk()).not.toMatch(/news/);
    vex.dispose();
  });

  it("an old snapshot's English shows as it is", () => {
    expect(bubbleText({ text: 'Mind the sparks.' })).toBe('Mind the sparks.');
    expect(talkText('Brann: "Gold first, sparks after."')).toBe('Brann: "Gold first, sparks after."');
  });
});

describe('prompts in town', () => {
  it('a person is in reach from any side, the obelisk from all round; the hero home by the portal lands out of reach of both', async () => {
    const { game, engine } = await headlessRiftlight();
    const { town } = game;
    const vex = town.interactables.find((i) => i.id === 'vex')!;
    const obelisk = town.interactables.find((i) => i.id === 'obelisk')!;
    const round = (at: Vector3, r: number) => Array.from({ length: 12 }, (_, i) => new Vector3(at.x + Math.sin((i * Math.PI) / 6) * r, 0, at.z + Math.cos((i * Math.PI) / 6) * r));
    const stands = round(vex.npc!.position, 1.4).filter((p) => p.distanceTo(obelisk.around!.at) > 2.65); // (the plinth is in the way of the rest)
    expect(stands.length).toBeGreaterThan(8);
    for (const p of stands) expect(town.nearest(p)?.id, 'beside and behind Vex').toBe('vex');
    for (const p of round(obelisk.around!.at, 2.8)) expect(['obelisk', 'vex'], 'round the obelisk').toContain(town.nearest(p)?.id);
    expect([obelisk.action, obelisk.prompt]).toEqual(['rift', 'Open a rift']);
    expect(town.nearest(town.portalSpawn)).toBeNull();
    // clicked on the shaft, high over the ground (`thingBox`), it is the obelisk
    expect(obelisk.size!.h).toBeGreaterThan(4);
    engine.dispose();
  });

  it('every interactable (townsfolk, stash, arcade, Hall of Beasts, the Engine Workshop) says its prompt, name, verb and title as lines', async () => {
    const { game, engine } = await headlessRiftlight();
    const ids = game.town.interactables.map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining(['brann', 'ilsa', 'oru', 'vex', 'obelisk', 'stash', 'arcade', 'bestiary', 'world', 'gallery']));
    expect(game.town.interactables.find((i) => i.id === 'gallery')!.prompt).toBe('Browse the Asset Gallery');
    const brann = game.town.interactables.find((i) => i.id === 'brann')!;
    expect([brann.prompt, brann.name, brann.verb, brann.title]).toEqual(['Talk to Brann', 'Brann', 'Talk', 'Blacksmith']);
    expect(game.town.interactables.find((i) => i.id === 'stash')!.prompt).toBe('Open the stash');
    expect(game.town.interactables.find((i) => i.id === 'arcade')!.prompt).toBe('Play Rift Runner');
    // under the test language every word is a line (bracketed), read when shown
    installLanguage(new Lang(riftlightLines(), {}, { code: 'en-XA' }));
    for (const it of game.town.interactables) {
      for (const text of [it.prompt, it.name, it.verb, it.title ?? '[-]']) expect(text, it.id).toMatch(/^\[.*\]$/);
    }
    engine.dispose();
  });
});
