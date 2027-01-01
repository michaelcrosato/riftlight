/**
 * The townsfolk: who they are, where they stand, what they say and how they move (data),
 * plus `Npc`, the runtime that plays their clips, turns their heads toward the hero, shows
 * greeting barks and reacts when talked to.
 */
import { type AnimationClip, type Object3D, Quaternion, Vector3 } from 'three/webgpu';
import { compileClip } from '../../engine/animation/compile';
import { restPoseOf } from '../../engine/animation';
import { setLookLayer } from '../../engine/render/lookLayer';
import { HERO_RIG } from '../../game/hero/rig';
import type { Rng } from '../core/rng';
import { ClipPlayer, type ClipPlayerState } from '../game/clipPlayer';
import { lang, lineKey, t } from '../lang';
import { bossNameShown, bossShortName } from '../lang/monsters';
import { COIN_FRAMES, HAMMER_STRIKE_FRAME, NPC_CLIPS } from './npcClips';
import { TOWNSFOLK } from './npcModel';

export type NpcAction = 'craft' | 'vendor' | 'tree' | 'rift' | null;

/**
 * What the town has heard when the hero comes home (`Town.tell`): a bag with no room left, the
 * twelfth level cleared, the first level cleared, the boss of a new level dead (`{boss}`), a death; that it is
 * time the player heard of the ways (docs/game/sets.md), a new run of one who has learnt some (`ready`); in
 * town, one taken (`way`: `Town.whisper`); `rescued`: theirs alone, who got out of a cage out there (town/favours.ts).
 */
export type NewsId = 'full' | 'twelve' | 'first_clear' | 'boss' | 'died' | 'ways' | 'ready' | 'way' | 'rescued';

/**
 * A townsperson as data. Their words are English here and lines in the game's line list
 * (lang/town.ts: `town.npc.<id>.name`, `.title`, `.bark.<n>`, `.talk.<n>`, `.news.<what>`); the game
 * shows them through `npcName`, `npcTitle` and the line ids `Npc.say` and `Npc.talk` use.
 */
export interface NpcDef {
  readonly id: string;
  readonly name: string;
  readonly title: string;
  /** What talking to them opens. */
  readonly action: NpcAction;
  /** Model scale (all share the hero rig). */
  readonly scale: number;
  readonly idle: string;
  readonly talk?: string;
  readonly greet?: string;
  /** Said when the hero comes near. */
  readonly barks: readonly string[];
  /** Said when talked to (a bubble, and the panel header with their name: `talkText`). Just the speech. */
  readonly lines: readonly string[];
  /** Said once, passing by or talked to, after what happened out there (`NewsId`). */
  readonly news: Readonly<Partial<Record<NewsId, string>>>;
  /** Turns the whole body toward the hero (not just the head). */
  readonly turns?: boolean;
  /** Head height for bubbles, metres. */
  readonly head: number;
}

