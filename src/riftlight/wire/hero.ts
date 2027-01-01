import { Group, type Object3D, Vector3 } from 'three/webgpu';
import { ContactShadow, type PaletteColor } from '../../engine';
import type { LightHandle } from '../../engine/render/lights';
import { setLookLayer } from '../../engine/render/lookLayer';
import { HERO_CLIPS, HERO_MODEL } from '../../game/hero';
import { Actor } from '../actors/Actor';
import { HERO_KEYS } from '../actors/controls';
import { Flask } from '../actors/flask';
import { Silhouette } from '../actors/silhouette';
import { HeroController, type HeroControllerState, type InputLike, type SlotSpec } from '../actors/HeroController';
import { AILMENTS } from '../combat/ailments';
import { CHARGE_TYPES, CHARGES } from '../combat/charges';
import { missingWeapon } from '../combat/tuning';
import { type Mod, StatSheet } from '../core/mods';
import type { ActorLike, GameEvents, SaveData } from '../core/types';
import { EventBus } from '../core/events';
import type { ActorIndex } from '../core/saved';
import type { BuffView, FlaskView, HeroFactory, HeroIntent, HeroPort, ShellServices, SkillSlotView, StageWorld, Vitals } from '../game/ports';
import { conditionName } from '../lang/modLines';
import { skillDps } from '../balance/dps';
import type { Defender } from '../combat/damage';
import { socketsToSlots } from '../loot/sockets';
import { SKILLS, SUPPORTS } from '../skills';
import { buildSkill } from '../skills/build';
import { loadSkill } from '../skills/saved';
import type { ResolvedSkill } from '../skills/types';
import { skillIcon } from './icons';
import { StageMover } from './stage';
import { levelMods, starterWeapon } from './progression';
import { WIRE_TUNING } from './tuning';
import { CombatWorld, type Worlds } from './world';

const T = WIRE_TUNING.hero;

export { GEM_ALIASES } from '../loot/sockets';

/**
 * True for a hero handed no sockets at all (a game without the loot port's; with it, the loot
 * load has socketed `STARTER_GEMS` into a save from before sockets): its bar is the default gems. A save with sockets never is, even with every one
 * emptied: the player took the gems out (they are in the bag), and the bar stays empty.
 */
export function usesDefaultGems(skills: SaveData['hero']['skills'] | undefined): boolean {
  return !skills?.length;
}

/**
 * The skill bar from a save's sockets (`socketsToSlots`: each slot's gem, old ids renamed, its
 * linked supports and gear's `skill.level` from the hero's sheet), unknown gems skipped. A hero
 * with no sockets at all (`usesDefaultGems`) gets the default gems (`WIRE_TUNING.defaultSkills`),
 * which level with the hero; an empty slot, or every slot emptied, stays empty (the basic attack).
 */
export function slotsFromSave(save: SaveData['hero'], level: number, sheet: StatSheet | null = null): (SlotSpec | null)[] {
  const out: (SlotSpec | null)[] = socketsToSlots(save.skills ?? [], sheet)
    .slice(0, 4)
    .map((x) => (x && SKILLS.has(x.skill) ? { skill: x.skill, level: x.level, supports: x.supports.filter((g) => SUPPORTS.has(g.gem)) } : null));
  while (out.length < 4) out.push(null);
  if (!usesDefaultGems(save.skills)) return out;
  const gemLevel = Math.max(1, Math.min(20, 1 + Math.floor((level - 1) * T.gemLevelPerLevel)));
  return WIRE_TUNING.defaultSkills.slice(0, 4).map((skill) => ({ skill, level: gemLevel }));
}

export { levelMods, starterWeapon } from './progression';

/** Heroes who have just come into a level and done nothing yet (`RealHero.shelter`): nobody notices them. */
const ARRIVED = new WeakSet<ActorLike>();
/** Whether `a` is a hero who has just arrived and not moved. */
export const justArrived = (a: ActorLike): boolean => ARRIVED.has(a);

/** Whom `RealHero.power` counts blows on: no armour, no resistance, and it outlives them. */
const NOBODY: Defender = { stats: new StatSheet(), life: 1e9, maxLife: 1e9, es: 0, shock: 0 };
const X = new Vector3(1, 0, 0);
const Z = new Vector3(0, 0, 1);

