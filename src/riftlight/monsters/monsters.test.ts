// @ts-expect-error -- three's own record of a drawn mesh: private, no types
import RenderObject from 'three/src/renderers/common/RenderObject.js';
import { AnimationMixer, type Mesh, type SkinnedMesh, Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { disposeObject } from '../../engine';
import { analyzeClip, compileClip, validateClip } from '../../engine/animation';
import { BodyFx } from '../actors/bodyFx';
import { StatSheet } from '../core/mods';
import { levelSpec } from '../levels/rift';
import { Rng } from '../core/rng';
import { type ActorLike, asDamageType, type Hit, type HitResult } from '../core/types';
import {
  ARCHETYPES,
  BOSS_ATTACKS,
  BossBrain,
  BOSSES,
  bossSkills,
  buildBoss,
  buildMonster,
  clearMonsterCache,
  contrast,
  createTelegraph,
  crossover,
  designedBoss,
  ELITE_MODS,
  generateBoss,
  generateGenome,
  generatePack,
  genomeBudget,
  genomeCost,
  MONSTER_SKILLS,
  monsterCache,
  MonsterBrain,
  MonsterRuntime,
  MonsterSkins,
  mutate,
  Pack,
  PARTS,
  PLANS,
  validateGenome,
  type BrainWorld,
  type MonsterBody,
  type MonsterEvent,
} from '.';
import { AIM_RANGE } from '../combat/tuning';
import { NOTICES } from './brains/brain';
import { auraMaterial } from './geometry';
import { skinGlowMaterial, skinMaterial, skinOf, skinRegion } from './skin';

describe('registries', () => {
  it('have the content the design asks for', () => {
    expect(PLANS.size).toBeGreaterThanOrEqual(9);
    expect(PARTS.size).toBeGreaterThanOrEqual(60);
    expect(ARCHETYPES.size).toBeGreaterThanOrEqual(10);
    expect(ELITE_MODS.size).toBeGreaterThanOrEqual(20);
    expect(BOSSES.all().map((b) => b.level).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  // the elite behaviours whose parameter is a damage type ('deathNova:fire'): ELITE_BEHAVIOURS in brains/elite.ts
  it('every damage type named in data exists (boss attacks, elite behaviours that hit)', () => {
    for (const a of BOSS_ATTACKS.all()) if (a.params?.damage !== undefined) expect(() => asDamageType(a.params!.damage), a.id).not.toThrow();
    for (const e of ELITE_MODS.all()) {
      const [behaviour, param] = (e.behaviour ?? '').split(':');
      if (param && ['deathNova', 'trail', 'strikes'].includes(behaviour!)) expect(() => asDamageType(param), e.id).not.toThrow();
    }
  });

  it('parts fit real slots, archetype skills and boss attacks resolve', () => {
    for (const p of PARTS.all()) {
      expect(p.fits.length, p.id).toBeGreaterThan(0);
      expect(p.cost ?? 1, p.id).toBeGreaterThanOrEqual(0);
    }
    for (const a of ARCHETYPES.all()) for (const s of a.skills) expect(['melee', 'bolt'].includes(s) || MONSTER_SKILLS.has(s), `${a.id}: ${s}`).toBe(true);
    for (const b of BOSSES.all()) {
      for (const p of b.phases) for (const id of [...p.attacks, ...(p.onEnter ?? [])]) expect(BOSS_ATTACKS.has(id), `${b.id}: ${id}`).toBe(true);
      for (const s of bossSkills(b)) expect(MONSTER_SKILLS.has(s), `${b.id}: ${s}`).toBe(true);
      expect(validateGenome(b.genome), b.id).toEqual([]);
      expect(b.genome.rank).toBe('boss');
    }
  });
});

describe('genomes', () => {
  it('are deterministic per seed and valid', () => {
    const a = generateGenome(new Rng(42), { depth: 5, tags: ['fire'] });
    const b = generateGenome(new Rng(42), { depth: 5, tags: ['fire'] });
    expect(a).toEqual(b);
    expect(generateGenome(new Rng(43), { depth: 5, tags: ['fire'] })).not.toEqual(a);
    for (let i = 0; i < 60; i++) {
      const g = generateGenome(new Rng(`g${i}`), { depth: 1 + i, rank: (['normal', 'magic', 'rare', 'boss'] as const)[i % 4] });
      expect(validateGenome(g), JSON.stringify(g)).toEqual([]);
    }
  });

  it('respect the plan and the power budget', () => {
    for (const plan of PLANS.all()) {
      for (let i = 0; i < 6; i++) {
        const g = generateGenome(new Rng(`${plan.id}${i}`), { plan: plan.id, depth: 1 });
        expect(g.plan).toBe(plan.id);
        const required = g.parts.filter((p) => p.socket === 'head' || p.socket === 'eyes').reduce((s, p) => s + (PARTS.get(p.part).cost ?? 1), 0);
        expect(genomeCost(g)).toBeLessThanOrEqual(genomeBudget(1) + required);
        if (plan.slots.head) expect(g.parts.some((p) => p.socket === 'head')).toBe(true);
      }
    }
  });

  it('evolve: mutate and crossover stay valid and deterministic', () => {
    const a = generateGenome(new Rng(1), { plan: 'quadruped' });
    const b = generateGenome(new Rng(2), { plan: 'hexapod' });
    expect(mutate(a, new Rng('m'), 0.5)).toEqual(mutate(a, new Rng('m'), 0.5));
    for (let i = 0; i < 30; i++) {
      const m = mutate(a, new Rng(i), 1);
      expect(validateGenome(m)).toEqual([]);
      const c = crossover(a, b, new Rng(i));
      expect(validateGenome(c)).toEqual([]);
      expect(['quadruped', 'hexapod']).toContain(c.plan);
    }
  });

  it('packs share one body shape (and so their clips)', () => {
    const pack = generatePack(new Rng('pack'), { depth: 9, tags: ['insect'], archetype: 'swarm' });
    expect(pack.genomes.length).toBeGreaterThanOrEqual(5);
    const shapes = new Set(pack.genomes.map((g) => JSON.stringify([g.plan, g.genes, g.parts])));
    expect(shapes.size).toBe(1);
    for (const g of pack.genomes) expect(validateGenome(g)).toEqual([]);
    const a = buildMonster(pack.genomes[0]!);
    const b = buildMonster(pack.genomes[1]!);
    expect(a.clip('Walk')).toBe(b.clip('Walk'));
  });

  it('palettes read against the floor', () => {
    for (let i = 0; i < 40; i++) {
      const g = generateGenome(new Rng(`p${i}`));
      expect(contrast(g.palette.primary, 0x333c57), JSON.stringify(g.palette)).toBeGreaterThan(1.6);
    }
  });
});

describe('buildMonster', () => {
  it('builds every plan × archetype deterministically and quickly', () => {
    for (const plan of PLANS.all()) {
      for (const arch of ARCHETYPES.all()) {
        const g = generateGenome(new Rng(`${plan.id}:${arch.id}`), { plan: plan.id, archetype: arch.id });
        const m = buildMonster(g);
        expect(m.rig.joints[0]).toBe('Body');
        expect(m.clipNames).toEqual(expect.arrayContaining(['Idle', 'Walk', 'Run', 'Hit', 'Death', 'Spawn']));
        expect(m.skills.length).toBeGreaterThan(0);
        for (const s of m.skills) {
          const skill = MONSTER_SKILLS.get(s);
          expect(m.clipNames, `${plan.id}/${arch.id} ${s}`).toContain(skill.anim);
        }
        expect(m.radius).toBeGreaterThan(0);
        expect(m.height).toBeGreaterThan(0.15);
        const again = buildMonster(g);
        const names: string[] = [];
        again.object.traverse((o) => names.push(`${o.name}@${o.position.toArray().map((v) => v.toFixed(4))}`));
        const first: string[] = [];
        m.object.traverse((o) => first.push(`${o.name}@${o.position.toArray().map((v) => v.toFixed(4))}`));
        expect(names).toEqual(first);
      }
    }
  });

  it('marks hit frames inside attack clips, after the wind-up', () => {
    const m = buildMonster(generateGenome(new Rng(5), { plan: 'brute', archetype: 'tank' }), { eager: true });
    for (const name of m.clipNames) {
      const info = m.clipInfo(name)!;
      if (info.kind !== 'attack') continue;
      expect(info.hitFrame, name).not.toBeNull();
      expect(info.hitFrame!).toBeGreaterThan(0);
      expect(info.hitFrame!).toBeLessThanOrEqual(info.frames);
      expect(info.windup![1]).toBeLessThanOrEqual(info.hitFrame!);
      expect(m.clip(name)!.userData.hit).toBeCloseTo(info.hitFrame! / 30);
    }
  });
});

describe('skin and merged meshes', () => {
  const meshes = (m: ReturnType<typeof buildMonster>) => {
    const out: Mesh[] = [];
    m.object.traverse((o) => (o as Mesh).isMesh && o.name !== 'EliteAura' && out.push(o as Mesh));
    return out;
  };

  it('draws every body with the two shared skin materials, a mesh or two per joint', () => {
    for (const plan of PLANS.all()) {
      const m = buildMonster(generateGenome(new Rng(`skin:${plan.id}`), { plan: plan.id }));
      const list = meshes(m);
      for (const mesh of list) expect([skinMaterial(), skinGlowMaterial()], `${plan.id} ${mesh.name}`).toContain(mesh.material);
      expect(list.length, plan.id).toBeLessThanOrEqual(m.rig.joints.length * 2);
      for (const sole of m.rig.soles) expect(m.object.getObjectByName(sole), `${plan.id} ${sole}`).toBeTruthy();
      for (const mesh of list) expect((mesh.geometry.userData.triColors as Uint8Array).length, mesh.name).toBe(((mesh.geometry.index?.count ?? 0) / 3) * 4);
    }
  });

  describe('a whole body', () => {
    const genomes = [
      ...PLANS.all().map((plan) => generateGenome(new Rng(`whole:${plan.id}`), { plan: plan.id, rank: 'rare' })),
      designedBoss(5).genome,
      designedBoss(9).genome, // a centipede: 65 joints with something on them
    ];
    /** A clip's `at` (0..1) on a body, its scale and place aside. */
    const pose = (m: ReturnType<typeof buildMonster>, clip: string, at: number) => {
      const mixer = new AnimationMixer(m.object);
      mixer.clipAction(m.clip(clip)!).play();
      mixer.setTime((m.clip(clip)!.duration - 1e-4) * at);
      m.object.updateMatrixWorld(true);
    };
    const at = new Vector3();

    it('stands in every pose where its joints’ own meshes do, in the same colours', () => {
      for (const g of genomes) {
        const own = buildMonster(g);
        const whole = buildMonster(g, { whole: true });
        for (const [clip, t] of [['Walk', 0.3], ['Death', 1], [own.clipNames.find((n) => own.clipInfo(n)!.kind === 'attack')!, 0.5]] as const) {
          pose(own, clip, t);
          pose(whole, clip, t);
          for (const body of meshes(whole) as SkinnedMesh[]) {
            const { geometry, material, skeleton } = body;
            const next = new Map<Mesh, number>();
            const mates = new Map(meshes(own).filter((m) => m.material === material).map((m) => [m.parent!.name, m]));
            const bone = geometry.getAttribute('skinIndex');
            let far = 0;
            let other = 0;
            for (let i = 0; i < bone.count; i++) {
              const mate = mates.get(skeleton.bones[bone.getX(i)]!.name)!;
              const k = next.get(mate) ?? 0;
              next.set(mate, k + 1);
              const there = new Vector3().fromBufferAttribute(mate.geometry.getAttribute('position'), k).applyMatrix4(mate.matrixWorld);
              far = Math.max(far, body.getVertexPosition(i, at).applyMatrix4(body.matrixWorld).distanceTo(there));
              for (const name of Object.keys(mate.geometry.attributes)) {
                const [a, b] = [geometry.getAttribute(name), mate.geometry.getAttribute(name)];
                for (let c = 0; c < b.itemSize; c++) if (a.getComponent(i, c) !== b.getComponent(k, c)) other++;
              }
            }
            expect(far, `${g.plan} ${clip} ${body.name}`).toBeLessThan(1e-4);
            expect(other, `${g.plan} ${body.name}: attributes`).toBe(0);
            expect([...mates.values()].every((m) => next.get(m) === m.geometry.getAttribute('position').count), `${g.plan} ${body.name}: every vertex`).toBe(true);
          }
        }
      }
    });

    it('is the same shader to three whether first drawn whole, flashing or already dissolving', () => {
      /** three's own key for the shader `mesh` is drawn with. */
      const key = (mesh: SkinnedMesh) => {
        const { geometry, material } = mesh;
        const record = { object: mesh, geometry, material, clippingContext: null, context: { id: 1 }, renderer: { backend: { isWebGPUBackend: true } } };
        return (Object.assign(Object.create(RenderObject.prototype) as object, record) as unknown as { getMaterialCacheKey(): number }).getMaterialCacheKey();
      };
      const drawn = (act: (fx: BodyFx) => void) => {
        const whole = buildMonster(genomes[0]!, { whole: true });
        act(new BodyFx(whole.object));
        return (meshes(whole) as SkinnedMesh[]).filter((m) => m.skeleton).map(key);
      };
      const first = drawn(() => {});
      expect(new Set(first).size, 'skin and glow').toBe(2);
      expect(drawn((fx) => fx.flash())).toEqual(first);
      expect(drawn((fx) => fx.dissolve(0.4))).toEqual(first);
    });

    it('is a draw or two whatever its joints, in one of two shader sizes and no more vertex buffers than WebGPU reads', () => {
      for (const g of genomes) {
        const list = meshes(buildMonster(g, { whole: true })) as SkinnedMesh[];
        expect(list.length, g.plan).toBeLessThanOrEqual(2);
        for (const m of list) {
          expect([32, 72], g.plan).toContain(m.skeleton.bones.length);
          expect(new Set(Object.values(m.geometry.attributes).map((a) => ('data' in a ? a.data : a))).size, g.plan).toBeLessThanOrEqual(8);
        }
      }
    });

    it('never leaves the ball it is culled by', () => {
      for (const g of genomes) {
        const m = buildMonster(g, { whole: true });
        for (const clip of m.clipNames)
          for (const t of [0.25, 0.5, 0.75, 1]) {
            pose(m, clip, t);
            for (const body of meshes(m) as SkinnedMesh[]) {
              let out = 0;
              for (let i = 0; i < body.geometry.getAttribute('position').count; i += 3) out = Math.max(out, body.getVertexPosition(i, at).distanceTo(body.boundingSphere!.center));
              expect(out, `${g.plan} ${clip} at ${t}`).toBeLessThan(body.boundingSphere!.radius);
            }
          }
      }
    });
  });

  it('pack mates built from one set share its merged meshes, freed with the set and not with a body', () => {
    const pack = generatePack(new Rng('skin-pack'), { depth: 3, size: 3 });
    const skins = new MonsterSkins();
    const mate = buildMonster(pack.genomes[1]!, { skins });
    const a = meshes(mate).map((m) => m.geometry);
    const b = meshes(buildMonster(pack.genomes[2]!, { skins })).map((m) => m.geometry);
    expect(a.every((g, i) => g === b[i])).toBe(true);
    let freed = 0;
    for (const g of a) g.addEventListener('dispose', () => freed++);
    disposeObject(mate.object);
    expect(freed, 'freed with one body').toBe(0);
    skins.dispose();
    expect(freed, 'freed with the set').toBe(a.length);
  });

  it('a body built without a set has meshes of its own, freed with it', () => {
    const g = generateGenome(new Rng('skin-own'));
    const m = buildMonster(g);
    const own = meshes(m).map((x) => x.geometry);
    expect(meshes(buildMonster(g))[0]!.geometry).not.toBe(own[0]);
    let freed = 0;
    for (const x of own) x.addEventListener('dispose', () => freed++);
    disposeObject(m.object);
    expect(freed).toBe(own.length);
  });

  it('auras of every colour are one shader', () => {
    expect(auraMaterial(0x41a6f6)).not.toBe(auraMaterial(0xb13e53));
    expect(auraMaterial(0x41a6f6).customProgramCacheKey()).toBe(auraMaterial(0xb13e53).customProgramCacheKey());
  });

  it('picks a skin from the genes, with a default for genomes saved before them', () => {
    const g = generateGenome(new Rng('skin-genes'), { plan: 'quadruped' });
    expect(g.genes.pattern).toBeGreaterThanOrEqual(0);
    const old = { ...g, genes: Object.fromEntries(Object.entries(g.genes).filter(([k]) => !['pattern', 'patternScale', 'markHue'].includes(k))) };
    expect(skinOf(old)).toEqual(skinOf({ ...old, seed: old.seed + 1 }));
    expect(skinRegion([0, 0, 0, 0], [0.8, 0, 0, 0])).toBe(1);
    expect(skinRegion([0, 0, 0, 0.05], [0, 4, 0, 0])).toBe(2);
    expect(skinRegion([0, 0, 0, 0.12], [0, 4, 0, 0])).toBe(0);
  });

  it('dresses bosses and marks archetypes without touching their stats', () => {
    const boss = BOSSES.get('vorgath');
    const m = buildMonster(boss.genome);
    const plain = buildMonster({ ...boss.genome, rank: 'rare' });
    const tris = (x: ReturnType<typeof buildMonster>) => meshes(x).reduce((s, mesh) => s + (mesh.geometry.index?.count ?? 0), 0);
    expect(tris(m)).toBeGreaterThan(tris(plain));
    const bomber = generateGenome(new Rng('mark'), { plan: 'blob', archetype: 'bomber', parts: { core: null } });
    for (const p of PARTS.all().filter((x) => x.tags.includes('mark') || x.tags.includes('dress') || x.tags.includes('default'))) {
      expect(p.mods, p.id).toEqual([]);
      expect([p.cost, p.weight], p.id).toEqual([0, 0]);
    }
    expect(meshes(buildMonster(bomber)).some((x) => x.material === skinGlowMaterial())).toBe(true);
  });
});

describe('monster clips pass the hero checks', () => {
  // One monster per plan (plus a boss): every clip validated and measured like `npm run anim -- check`.
  const genomes = [...PLANS.all().map((p) => generateGenome(new Rng(`clips:${p.id}`), { plan: p.id })), BOSSES.get('xal-vey').genome];
  for (const g of genomes) {
    it(`${g.plan} (${g.archetype})`, () => {
      const m = g.rank === 'boss' ? buildBoss(BOSSES.all().find((b) => b.genome === g)!) : buildMonster(g);
      const probe = buildMonster(g).object;
      probe.scale.setScalar(1);
      for (const def of m.defs) {
        expect(validateClip(def, m.rig), def.name).toEqual([]);
        const r = analyzeClip(probe, m.rig, def, m.clip(def.name)!);
        expect(r.problems, `${g.plan} ${def.name}`).toEqual([]);
        expect(Number.isFinite(r.minSoleY) || !m.rig.soles.length).toBe(true);
      }
    });
  }
});

// ---------------------------------------------------------------- brains

class FakeActor implements ActorLike {
  static next = 1;
  readonly id = FakeActor.next++;
  readonly stats = new StatSheet({ life: 100 });
  radius = 0.4;
  life = 100;
  mana = 0;
  level = 1;
  constructor(
    readonly faction: 'hero' | 'monster',
    readonly position: Vector3,
  ) {}
  get alive() {
    return this.life > 0;
  }
  takeHit(hit: Hit): HitResult {
    const total = Object.values(hit.damage).reduce((s, v) => s + (v ?? 0), 0);
    this.life -= total;
    return { total, byType: hit.damage, crit: false, killed: this.life <= 0, ailments: [] };
  }
  push(): void {}
}

class FakeBody implements MonsterBody {
  used: string[] = [];
  events: MonsterEvent[] = [];
  conditions = new Map<string, boolean>();
  moving: Vector3 | null = null;
  telegraphs = 0;
  private cool = new Map<string, number>();
  private busyFor = 0;
  constructor(readonly actor: FakeActor) {}
  moveTo(t: Vector3): void {
    this.moving = t.clone();
  }
  stop(): void {
    this.moving = null;
  }
  face(): void {}
  useSkill(id: string, _target?: unknown, scripted = false): boolean {
    if (this.busy() || (!scripted && (this.cool.get(id) ?? 0) > 0)) return false;
    this.used.push(id);
    this.cool.set(id, MONSTER_SKILLS.get(id).cooldown);
    this.busyFor = MONSTER_SKILLS.get(id).castTime;
    return true;
  }
  busy(): boolean {
    return this.busyFor > 0;
  }
  cooldown(id: string): number {
    return this.cool.get(id) ?? 0;
  }
  telegraph(): void {
    this.telegraphs++;
  }
  setCondition(name: string, on: boolean): void {
    this.conditions.set(name, on);
  }
  emit(e: MonsterEvent): void {
    this.events.push(e);
  }
  tick(dt: number): void {
    this.busyFor -= dt;
    for (const [k, v] of this.cool) this.cool.set(k, v - dt);
    if (this.moving) {
      const d = this.moving.clone().sub(this.actor.position).setY(0);
      if (d.length() > 0.01) this.actor.position.addScaledVector(d.normalize(), Math.min(d.length(), 3 * dt));
    }
  }
}

function world(hero: FakeActor, brains: MonsterBrain[]): BrainWorld & { time: number } {
  return {
    time: 0,
    rng: new Rng('world'),
    enemies: (of, r) => (hero.alive && hero.position.distanceTo(of.position) <= r ? [hero] : []),
    allies: (of, r) => brains.filter((b) => b.body.actor !== of && b.body.actor.position.distanceTo(of.position) <= r),
  };
}

function run(brains: MonsterBrain[], bodies: FakeBody[], w: BrainWorld & { time: number }, seconds: number): void {
  for (let t = 0; t < seconds; t += 1 / 30) {
    w.time += 1 / 30;
    for (const b of brains) b.update(1 / 30, w);
    for (const b of bodies) b.tick(1 / 30);
  }
}

describe('brains', () => {
  it('a charger notices the hero, closes in and attacks', () => {
    const hero = new FakeActor('hero', new Vector3(0, 0, 0));
    const body = new FakeBody(new FakeActor('monster', new Vector3(9, 0, 0)));
    const brain = new MonsterBrain({ body, archetype: 'charger', skills: ['charge', 'bite'] });
    const w = world(hero, [brain]);
    run([brain], [body], w, 6);
    expect(brain.state).toBe('combat');
    expect(body.used).toContain('charge');
    expect(body.telegraphs).toBeGreaterThan(0);
    expect(body.used).toContain('bite');
  });

  it('a caster keeps its distance', () => {
    const hero = new FakeActor('hero', new Vector3(0, 0, 0));
    const body = new FakeBody(new FakeActor('monster', new Vector3(2, 0, 0)));
    const brain = new MonsterBrain({ body, archetype: 'caster', skills: ['firebolt'] });
    const w = world(hero, [brain]);
    run([brain], [body], w, 4);
    expect(body.actor.position.distanceTo(hero.position)).toBeGreaterThan(4);
    expect(body.used).toContain('firebolt');
  });

  it('a wall hides the hero: nobody notices or shoots through it; one that knows comes round', () => {
    const hero = new FakeActor('hero', new Vector3(0, 0, 0));
    const body = new FakeBody(new FakeActor('monster', new Vector3(6, 0, 0)));
    const brain = new MonsterBrain({ body, archetype: 'caster', skills: ['firebolt'] });
    let open = false;
    const w = { ...world(hero, [brain]), sees: () => open };
    const at = body.actor.position.clone();
    run([brain], [body], w, 4);
    expect(brain.state).toBe('idle');
    // its pack told it
    brain.alert(hero);
    body.actor.position.copy(at);
    run([brain], [body], w, 2);
    expect(brain.state).toBe('combat');
    expect(body.used, 'not a shot into the wall').toEqual([]);
    expect(brain.action).toBe('seek');
    expect(body.actor.position.length(), 'nearer than it would stand in sight of them').toBeLessThan(5);
    open = true;
    body.actor.position.copy(at);
    run([brain], [body], w, 2);
    expect(body.used).toContain('firebolt');
  });

  it('chased too far it goes home; held by a wall on its way, it settles there, as awake as before', () => {
    const hero = new FakeActor('hero', new Vector3(60, 0, 0));
    const walk = (held: boolean) => {
      const body = new FakeBody(new FakeActor('monster', new Vector3(0, 0, 0)));
      const brain = new MonsterBrain({ body, archetype: 'skirmisher', skills: ['bite'] });
      const w = world(hero, [brain]);
      hero.position.set(60, 0, 0);
      body.actor.position.set(25, 0, 0);
      brain.alert(hero);
      run([brain], [body], w, 1);
      expect(brain.state).toBe('leash');
      const at = body.actor.position.clone();
      if (held) body.moveTo = () => body.stop();
      run([brain], [body], w, held ? 2 : 12);
      expect(brain.state).toBe('idle');
      // and there it notices whoever comes by
      const home = brain.home.clone();
      hero.position.copy(body.actor.position).add(new Vector3(0, 0, 5));
      run([brain], [body], w, 1);
      expect(brain.state).toBe('combat');
      return { home, at };
    };
    expect(walk(false).home.length()).toBe(0);
    const { home, at } = walk(true);
    expect(home.distanceTo(at)).toBeLessThan(0.2);
  });

  it('on its way home and frozen at every turn, it goes on: only seconds it walked without coming nearer hold it', () => {
    const hero = new FakeActor('hero', new Vector3(200, 0, 0));
    const body = new FakeBody(new FakeActor('monster', new Vector3(25, 0, 0)));
    const brain = new MonsterBrain({ body, archetype: 'skirmisher', skills: ['bite'], home: new Vector3() });
    const w = world(hero, [brain]);
    brain.alert(hero);
    for (let i = 0; i < 90; i++) {
      w.time += 3; // (nobody asks a frozen one: `Actor.stopped`)
      brain.update(1 / 30, w);
      body.actor.position.x -= 0.004; // (chilled to the bone: a few centimetres between two thinks)
    }
    expect(brain.state).toBe('leash');
    expect(brain.home.length()).toBe(0);
  });

  it('on its way home and called back by its pack, then drawn off farther: the next way home begins afresh', () => {
    const hero = new FakeActor('hero', new Vector3(200, 0, 0));
    const at = [25, 0].map((x) => new FakeBody(new FakeActor('monster', new Vector3(x, 0, 0))));
    const [far, near] = at.map((body) => new MonsterBrain({ body, archetype: 'skirmisher', skills: ['bite'], home: new Vector3() }));
    const w = world(hero, [far!, near!]);
    far!.alert(hero);
    run([far!], [at[0]!], w, 1);
    expect(far!.state).toBe('leash');
    expect(far!.target).toBeNull();
    new Pack([far!, near!], undefined, 100);
    near!.alert(hero);
    expect(far!.state).toBe('combat');
    at[0]!.actor.position.set(60, 0, 0);
    run([far!], [at[0]!], w, 2);
    expect(far!.state).toBe('leash');
    expect(far!.home.length()).toBe(0);
    expect(at[0]!.actor.position.x).toBeLessThan(59);
  });

  it('nobody notices from off the screen, however big it is and its eyes', () => {
    const hero = new FakeActor('hero', new Vector3(0, 0, 0));
    const sees = (d: number) => {
      const body = new FakeBody(new FakeActor('monster', new Vector3(d, 0, 0)));
      const brain = new MonsterBrain({ body, archetype: 'sniper', skills: [], scale: 2, sight: 1.6, params: { strafe: 0 } });
      brain.update(1 / 30, world(hero, [brain]));
      return brain.state === 'combat';
    };
    expect(sees(NOTICES - 0.5)).toBe(true);
    expect(sees(NOTICES + 0.5)).toBe(false);
  });

  it('what it lobs, leaps or throws along a line, it starts only at what that reaches, and comes as near as it must', () => {
    for (const [archetype, skill, far] of [['mortar', 'mortar', AIM_RANGE], ['binder', 'hex', AIM_RANGE], ['leaper', 'leap', MONSTER_SKILLS.get('leap').range + 1], ['sniper', 'snipe', MONSTER_SKILLS.get('snipe').telegraph!.size * Math.SQRT2], ['tank', 'spikes', MONSTER_SKILLS.get('spikes').telegraph!.size * Math.SQRT2]] as const) {
      const hero = new FakeActor('hero', new Vector3(0, 0, 0));
      hero.radius = 1;
      const body = new FakeBody(new FakeActor('monster', new Vector3(20, 0, 0)));
      body.actor.radius = 1.6;
      const brain = new MonsterBrain({ body, archetype, skills: [skill], scale: 2 }); // (its reach grows with it; what it throws doesn't)
      const from: number[] = [];
      const use = body.useSkill.bind(body);
      body.useSkill = (id, ...rest) => (from.push(body.actor.position.length()), use(id, ...rest));
      brain.alert(hero);
      run([brain], [body], world(hero, [brain]), 20);
      expect(from.length, `${archetype} gets to it`).toBeGreaterThan(0);
      expect(Math.max(...from), archetype).toBeLessThanOrEqual(far);
    }
  });

  it('while four others aim long shots at the hero, nobody starts a fifth: a player reads so many lines and no more', () => {
    const hero = new FakeActor('hero', new Vector3(0, 0, 0));
    const body = new FakeBody(new FakeActor('monster', new Vector3(8, 0, 0)));
    const brain = new MonsterBrain({ body, archetype: 'sniper', skills: ['snipe'] });
    let aimed = 4;
    const w = { ...world(hero, [brain]), aimed: () => aimed };
    brain.alert(hero);
    run([brain], [body], w, 6);
    expect(body.used).toEqual([]);
    aimed = 3;
    run([brain], [body], w, 6);
    expect(body.used).toContain('snipe');
  });

  it('a totem never moves but still shoots', () => {
    const hero = new FakeActor('hero', new Vector3(0, 0, 0));
    const totem = new FakeBody(new FakeActor('monster', new Vector3(5, 0, 0)));
    const t = new MonsterBrain({ body: totem, archetype: 'totem', skills: ['firebolt', 'ward'] });
    const w = world(hero, [t]);
    run([t], [totem], w, 3);
    expect(totem.actor.position.x).toBe(5);
    expect(totem.used.length).toBeGreaterThan(0);
  });

  it('packs share aggro and spread out to flank', () => {
    const hero = new FakeActor('hero', new Vector3(0, 0, 0));
    const bodies = [0, 1, 2, 3].map((i) => new FakeBody(new FakeActor('monster', new Vector3(10 + i, 0, i * 0.5))));
    const brains = bodies.map((b) => new MonsterBrain({ body: b, archetype: 'skirmisher', skills: ['bite'] }));
    const pack = new Pack(brains);
    brains[3]!.alert(hero);
    expect(brains.every((b) => b.state === 'combat')).toBe(true);
    expect(new Set(brains.map((b) => b.slot.toFixed(2))).size).toBe(4);
    expect(pack.leader).toBeDefined();
  });

  it('elite behaviours act through the body', () => {
    const hero = new FakeActor('hero', new Vector3(0, 0, 0));
    const body = new FakeBody(new FakeActor('monster', new Vector3(3, 0, 0)));
    const brain = new MonsterBrain({ body, archetype: 'tank', skills: ['slam'], elite: ['shielded', 'frost-aura', 'splitter'] });
    const w = world(hero, [brain]);
    brain.alert(hero);
    run([brain], [body], w, 9);
    expect(body.conditions.get('shielded') !== undefined).toBe(true);
    expect(body.events.some((e) => e.type === 'aura')).toBe(true);
    body.actor.life = 0;
    run([brain], [body], w, 0.1);
    expect(body.events.some((e) => e.type === 'split')).toBe(true);
  });
});

describe('bosses', () => {
  it('run their phase script: thresholds, signatures, enrage', () => {
    const boss = BOSSES.get('vorgath');
    const hero = new FakeActor('hero', new Vector3(0, 0, 0));
    const actor = new FakeActor('monster', new Vector3(4, 0, 0));
    actor.life = 1000;
    const body = new FakeBody(actor);
    const brain = new BossBrain(boss, { body, skills: buildBoss(boss).skills, maxLife: 1000 });
    const w = world(hero, [brain]);
    brain.alert(hero);
    run([brain], [body], w, 8);
    expect(brain.phase).toBe(0);
    expect(brain.log.length).toBeGreaterThan(0);
    expect(body.events.some((e) => e.type === 'hazard')).toBe(true);
    actor.life = 500;
    run([brain], [body], w, 1);
    expect(brain.phase).toBe(1);
    actor.life = 200;
    run([brain], [body], w, 1);
    expect(brain.phase).toBe(2);
    expect(body.events.filter((e) => e.type === 'phase').length).toBe(2);
    brain.combatTime = boss.enrage.after;
    run([brain], [body], w, 0.1);
    expect(brain.enraged).toBe(true);
  });

  it('show every signature that hurts where it lands, and nothing that doesn’t come', () => {
    const hero = new FakeActor('hero', new Vector3(0, 0, 0));
    const fresh = () => {
      const body = new FakeBody(new FakeActor('monster', new Vector3(4, 0, 0)));
      const brain = new BossBrain(BOSSES.get('vorgath'), { body, skills: [], maxLife: 1000 });
      brain.alert(hero);
      return { body, brain };
    };
    for (const a of BOSS_ATTACKS.all()) {
      const { body, brain } = fresh();
      const skill = MONSTER_SKILLS.get(a.skill);
      const hurts = skill.delivery.kind !== 'summon'; // (rocks that fall after it show where themselves)
      expect(brain.fire(a.id), a.id).toBe(true);
      expect(body.telegraphs, `${a.id} plays ${skill.id}`).toBe(hurts || a.telegraph ? 1 : 0);
      // mid-attack it can start nothing, so it shows nothing
      expect(brain.fire(a.id)).toBe(false);
      expect(body.telegraphs).toBe(hurts || a.telegraph ? 1 : 0);
      // its script sets its pace, not the borrowed skill's cooldown
      body.tick(5);
      expect(brain.fire(a.id), `${a.id} again`).toBe(true);
    }
    // a gust is told how long and wide its cone was drawn
    const { body, brain } = fresh();
    brain.fire('gust');
    const gust = body.events.at(-1) as { data: Record<string, number> };
    expect(gust.data.size).toBeCloseTo(10 * 0.6);
    expect(gust.data.width).toBe(60);
  });

  it('charge as often as the attack says', () => {
    const boss = { ...BOSSES.get('vorgath'), phases: [{ ...BOSSES.get('vorgath').phases[0]!, attacks: ['arena-charge'], cadence: 100 }] };
    const hero = new FakeActor('hero', new Vector3(0, 0, 0));
    const body = new FakeBody(new FakeActor('monster', new Vector3(4, 0, 0)));
    const brain = new BossBrain(boss, { body, skills: [], maxLife: 1000 });
    brain.alert(hero);
    run([brain], [body], world(hero, [brain]), 20);
    expect(brain.log.map((l) => l.attack)).toEqual(['arena-charge', 'arena-charge']);
  });

  it('generateBoss is deterministic and themed by mechanics', () => {
    const a = generateBoss(new Rng(99), 20, ['gale', 'frostglass']);
    const b = generateBoss(new Rng(99), 20, ['gale', 'frostglass']);
    expect(a).toEqual(b);
    expect(a.name).toMatch(/^\S.*, the .+$/);
    expect(validateGenome(a.genome)).toEqual([]);
    const tagged = a.phases.flatMap((p) => p.attacks).filter((id) => BOSS_ATTACKS.get(id).tags.some((t) => t === 'gale' || t === 'frostglass'));
    expect(tagged.length).toBeGreaterThan(0);
  });

  it('rift bosses fight in four shapes, each as often; every phase has something to choose from, the last all of it', () => {
    const shapes = new Map<string, number>();
    const openings = new Set<string>();
    for (let seed = 0; seed < 300; seed++)
      for (const depth of [13, 31, 58]) {
        const { mechanics } = levelSpec(depth, seed);
        const boss = generateBoss(new Rng(seed).fork(depth), depth, mechanics);
        const where = `seed ${seed}, depth ${depth}`;
        const from = boss.phases.map((p) => p.from);
        expect([from[0], from.every((f, i) => i === 0 || f < from[i - 1]!)], where).toEqual([1, true]);
        const all = new Set(boss.phases.flatMap((p) => p.attacks));
        expect(all.size, where).toBe(4);
        for (const p of boss.phases) {
          expect(new Set(p.attacks).size, `${where}: ${p.name}`).toBeGreaterThanOrEqual(2);
          expect(p.attacks.some((id) => BOSS_ATTACKS.get(id).pattern !== 'summon'), `${where}: ${p.name} has a blow of its own`).toBe(true);
        }
        expect(new Set(boss.phases.at(-1)!.attacks), where).toEqual(all);
        expect([...all].some((id) => BOSS_ATTACKS.get(id).tags.some((x) => mechanics.includes(x as never))), `${where}: its rules' own`).toBe(true);
        shapes.set(from.join(), (shapes.get(from.join()) ?? 0) + 1);
        openings.add([...boss.phases[0]!.attacks].sort().join());
      }
    expect(shapes.size).toBe(4);
    for (const [shape, n] of shapes) expect(n / 900, shape).toBeGreaterThan(0.2);
    expect(openings.size).toBeGreaterThan(40);
  });
});

describe('the clips kept ready', () => {
  it('are a level’s shapes and some, the last used, without the poses they were baked from; asked for again those are the same', () => {
    clearMonsterCache();
    const first = buildMonster(generateGenome(new Rng(0), { depth: 20 }), { eager: true });
    const name = first.clipNames[0]!;
    const clip = first.clip(name);
    const made = monsterCache();
    expect([made.shapes, made.clips, made.baked]).toEqual([1, first.clipNames.length, 0]);
    const def = first.clipDef(name);
    expect(def).toEqual(first.clipDef(name));
    expect(compileClip(def!, first.rig, first.rest).tracks.map((x) => [x.name, [...x.values]])).toEqual(clip!.tracks.map((x) => [x.name, [...x.values]]));
    for (let i = 1; i < 90; i++) {
      buildMonster(generateGenome(new Rng(i), { depth: 20 }));
      if (i % 10 === 0) buildMonster(generateGenome(new Rng(0), { depth: 20 })); // (still in use)
    }
    expect(monsterCache().shapes).toBeLessThanOrEqual(48);
    expect(buildMonster(generateGenome(new Rng(0), { depth: 20 })).clip(name), 'what is in use stays').toBe(clip);
    clearMonsterCache();
  });
});

describe('runtime', () => {
  it('fires a hit event on the attack clip hit frame', () => {
    const m = buildMonster(generateGenome(new Rng(3), { plan: 'quadruped', archetype: 'skirmisher' }));
    const rt = new MonsterRuntime(m);
    rt.play('Bite', { fade: 0 });
    const events: string[] = [];
    let t = 0;
    while (t < 1) {
      for (const e of rt.update(1 / 60, { lookAt: new Vector3(0, 0, 3) })) events.push(`${e.type}@${t.toFixed(2)}`);
      t += 1 / 60;
    }
    const hit = events.find((e) => e.startsWith('hit'));
    expect(hit).toBeDefined();
    expect(Number(hit!.split('@')[1])).toBeCloseTo(m.clipInfo('Bite')!.hitTime!, 1);
    expect(events.some((e) => e.startsWith('end'))).toBe(true);
    rt.flinch(new Vector3(0, 0, 1));
    rt.locomote(2);
    expect(['Walk', 'Run']).toContain(rt.clip);
    rt.dispose();
  });

  it('plants feet on uneven ground (foot placement layer)', () => {
    const m = buildMonster(generateGenome(new Rng(8), { plan: 'quadruped', archetype: 'tank' }));
    const rt = new MonsterRuntime(m);
    const ground = (_x: number, z: number) => 0.08 * z; // a slope rising forwards
    rt.update(1 / 60, { ground });
    m.object.updateMatrixWorld(true);
    for (const leg of m.skeleton.legs) {
      const sole = m.object.getObjectByName(leg.foot)!.localToWorld(new Vector3(0, -leg.ankle, 0));
      expect(Math.abs(sole.y - ground(sole.x, sole.z)), leg.id).toBeLessThan(0.03);
    }
    rt.dispose();
  });

  it('builds telegraph decals that fill up to the hit', () => {
    for (const shape of ['circle', 'cone', 'line'] as const) {
      const t = createTelegraph({ shape, size: 3, width: 60, at: 'self' });
      expect(t.object.children.length).toBe(2);
      const fill = t.object.children[1]!;
      t.update(0.5);
      const half = fill.scale.clone();
      t.update(1);
      expect(fill.scale.lengthSq()).toBeGreaterThan(half.lengthSq());
      t.dispose();
    }
  });
});