export const NPCS: Record<string, NpcDef> = {
  brann: {
    id: 'brann',
    name: 'Brann',
    title: 'Blacksmith',
    action: 'craft',
    scale: 1.08,
    idle: 'Hammer',
    talk: 'Nod',
    barks: ['Steel sings today!', 'Mind the sparks.', 'Bring me something worth reforging.', 'Rifts dull a blade fast.'],
    lines: ['Lay it on the anvil. I can reforge what the rift gave you.', 'Orbs first, sparks after.'],
    news: {
      twelve: 'Twelve rifts. I tell everyone I made your blade.',
      first_clear: 'A cleared rift! Your blade shows it. Good.',
      boss: '{boss} broke before my steel did. Ha!',
      died: 'Heavier plate next time. Then we talk.',
      rescued: 'That cage was shoddy work. What I made you is not.',
    },
    head: 2.05,
  },
  ilsa: {
    id: 'ilsa',
    name: 'Ilsa',
    title: 'Merchant',
    action: 'vendor',
    scale: 0.95,
    idle: 'Shuffle',
    greet: 'Greet',
    barks: ['Fresh from the rifts!', 'Over here, traveller!', 'Coin for your trinkets?', 'Best prices this side of the obelisk.'],
    lines: ['Buy, sell, haggle. Mostly buy.', 'Everything here came back from a rift. Mostly in one piece.'],
    news: {
      full: 'That bag is bursting! Let me take some of it.',
      twelve: 'The hero of Emberfall! For you, the usual price.',
      first_clear: 'Back in one piece! Show me what you found.',
      boss: '{boss} is dead? Then trade is saved!',
      died: 'You look awful. I sell sturdier things, you know.',
      rescued: 'My hero! Today everything is a quarter off. Just for you.',
    },
    head: 1.85,
  },
  oru: {
    id: 'oru',
    name: 'Oru',
    title: 'Mystic',
    action: 'tree',
    scale: 0.96,
    idle: 'Meditate',
    talk: 'Bless',
    barks: ['The stars are restless...', 'Your path branches.', 'Breathe. Then choose.'],
    lines: ['Your passives are threads. I can unpick a few, for a price.'],
    news: {
      twelve: 'The pattern is whole. And still it grows.',
      first_clear: 'The first knot is tied.',
      boss: '{boss} has left the pattern.',
      died: 'You fell. The thread held.',
      way: 'A new way? Then I unpick your threads for nothing, until the next rift.',
      rescued: 'You untied me. Today I untie your threads for nothing.',
    },
    head: 2.25,
  },
  vex: {
    id: 'vex',
    name: 'Vex',
    title: 'Rift Keeper',
    action: 'rift',
    scale: 1.1,
    idle: 'StaffIdle',
    talk: 'Gesture',
    barks: ['The rift hums for you.', 'Deeper is darker.', 'Ready when you are.'],
    lines: ['The obelisk can open any depth you have earned, and one more.'],
    news: {
      twelve: 'Twelve doors, all opened. Below them there is no floor.',
      first_clear: 'You came back. Few do. The next door is open.',
      boss: '{boss} is gone. The next door is open.',
      died: 'The rift gave you back. This time.',
      ways: 'There are other ways to fight. Win a medal in my trials, and one is yours.',
      ready: 'A new start. Will you fight one of the ways you have learnt?',
    },
    turns: true,
    head: 2.1,
  },
  villager: { id: 'villager', name: 'Wren', title: 'Villager', action: null, scale: 0.9, idle: 'Idle', barks: ['Lovely evening.', 'Back from the rift again?', 'Bread, still warm!'], lines: [], head: 1.75,
    news: {
      twelve: 'Tonight we light every lantern for you!',
      first_clear: 'You did it! The whole town knows.',
      boss: 'They say you beat {boss}!',
      died: 'We thought we had lost you!',
      rescued: 'I packed you a bigger flask for the next rift. Eat something!',
    },
  },
  villager2: { id: 'villager2', name: 'Pell', title: 'Villager', action: null, scale: 0.86, idle: 'Idle', barks: ['Did you hear that?', 'The obelisk glows brighter lately.', 'Watch your step out there.'], lines: [], head: 1.7,
    news: {
      twelve: 'So it is over? ...It is not over, is it.',
      first_clear: 'You went in there? And came out?',
      boss: '{boss} is really gone?',
      died: 'I did say: watch your step.',
      rescued: 'My savings. No, take them! It was a bad hiding place anyway.',
    },
  },
};

/** A townsperson's name in the player's language. */
export const npcName = (def: NpcDef): string => t(lineKey('town.npc', def.id, 'name'));
/** What they do in town (Blacksmith...), in the player's language. */
export const npcTitle = (def: NpcDef): string => t(lineKey('town.npc', def.id, 'title'));

const SAID = /^town\.npc\.([a-z0-9_]+)\.(?:(?:talk|bark)\.\d+|news\.[a-z_]+)$/;

/**
 * What is said, in the player's language: a line's id, and for news of a boss its English name after
 * an `@` (`BossDef.name`: state keeps no finished words, docs/game/lang.md). Anything that is no line
 * shows as it is (an old snapshot's English).
 */
function speech(said: string): string {
  const [id = '', boss] = said.split('@');
  return lang().has(id) ? t(id, boss ? { boss: bossShortName(bossNameShown(boss)) } : {}) : said;
}

/**
 * The header a talk shows over the panel the townsperson opens: their name and what they said
 * (`town.talk.said`), from the line id `Npc.talk` returned. Anything else shows as it is (an old
 * snapshot's English).
 */
export function talkText(said: string): string {
  const line = said.split('@')[0]!;
  const who = SAID.exec(line)?.[1];
  const def = who ? Object.values(NPCS).find((d) => lineKey('town.npc', d.id) === `town.npc.${who}`) : undefined;
  if (!def || !lang().has(line)) return said;
  return t('town.talk.said', { name: npcName(def), speech: speech(said) });
}

export interface Bubble {
  /** The line it says (an id in the line list); `text` instead in an old snapshot (its English, shown as it is). */
  line?: string;
  text?: string;
  /** World point above the head. */
  at: Vector3;
  /** Seconds shown so far / total. */
  t: number;
  life: number;
}

/** A townsperson as data (`Npc.save`). */
export interface NpcState {
  readonly position: readonly number[];
  readonly yaw: number;
  readonly look: readonly [number, number];
  readonly near: boolean;
  readonly barkCd: number;
  readonly bubble: (Omit<Bubble, 'at'> & { at: readonly number[] }) | null;
  readonly talking: boolean;
  /** What they still have to say about the hero's last trip (`Npc.hear`; left out by older snapshots). */
  readonly news?: string | null;
  readonly idleLoops: number;
  readonly wp: number;
  readonly wait: number;
  readonly rng: number;
  readonly clip: ClipPlayerState;
  readonly lastTime: number;
}