/**
 * The shell's `HeroIntent` as the controller's input: one input path (keys, mouse, pads and
 * touch are read once, by the shell's controls). Moves are already world directions, so the
 * "camera" basis is the world's; the aim point is the shell's.
 */
class IntentInput implements InputLike {
  intent: HeroIntent | null = null;
  readonly gamepadConnected = false;
  readonly mouseDelta = { x: 0, y: 0 };
  private dodgeUsed = false;
  private skillUsed = false;

  set(intent: HeroIntent): void {
    this.intent = intent;
    this.dodgeUsed = this.skillUsed = false;
  }

  moveAxis(): { x: number; y: number } {
    const m = this.intent?.move;
    return m ? { x: m.x, y: m.z } : { x: 0, y: 0 };
  }

  consumeAny(codes: readonly string[]): boolean {
    const i = this.intent;
    if (!i) return false;
    if (codes === HERO_KEYS.dodge) {
      if (!i.dodge || this.dodgeUsed) return false;
      return (this.dodgeUsed = true);
    }
    const slot = HERO_KEYS.slots.indexOf(codes as never);
    if (slot >= 0) {
      if (i.skill !== slot || this.skillUsed) return false;
      return (this.skillUsed = true);
    }
    return false; // the basic attack is held, not pressed (anyDown)
  }

  anyDown(codes: readonly string[]): boolean {
    const i = this.intent;
    if (!i) return false;
    if (codes === HERO_KEYS.attack) return i.attack;
    if (codes === HERO_KEYS.dodge) return i.dodge && !this.dodgeUsed;
    const slot = HERO_KEYS.slots.indexOf(codes as never);
    if (slot >= 0) return i.skill === slot || ((i.held ?? 0) & (1 << slot)) !== 0;
    return false;
  }

  aimAt(out: Vector3): boolean {
    if (!this.intent) return false;
    out.copy(this.intent.aim);
    return true;
  }
}

/** What a save-state keeps of the hero (`RealHero.saveState`). */
export interface RealHeroState {
  readonly hc: HeroControllerState;
  readonly mover: ReturnType<StageMover['save']>;
  readonly level: number;
  readonly sockets: SaveData['hero']['skills'];
  /** Left out by save-states from before auras stayed on. */
  readonly auras?: readonly number[];
  /** The gems whose aura was on in the set put away. Left out: none. */
  readonly laid?: readonly string[];
  readonly grace: number;
  readonly arrived: boolean;
  readonly sources: readonly (readonly [string, readonly Mod[]])[];
  readonly owned: ReturnType<CombatWorld['save']> | null;
}

const AILMENT_COLOR: Partial<Record<string, PaletteColor>> = { bleed: 'red', poison: 'lime', ignite: 'orange', chill: 'sky', freeze: 'cyan', shock: 'sand', stun: 'white' };

/**
 * The real hero behind the HeroPort: R1's `HeroController` (combo, skills, dodge, i-frames,
 * hit-stop, attack-speed-scaled clips, the sword) on an `Actor`, moved by a `StageMover`
 * over whatever stage it is in, fighting in that stage's `CombatWorld`.
 */