const UP = new Vector3(0, 1, 0);

export class Npc {
  readonly model: Object3D;
  readonly root: Object3D;
  readonly player: ClipPlayer;
  readonly position = new Vector3();
  yaw: number;
  private readonly baseYaw: number;
  private readonly head: Object3D | null;
  private lookYaw = 0;
  private lookPitch = 0;
  private near = false;
  private barkCd = 2;
  /** News to say the next time the hero comes near, or talks to them (`speech`'s form); null: said, or none. */
  private news: string | null = null;
  bubble: Bubble | null = null;
  talking = false;
  /** Fired on authored frames (hammer strikes, coins). */
  onBeat?: (kind: 'strike' | 'coin') => void;
  private idleLoops = 0;
  private lastTime = 0;
  /** Walking villagers: waypoints and state. */
  path: Vector3[] = [];
  private wp = 0;
  private wait = 0;
  private readonly q = new Quaternion();
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();

  constructor(
    readonly def: NpcDef,
    at: Vector3,
    yawDeg: number,
    private readonly rng: Rng,
  ) {
    const build = TOWNSFOLK[def.id];
    if (!build) throw new Error(`no townsfolk model "${def.id}"`);
    this.model = build();
    this.root = this.model;
    setLookLayer(this.root, 'actors');
    const rest = restPoseOf(this.model, HERO_RIG);
    const clips: AnimationClip[] = (NPC_CLIPS[def.id] ?? []).map((c) => compileClip(c, HERO_RIG, rest));
    this.player = new ClipPlayer(this.model, clips);
    this.model.scale.setScalar(def.scale);
    this.position.copy(at);
    this.yaw = this.baseYaw = (yawDeg * Math.PI) / 180;
    this.head = this.model.getObjectByName('Head') ?? null;
    this.player.play(def.idle, { fade: 0 });
    // desync identical loops
    this.player.mixer.setTime(rng.range(0, 3));
    this.sync();
  }

  /** Say a line (its id: a pixel bubble above the head, shown in the player's language). */
  say(line: string, seconds = 3.2): void {
    this.bubble = { line, at: this.position.clone().setY(this.def.head * this.def.scale), t: 0, life: seconds };
  }

  /** The hero is home: of what the town heard, the first they have words for; `boss`: whose name fills it (English). */
  hear(news: readonly NewsId[], boss: string | null): void {
    const id = news.find((n) => this.def.news[n]);
    this.news = id ? lineKey('town.npc', this.def.id, 'news', id) + (id === 'boss' && boss ? `@${boss}` : '') : null;
    this.near = false; // greeted anew
    this.bubble = null; // what was said as the hero left is not still in the air
  }

  /** Talked to: react, face the hero, say the news or a line. Returns its id (`talkText` makes the panel header of it). */
  talk(): string {
    this.talking = true;
    if (this.def.talk) this.player.play(this.def.talk, { once: true, restart: true, fade: 0.2 });
    const talks = this.def.lines.length > 0;
    const i = this.rng.int(0, (talks ? this.def.lines : this.def.barks).length - 1);
    const line = this.news ?? lineKey('town.npc', this.def.id, talks ? 'talk' : 'bark', i + 1);
    this.news = null;
    this.say(line, 3.5);
    return line;
  }

  endTalk(): void {
    this.talking = false;
    this.player.play(this.def.idle, { fade: 0.3 });
  }

  /** A townsperson as data (save-states): where they stand and walk, their random stream, timers, the clip they play. */
  save(): NpcState {
    const b = this.bubble;
    return { position: this.position.toArray(), yaw: this.yaw, look: [this.lookYaw, this.lookPitch], near: this.near, barkCd: this.barkCd, bubble: b ? { ...b, at: b.at.toArray() } : null, talking: this.talking, news: this.news, idleLoops: this.idleLoops, wp: this.wp, wait: this.wait, rng: this.rng.state, clip: this.player.save(), lastTime: this.lastTime };
  }

  load(s: NpcState): void {
    this.position.fromArray(s.position);
    this.yaw = s.yaw;
    [this.lookYaw, this.lookPitch] = s.look;
    this.near = s.near;
    this.barkCd = s.barkCd;
    this.bubble = s.bubble ? { ...s.bubble, at: new Vector3().fromArray(s.bubble.at) } : null;
    this.talking = s.talking;
    this.news = s.news ?? null;
    this.idleLoops = s.idleLoops;
    this.wp = s.wp;
    this.wait = s.wait;
    this.rng.state = s.rng;
    this.lastTime = s.lastTime;
    this.player.load(s.clip);
    this.sync();
  }