export class RealHero implements HeroPort {
  readonly hc: HeroController;
  readonly actor: Actor;
  readonly object = new Group();
  /** Combat plays hit sounds and particles itself (the shell doesn't add its own). */
  readonly juice = true;
  private readonly mover: StageMover;
  private readonly input = new IntentInput();
  private readonly ctrl: Parameters<HeroController['fixedUpdate']>[0];
  private readonly shadow = new ContactShadow(0.42);
  /** The hero seen through what covers them (none for a phantom). */
  private readonly silhouette: Silhouette | null;
  private world: CombatWorld | null = null;
  /** The town's world, owned by the hero (levels own theirs). */
  private owned: CombatWorld | null = null;
  private stage: StageWorld | null = null;
  private light: LightHandle | null = null;
  private readonly sources = new Map<string, readonly Mod[]>();
  /**
   * Another player's hero shown in this copy (a 52in1 ghost: docs/game/session.md): it fights in
   * a combat world of its own in every stage, on an event bus of its own, so nothing it does touches
   * this copy's world; its own glow light stays off (its skills still light up).
   */
  readonly phantom: boolean;
  private level = 1;
  /** The save's sockets the bar was built from. */
  private sockets: SaveData['hero']['skills'] = [];
  /** The slots whose aura is on, as of its last step on its feet: what it enters, rises or is loaded with has them on (`restore`). */
  private on: readonly number[] = [];
  /** The gems whose aura was on in the set put away (`shed`), and, until that set's bar is in hand (`setSkills`), in the one taken up. */
  private laid: { away: readonly string[]; due: readonly string[] } = { away: [], due: [] };
  /** Seconds nothing can hurt it yet (`shelter`). */
  private grace = 0;
  private readonly buffSeen = new Map<string, number>();
  /** Whether anything of the hero's counts in the light or the dark (its icon shows then), as of a version of the sheet. */
  private minds = { version: -1, inDark: false, inLight: false };

  constructor(
    private readonly services: ShellServices,
    private readonly worlds: Worlds,
    model: Object3D,
    save: SaveData['hero'],
    options: HeroOptions = {},
  ) {
    this.phantom = options.phantom === true;
    const ctx = services.ctx;
    // A placeholder world until the first stage: the controller needs a combat runtime.
    const boot = new CombatWorld({ services, root: this.object, depth: 0 });
    this.mover = new StageMover(null, [0, 0, 0], 0.35, () => this.actor.impulse.lengthSq() > 16);
    this.silhouette = this.phantom ? null : new Silhouette(model); // of the body alone: the controller puts the weapons in its hands
    this.hc = new HeroController({ combat: boot.combat, mover: this.mover, model, clips: HERO_CLIPS, at: [0, 0, 0], base: T.base, slots: [null, null, null, null] });
    this.actor = this.hc.actor;
    this.actor.flask = new Flask(this.actor);
    this.hc.follows = this.actor.puppet = options.follows === true;
    this.owned = boot;
    this.world = boot;
    boot.addHero(this.actor);
    this.object.name = 'Hero';
    setLookLayer(this.object, 'actors');
    this.object.add(model, this.shadow);
    if (this.silhouette) this.object.add(this.silhouette.over(model).object);
    this.ctrl = { input: this.input, camera: { camera: ctx.engine.camera.camera, groundBasis: () => ({ right: X, forward: Z }) } };
    this.stats(save);
    this.setSkills(save.skills);
  }

  private stats(save: SaveData['hero']): void {
    this.level = save.level;
    this.actor.level = save.level;
    this.actor.stats.set('level', levelMods(save.level));
    this.refreshStarter();
    this.restore();
  }

  get busy(): number {
    const s = this.hc.state;
    return s === 'attack' || s === 'cast' || s === 'channel' || s === 'dodge' ? 0.2 : 0;
  }

  get began(): number {
    return this.hc.began;
  }

  get shownAt(): Vector3 {
    return this.hc.model.position;
  }

  follow(began: number, life: number): void {
    if (began) this.acted();
    this.hc.follow(began);
    if (this.actor.alive) this.actor.life = Math.max(1, this.actor.maxLife * life);
  }

  vitals(): Vitals {
    const a = this.actor;
    return { life: a.life, maxLife: a.maxLife, mana: a.mana, maxMana: a.maxMana, es: a.es, maxEs: a.maxEs, reserved: a.reservesLife ? 0 : a.maxMana - a.unreservedMana };
  }

  skills(): readonly SkillSlotView[] {
    const hc = this.hc;
    const a = this.actor;
    const view = (slot: SkillSlotView['slot'], s: ResolvedSkill | null): SkillSlotView => {
      if (!s) return { slot, id: null, name: '', cost: 0, cooldown: 0, remaining: 0, usable: false };
      const cost = s.channel ? s.cost * 0.25 : s.cost;
      const pool = a.stats.has('skills.costLife') ? a.life - 1 : a.mana + (a.stats.has('es.protectsMana') ? a.es : 0);
      // an aura reserves instead of costing: usable while on (to turn it off) or when its reservation fits
      const aura = s.delivery.kind === 'aura' && s.reservation > 0;
      const paid = aura ? hc.auraOn(s.id) || a.canReserve(s.id, s.reservation) : pool >= cost;
      const needs = missingWeapon(s.def.tags ?? [], a.stats);
      return { slot, id: s.id, name: s.def.name, ...skillIcon(s), cost: Math.round(s.cost), cooldown: s.cooldown, remaining: hc.cooldowns.get(s.id) ?? 0, usable: paid && !needs, ...(needs ? { needs } : {}), tags: s.tags };
    };
    const out = [0, 1, 2, 3].map((i) => view(i, hc.slots[i] ?? null));
    out.push(view('attack', hc.basic));
    const dodge = view('dodge', hc.dodgeSkill);
    out.push(a.stats.has('cannotDodge') ? { ...dodge, usable: false } : dodge);
    return out;
  }

  buffs(): readonly BuffView[] {
    const a = this.actor;
    const out: BuffView[] = [];
    const seen = new Set<string>();
    const add = (id: string, name: string, remaining: number, color: PaletteColor, debuff = false, stacks?: number) => {
      const key = `${id}`;
      seen.add(key);
      const duration = Math.max(remaining, this.buffSeen.get(key) ?? remaining);
      this.buffSeen.set(key, duration);
      out.push({ id, name, remaining, duration: Math.max(0.01, duration), color, debuff, stacks });
    };
    for (const [key, until] of a.buffs) {
      const left = until === Infinity ? 1 : Math.max(0, until - a.time);
      const name = SKILLS.has(key) ? SKILLS.get(key).name : key.replace(/^aura:/, '').replace(/[-:]/g, ' ');
      add(`buff:${key}`, name, left, key === 'rampage' ? 'red' : 'sand', false, key === 'rampage' ? a.rampage : undefined);
    }
    for (const b of (this.stage as { timedBuffs?: (actor: Actor) => { source: string; remaining: number }[] } | null)?.timedBuffs?.(a) ?? []) {
      const shrine = b.source.startsWith('shrine:');
      add(b.source, b.source.split(':').pop()!.replace(/-/g, ' '), b.remaining, shrine ? 'cyan' : 'lime');
    }
    // light and dark, for a hero who has something that counts there
    if (this.minds.version !== a.stats.version) {
      const of = (when: string) => a.stats.entries().some((e) => e.mod.when === when && !e.source.startsWith('mechanic:'));
      this.minds = { version: a.stats.version, inDark: of('inDark'), inLight: of('inLight') };
    }
    if (this.minds.inDark && a.stats.hasCondition('inDark')) add('in:dark', conditionName('inDark'), 1, 'plum');
    if (this.minds.inLight && a.stats.hasCondition('inLight')) add('in:light', conditionName('inLight'), 1, 'sand');
    // charges: one icon per kind held, the count as stacks
    for (const t of CHARGE_TYPES) {
      const n = a.charges.count[t];
      if (n > 0) add(`charge:${t}`, `${CHARGES[t].name} charges`, a.charges.left[t], CHARGES[t].color, false, n);
    }
    // curses on the hero (monster hexes)
    for (const c of a.curses.list) add(`curse:${c.id}`, c.name, Math.max(0, c.until - a.time), c.color, true);
    const ailments = new Map<string, { left: number; n: number }>();
    for (const x of a.ailments) {
      const cur = ailments.get(x.id);
      ailments.set(x.id, { left: Math.max(cur?.left ?? 0, x.remaining), n: (cur?.n ?? 0) + 1 });
    }
    for (const [id, x] of ailments) add(`ailment:${id}`, AILMENTS.get(id as never).name, x.left, AILMENT_COLOR[id] ?? 'plum', true, x.n);
    for (const k of [...this.buffSeen.keys()]) if (!seen.has(k)) this.buffSeen.delete(k);
    return out;
  }