  update(dt: number, hero: Vector3 | null): void {
    const d = hero ? this.tmp.copy(hero).sub(this.position).setY(0).length() : Infinity;
    // approach: a bark, and Ilsa waves
    const close = d < 4.2;
    this.barkCd -= dt;
    if (close && !this.near && (this.barkCd <= 0 || this.news) && !this.talking) {
      if (this.news) this.say(this.news, 4.5);
      else this.say(lineKey('town.npc', this.def.id, 'bark', this.rng.int(0, this.def.barks.length - 1) + 1));
      this.news = null;
      this.barkCd = 14;
      if (this.def.greet) this.player.play(this.def.greet, { once: true, restart: true, fade: 0.15 });
    }
    this.near = close;
    // clip schedule: one-shots go back to the idle loop; Ilsa alternates idles
    if (this.player.finished) {
      const next = this.talking && this.def.id === 'brann' ? 'HammerRest' : this.def.idle;
      if (this.player.name !== next) this.player.play(next, { fade: 0.3 });
    }
    if (this.def.id === 'ilsa' && !this.talking && this.player.time < this.lastTime) {
      this.idleLoops++;
      if (this.player.name === 'Shuffle' && this.idleLoops % 2 === 0) this.player.play('CountCoins', { fade: 0.4 });
      else if (this.player.name === 'CountCoins' && this.idleLoops % 3 === 0) this.player.play('Shuffle', { fade: 0.4 });
    }
    if (this.path.length) this.walk(dt, hero, d);
    this.lastTime = this.player.time;
    this.player.update(dt);
    if (this.player.name === 'Hammer' && this.player.crossed(HAMMER_STRIKE_FRAME)) this.onBeat?.('strike');
    if (this.player.name === 'CountCoins' && COIN_FRAMES.some((f) => this.player.crossed(f))) this.onBeat?.('coin');

    // whole-body turn (Vex) or head look-at (everyone), smoothed
    const want = hero && d < 6.5 && d > 0.3 ? Math.atan2(hero.x - this.position.x, hero.z - this.position.z) : null;
    if (this.def.turns && !this.path.length) {
      const target = want ?? this.baseYaw;
      this.yaw += angle(target - this.yaw) * (1 - Math.exp(-3 * dt));
    }
    let ly = 0;
    let lp = 0;
    if (want !== null && this.head) {
      ly = Math.max(-1.1, Math.min(1.1, angle(want - this.yaw)));
      const hy = this.def.head * this.def.scale;
      lp = Math.max(-0.35, Math.min(0.4, Math.atan2(hy - 1.5, d) * 0.8));
    }
    const k = 1 - Math.exp(-5 * dt);
    this.lookYaw += (ly - this.lookYaw) * k;
    this.lookPitch += (lp - this.lookPitch) * k;
    if (this.head) {
      this.q.setFromAxisAngle(UP, this.lookYaw);
      this.head.quaternion.premultiply(this.q);
      this.q.setFromAxisAngle(new Vector3(1, 0, 0), this.lookPitch);
      this.head.quaternion.multiply(this.q);
    }
    if (this.bubble) {
      this.bubble.t += dt;
      this.bubble.at.copy(this.position).setY(this.def.head * this.def.scale);
      if (this.bubble.t > this.bubble.life) this.bubble = null;
    }
    this.sync();
  }

  private walk(dt: number, hero: Vector3 | null, heroDist: number): void {
    const target = this.path[this.wp]!;
    const to = this.tmp.copy(target).sub(this.position).setY(0);
    const dist = to.length();
    const blocked = hero !== null && heroDist < 1.4 && to.dot(this.tmp2.copy(hero).sub(this.position)) > 0;
    if (this.wait > 0 || blocked || this.talking) {
      this.wait -= dt;
      if (this.player.name !== 'Idle') this.player.play('Idle', { fade: 0.3 });
      return;
    }
    if (dist < 0.2) {
      this.wp = (this.wp + 1) % this.path.length;
      this.wait = this.rng.range(1.5, 4.5);
      return;
    }
    const speed = 1.1;
    to.normalize();
    this.position.addScaledVector(to, Math.min(dist, speed * dt));
    this.yaw += angle(Math.atan2(to.x, to.z) - this.yaw) * (1 - Math.exp(-6 * dt));
    this.player.play('Walk', { rate: speed / 2, fade: 0.25 });
  }

  private sync(): void {
    this.model.position.copy(this.position);
    this.model.rotation.y = this.yaw;
  }

  dispose(): void {
    this.player.dispose();
  }
}

/** What a bubble shows, in the player's language. */
export function bubbleText(b: Pick<Bubble, 'line' | 'text'>): string {
  return b.line ? speech(b.line) : (b.text ?? '');
}

function angle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