  enter(stage: StageWorld, at: Vector3, facing: number): void {
    const prev = this.world;
    let world = this.phantom ? undefined : this.worlds.get(stage);
    if (prev && prev !== world) {
      if (prev === this.owned) {
        // the town's world (or the boot one) goes with the hero
        prev.dispose();
        this.worlds.forget(prev);
        this.owned = null;
      } else prev.removeHero(this.actor);
    }
    if (!world) {
      // a stage without its own world (the town), or a phantom anywhere: the hero brings one. A
      // phantom's has an event bus of its own too: its hits, lights and deaths stay its own, and its
      // blows shake nobody's picture.
      const services = this.phantom ? (Object.create(this.services, { events: { value: new EventBus<GameEvents>() }, shake: { value: () => {} } }) as ShellServices) : this.services;
      world = new CombatWorld({ services, root: stage.root, depth: 0, stage, ...(stage.wall ? { wall: (from: Vector3, to: Vector3, into?: boolean) => stage.wall!(from, to, into) } : {}) });
      if (!this.phantom) this.worlds.set(stage, world);
      this.owned = world;
    }
    this.world = world;
    this.stage = stage;
    world.addHero(this.actor, () => [this.hc.basic, ...this.hc.slots]);
    this.hc.attach(world.combat);
    stage.root.add(this.object);
    this.mover.stage = stage;
    this.hc.teleport([at.x, stage.groundY(at.x, at.z), at.z]);
    this.shelter(0); // (the shell says so where a hero arrives)
    this.actor.facing = facing;
    this.actor.impulse.set(0, 0, 0);
    this.riftwalk();
    this.ensureLight(stage.kind === 'town');
  }

  /** Riftwalker: more damage for each mechanic of the level the hero is in, by the sheet and the stage as they are now. */
  private riftwalk(): void {
    const { stats } = this.actor;
    const mechanics = this.stage?.kind === 'level' ? ((this.stage as { spec?: { mechanics: readonly string[] } }).spec?.mechanics.length ?? 0) : 0;
    const value = stats.get('damage.morePerMechanic') * mechanics;
    if (value > 0) stats.set('keystone:riftwalker', [{ stat: 'damage', kind: 'more', value }]);
    else stats.remove('keystone:riftwalker');
  }

  private ensureLight(town: boolean): void {
    if (this.phantom) return;
    const L = T.light;
    const radius = L.radius * Math.max(0.2, this.actor.stats.get('light.radius') || 1);
    if (!this.light || !this.light.alive) this.light = this.services.ctx.lights.request({ follow: this.hc.model, offset: [0, 1.7, 0], color: L.color, intensity: town ? L.town : L.intensity, radius, priority: 8, flicker: 'candle', name: 'hero' });
    else this.light.update({ intensity: town ? L.town : L.intensity, radius });
  }

  fixedUpdate(dt: number, intent: HeroIntent): void {
    const a = this.actor;
    if (this.services.dev().god) {
      a.iframes = Math.max(a.iframes, 0.1);
      a.life = Math.max(a.life, a.maxLife * 0.5);
    }
    if (ARRIVED.has(a) && (intent.attack || intent.dodge || intent.skill >= 0 || !!intent.held || Math.hypot(intent.move.x, intent.move.z) > 0.1)) this.acted();
    if (this.grace > 0) {
      this.grace -= dt;
      if (this.grace > 0) a.iframes = Math.max(a.iframes, 2 * dt);
    }
    if (intent.flask && a.alive && a.flask!.drink()) this.drank();
    this.input.set(intent);
    this.hc.fixedUpdate(this.ctrl, dt);
    if (a.alive) this.on = this.hc.aurasOn();
    // conditions the tree promises (moving, lowLife, recentlyKilled... are the Actor's)
    a.stats.setCondition('inLight', this.stage?.kind === 'level' && !a.stats.hasCondition('inDark'));
    if (this.owned && this.world === this.owned) this.world.fixedUpdate(dt);
  }

  update(dt: number): void {
    if (this.owned && this.world === this.owned) this.world.update(dt, this.services.ctx.physics.alpha);
    this.hc.update(dt);
    const p = this.hc.model.position;
    this.shadow.place(p.x, this.stage?.groundY(p.x, p.z) ?? 0, p.z, Math.max(0, p.y - (this.stage?.groundY(p.x, p.z) ?? 0)));
    if (this.light) {
      const r = T.light.radius * Math.max(0.2, this.actor.stats.get('light.radius') || 1);
      if (Math.abs(this.light.radius - r) > 1e-3) this.light.update({ radius: r });
    }
  }

  setLevel(level: number): void {
    this.level = level;
    this.actor.level = level;
    this.rescaled(() => this.actor.stats.set('level', levelMods(level)));
    if (usesDefaultGems(this.sockets)) this.setSkills(this.sockets); // the default gems grow with the hero
  }

  wears(f: (o: Object3D) => void): void {
    this.hc.outfit.made = this.hc.weapons.made = f;
  }

  scarf(color: string | null): void {
    this.hc.outfit.scarf(color);
  }

  get auras(): readonly number[] {
    return this.on;
  }

  set auras(slots: readonly number[]) {
    this.on = slots;
  }

  get rested(): readonly string[] {
    return this.laid.away;
  }

  set rested(gems: readonly string[]) {
    this.laid = { away: gems, due: [] };
  }

  /** The skill bar from the save's sockets (the shell calls it after a load, a new run and `changed('skills')`). */
  setSkills(skills: SaveData['hero']['skills']): void {
    // the auras to go on with are their gems', wherever those are now (one who is down may have them moved)
    this.on = this.on.flatMap((i) => {
      const was = this.sockets.find((s) => s.slot === i)?.gem;
      const now = was && (skills.find((s) => s.gem?.uid === was.uid) ?? skills.find((s) => s.gem?.gem?.id === was.gem?.id));
      return now ? now.slot : [];
    });
    const other = skills !== this.sockets;
    this.sockets = skills;
    const specs = slotsFromSave({ skills } as SaveData['hero'], this.level, this.actor.stats);
    const same = (spec: SlotSpec | null, i: number) => {
      const s = this.hc.slots[i];
      return s && spec ? s.id === spec.skill && s.level === (spec.level ?? 1) && JSON.stringify(s.supports) === JSON.stringify(spec.supports ?? []) : !s && !spec;
    };
    if (!specs.every(same)) this.hc.setSlots(specs);
    if (!other || !this.laid.due.length) return;
    // the set taken up goes on with the auras it was put away with
    const due = skills.filter((s) => s.gem && this.laid.due.includes(s.gem.uid)).map((s) => s.slot);
    this.laid = { ...this.laid, due: [] };
    if (this.actor.alive) {
      this.hc.resumeAuras(due);
      this.on = this.hc.aurasOn(); // (now: under a pause no step says so before the run is saved)
    } else this.on = due;
  }

  setMods(source: string, mods: readonly Mod[]): void {
    const levels = [...mods, ...(this.sources.get(source) ?? [])].some((m) => m.stat === 'skill.level');
    this.rescaled(() => {
      if (mods.length) this.actor.stats.set(source, mods);
      else this.actor.stats.remove(source);
    });
    if (mods.length) this.sources.set(source, mods);
    else this.sources.delete(source);
    if (source !== 'starter') this.refreshStarter();
    this.riftwalk();
    // gear's "+1 to the level of fire skill gems" re-levels the bar, put on or taken off
    if (levels) {
      this.setSkills(this.sockets);
    }
  }

  shed(refilled = false): void {
    // (the set on is filled anew: what the other had on waits on)
    if (!refilled) {
      const on = this.actor.alive ? this.hc.aurasOn() : this.on;
      this.laid = { away: this.sockets.flatMap((s) => (s.gem && on.includes(s.slot) ? s.gem.uid : [])), due: this.laid.away };
    }
    this.hc.drop();
    this.actor.endMotion(true);
    this.world?.combat.endAll(this.actor);
    this.actor.charges.clear();
    this.on = [];
    for (const s of this.hc.slots) for (const key of s ? [s.id, `aura:${s.id}`] : []) this.actor.removeBuff(key);
  }

  /**
   * As the combat tools count it (`skillDps`), between what it does to one foe and to three: the best it
   * casts by hand, and beside that whatever fights by itself (skeletons, a totem).
   */
  power(): number {
    const sheet = new StatSheet(T.base);
    sheet.set('level', levelMods(this.level));
    if (this.actor.stats.hasSource('starter')) sheet.set('starter', starterWeapon());
    for (const [source, mods] of this.sources) sheet.set(source, mods);
    let [hand, alone] = [0, 0];
    for (const spec of [{ skill: this.hc.basic.id }, ...slotsFromSave({ skills: this.sockets } as SaveData['hero'], this.level, sheet)] as (SlotSpec | null)[]) {
      if (!spec) continue;
      const s = buildSkill(spec.skill, spec.supports ?? [], sheet, { level: spec.level });
      const { total, pack } = skillDps(sheet, s, NOBODY, 3).dps;
      const deals = Math.sqrt(total * pack);
      if (s.placement === 'totem' || s.delivery.kind === 'summon') alone += deals;
      else hand = Math.max(hand, deals);
    }
    return hand + alone;
  }

  /** The starter sword stays until some gear source brings weapon damage. */
  private refreshStarter(): void {
    let armed = false;
    for (const mods of this.sources.values()) if (mods.some((m) => m.stat.startsWith('weapon.') && m.stat.endsWith('.max'))) armed = true;
    if (armed) this.actor.stats.remove('starter');
    else if (!this.actor.stats.hasSource('starter')) this.actor.stats.set('starter', starterWeapon());
  }

  /** Change the sheet keeping life, mana and shield fractions. */
  private rescaled(change: () => void): void {
    const a = this.actor;
    const prev = { life: a.maxLife, mana: a.maxMana, es: a.maxEs };
    change();
    if (prev.life > 0) a.life = Math.min(a.maxLife, (a.life / prev.life) * a.maxLife);
    if (prev.mana > 0) a.mana = Math.min(a.maxMana, (a.mana / prev.mana) * a.maxMana);
    if (prev.es > 0) a.es = Math.min(a.maxEs, (a.es / prev.es) * a.maxEs);
    else a.es = Math.min(a.es, a.maxEs);
  }

  /**
   * The hero as data (save-states): the controller and its actor, where the mover stands, the
   * stat sources the shell set, the bar's sockets, and the clock of a world it owns (the town's).
   */
  saveState(): RealHeroState {
    return {
      hc: this.hc.save(),
      mover: this.mover.save(),
      level: this.level,
      sockets: structuredClone(this.sockets),
      auras: [...this.on],
      ...(this.laid.away.length ? { laid: [...this.laid.away] } : {}),
      grace: this.grace,
      arrived: ARRIVED.has(this.actor),
      sources: [...this.sources],
      owned: this.owned && this.world === this.owned ? this.owned.save() : null,
    };
  }

  /** Why `s` can't be loaded (null: it fits): every skill and support it names is one this game knows. */
  fits(s: RealHeroState): string | null {
    const gem = (link: unknown) => (typeof link === 'string' ? link : typeof link === 'object' && link && 'gem' in link ? (link as { gem: unknown }).gem : link);
    const name = (g: unknown) => (typeof g === 'string' ? g : (g as { id?: string } | null)?.id);
    for (const spec of [s.hc.specs.basic, ...s.hc.specs.slots]) {
      if (!spec) continue;
      if (!SKILLS.has(spec.skill)) return `no skill gem "${spec.skill}" in this game`;
      for (const link of spec.supports ?? []) {
        const id = name(gem(link));
        if (id && !SUPPORTS.has(id)) return `no support gem "${id}" in this game`;
      }
    }
    try {
      if (s.hc.action) loadSkill(s.hc.action.skill);
    } catch (e) {
      return (e as Error).message;
    }
    return null;
  }

  /** Back to `saveState()` in the stage it was in (`enter` it first); `others` fight in the same world, which goes on last. */
  loadState(s: RealHeroState, actors: ActorIndex, others?: (actors: ActorIndex) => void): void {
    this.level = s.level;
    this.sockets = s.sockets;
    this.on = s.auras ?? [];
    this.laid = { away: s.laid ?? [], due: [] };
    this.grace = s.grace;
    if (s.arrived) ARRIVED.add(this.actor);
    else ARRIVED.delete(this.actor);
    this.sources.clear();
    for (const [k, v] of s.sources) this.sources.set(k, v);
    // the town's world (the hero's own): combat's actors first, the hero through them, the world last
    const own = s.owned && this.owned && this.world === this.owned ? this.owned : null;
    let index = actors;
    if (own) {
      own.make(s.owned!);
      const inWorld = own.index();
      index = (id) => actors(id) ?? inWorld(id);
    }
    this.hc.load(s.hc, index);
    this.mover.load(s.mover);
    others?.(index);
    own?.load(s.owned!, index);
    this.hc.model.position.copy(this.mover.position);
  }

  shelter(seconds: number): void {
    this.grace = seconds;
    if (seconds > 0) ARRIVED.add(this.actor);
    else ARRIVED.delete(this.actor);
  }

  get sheltered(): number {
    return ARRIVED.has(this.actor) ? Math.max(this.grace, 1e-6) : 0; // (nobody notices it for as long as it does nothing)
  }

  /** Its first deed in a level: from now on it is noticed, and can be hurt. */
  private acted(): void {
    this.shelter(0);
  }

  flask(): FlaskView {
    const f = this.actor.flask!;
    return { draughts: f.draughts, size: f.size, next: f.next, drinking: f.drinking };
  }

  /** A draught goes down: heard and seen, whatever else the hero is doing. */
  private drank(): void {
    const { particles, audio } = this.services.ctx;
    const at = this.actor.position.clone().setY(this.actor.position.y + 1);
    particles.burst('sparkle', at, { count: 14, colors: ['red', 'orange', 'sand'] });
    if (!this.phantom) audio.play('rl.flask');
  }

  refill(): void {
    const a = this.actor;
    if (!a.alive) return;
    a.life = a.unreservedLife;
    a.mana = a.unreservedMana;
    a.es = a.maxEs;
    a.flask!.refill();
  }

  restore(): void {
    const a = this.actor;
    if (!a.alive || a.deadFor >= 0) this.hc.revive();
    for (const key of [...a.buffs.keys()]) a.removeBuff(key);
    a.cure();
    a.charges.clear();
    a.curses.clear();
    a.hitStop = 0;
    a.iframes = 0;
    a.impulse.set(0, 0, 0);
    this.hc.cooldowns.clear();
    this.hc.resumeAuras(this.on);
    this.refill();
  }

  /** Move by (dx, dz) without disturbing what the hero is doing (a phantom following its player). */
  nudge(dx: number, dz: number): void {
    const m = this.mover.position;
    m.x += dx;
    m.z += dz;
    if (this.stage) m.y = Math.max(m.y, this.stage.groundY(m.x, m.z));
    this.actor.position.copy(m);
  }

  /** Put the hero at `at` now (a phantom too far from its player), facing `facing`. */
  snap(at: Vector3, facing: number): void {
    this.hc.teleport([at.x, this.stage?.groundY(at.x, at.z) ?? at.y, at.z]);
    this.actor.facing = facing;
  }

  emote(name: string): void {
    if (name === 'victory' || name === 'wave') this.hc.celebrate();
    // 'death' plays by itself (the controller's dead state), 'hurt' is the hit react
  }

  dispose(): void {
    this.light?.release();
    this.light = null;
    this.actor.die(null, true); // for good: nothing goes on chasing it
    this.world?.removeHero(this.actor);
    this.owned?.dispose();
    this.hc.dispose();
    this.silhouette?.dispose();
    this.object.removeFromParent();
  }
}

/** How a hero is made: the player's, or another player's (`HeroController.follows`), here as a fighter or a phantom (`RealHero.phantom`). */
export interface HeroOptions {
  readonly phantom?: boolean;
  readonly follows?: boolean;
}

/** The HeroFactory over the shared stage worlds. */
export function realHeroFactory(worlds: Worlds): HeroFactory {
  return {
    async create(services: ShellServices, save: SaveData['hero'], options: HeroOptions = {}): Promise<HeroPort> {
      const hero = await services.ctx.loadModel(HERO_MODEL, { castShadow: !options.phantom });
      return new RealHero(services, worlds, hero.scene, save, options);
    },
  };
}
