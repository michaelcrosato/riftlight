import { type Mesh, Vector3 } from 'three/webgpu';
import { createTelegraph, type Telegraph, wallCut } from '../../combat/telegraph';
import { flat, inc } from '../../core/mods';
import type { ActorLike } from '../../core/types';
import type { LightHandle } from '../../../engine/render/lights';
import { toonMaterial } from '../../../engine/render/toon';
import { glowMaterial, tint } from '../themes/props';
import { asMechanicLevel, box, heroScale, inBlast, mechanicDamage, monsterScaleDamage, perRoom, sameCount, slotOrFree } from './common';
import type { LevelMechanicDef } from './types';

/**
 * Level 10 — Bloodmoon. Under the red moon, monsters explode shortly after they die (a red
 * circle telegraphs it), hurting everything around that no wall hides, which can chain across a room. Blood
 * altars grant a pact: while it lasts, blasts spare the hero and heal it. Chains stack an
 * XP buff. Combined with Embers braziers in designed level 10.
 *
 * Listens to `kill` events: combat must emit `kill` for every monster death.
 */
const RADIUS = 2.8;
const FUSE = 0.55;
const PACT = 20;
/**
 * Blasts landing on the hero together hurt less each: the k-th within this many seconds
 * deals 1/k (a pack of ten dying at once is ~3 blasts' worth, not ten).
 */
const STACK_WINDOW = 0.5;

export const BLOODMOON: LevelMechanicDef = {
  id: 'bloodmoon',
  name: 'Bloodmoon',
  tags: ['blood', 'explosive', 'on-kill'],
  excludes: ['gloom'],
  color: 0xff4060,
  element: 'altar',
  description: 'Monsters explode on death, hurting everything nearby.',
  bypass: 'Fight carefully: step out of the red rings.',
  exploit: 'Chain explosions across a room; make a blood pact at an altar to be spared and healed.',
  place(ctx) {
    const W = ctx.layout.width;
    const rooms = ctx.rng.shuffle(ctx.rooms({ boss: false })).slice(0, ctx.rng.int(2, 3));
    perRoom(
      rooms,
      () => 1,
      (room) => {
        const c = slotOrFree(ctx, room, 2);
        return !!c && !!ctx.add({ kind: 'altar', x: c.x + 0.5, z: c.z + 0.5, cells: [c.z * W + c.x], block: 'solid' });
      },
    );
  },
  install(raw) {
    const level = asMechanicLevel(raw);
    const depth = level.depth;
    level.env.tint = 0xff3048;
    level.env.tintAmount = 0.35;
    level.env.ambient *= 0.85;
    const stone = toonMaterial(tint(level.theme.palette.wall, 0.15));
    const blood = glowMaterial(0xd02040);
    const altars: { at: Vector3; used: boolean; pool: Mesh; light: LightHandle | null }[] = [];
    for (const e of level.elementsOf('bloodmoon')) {
      const parts = [box(stone, e.x, 0.3, e.z, 1, 0.6, 0.7), box(stone, e.x, 0.7, e.z, 0.8, 0.2, 0.55)];
      const pool = box(blood, e.x, 0.82, e.z, 0.6, 0.04, 0.38);
      for (const p of [...parts, pool]) {
        p.name = 'bloodmoon:altar';
        level.root.add(p);
      }
      altars.push({ at: new Vector3(e.x, 0.8, e.z), used: false, pool, light: level.light({ position: [e.x, 1.2, e.z], color: 0xff3048, intensity: 3, radius: 5, flicker: 'pulse', name: 'altar' }) });
    }

    interface Blast {
      at: Vector3;
      due: number;
      sign: Telegraph;
      chain: number;
    }
    const blasts: Blast[] = [];
    const st = { lastBlast: { at: new Vector3(), time: -10, chain: 0 }, pactUntil: -1 };
    /** When blasts caught each hero of late (by actor id): the more of them at once, the less each hurts. */
    const caught = new Map<number, number[]>();
    /** The red circle that telegraphs a corpse's blast, as far as walls let it reach. */
    const makeSign = (at: Vector3) => {
      const middle = at.clone().setY(0);
      const sign = createTelegraph({ shape: 'circle', size: RADIUS }, 0xff3050, 1, { cut: wallCut(level.wall, middle, RADIUS) });
      sign.object.position.set(at.x, 0.03, at.z);
      sign.object.name = 'bloodmoon:sign';
      level.root.add(sign.object);
      return sign;
    };
    const off = level.events.on('kill', ({ target, rank }) => {
      if (target.faction !== 'monster' || rank === 'boss') return;
      const t = level.time();
      const last = st.lastBlast;
      const near = t - last.time < 0.35 && target.position.distanceTo(last.at) < RADIUS + 1.5;
      blasts.push({ at: target.position.clone(), due: t + FUSE, sign: makeSign(target.position), chain: near ? last.chain + 1 : 0 });
    });
    const explode = (b: Blast) => {
      b.sign.dispose();
      const t = level.time();
      st.lastBlast = { at: b.at, time: t, chain: b.chain };
      const pact = t < st.pactUntil;
      for (const a of level.actors()) {
        if (!a.alive || !inBlast(level, b.at, RADIUS, a)) continue;
        if (a.faction === 'hero') {
          if (pact) {
            heal(a, 0.04);
            continue;
          }
          const late = [...(caught.get(a.id) ?? []).filter((at) => t - at < STACK_WINDOW), t];
          caught.set(a.id, late);
          level.damage(a, { physical: mechanicDamage(depth, 16) / late.length }, 'bloodmoon', { knockback: 6, from: b.at });
        // `explosion.damage` (Bloodmoon Chalice, the Volatile prefix) feeds the chain
        } else level.damage(a, { physical: monsterScaleDamage(depth, 30) * (1 + 0.2 * b.chain) * heroScale(level.hero(), 'explosion.damage') }, 'bloodmoon', { knockback: 6, from: b.at, ailments: { bleed: 0.5 } });
      }
      level.burst('blood', [b.at.x, 0.6, b.at.z]);
      level.sound('blood-boom', { pitch: -b.chain });
      level.light({ position: [b.at.x, 1, b.at.z], color: 0xff3040, intensity: 12, radius: 7, lifetime: 0.35, fadeIn: 0.02, fadeOut: 0.25, priority: 2, name: 'bloodblast' });
      level.emit('bloodmoon', b.chain ? 'chain' : 'explode', b.at);
      const hero = level.hero();
      if (b.chain >= 1 && hero) level.buff(hero, 'mechanic:bloodmoon:chain', [inc('xp.gain', 0.15 * b.chain)], 10);
    };
    const heal = (a: ActorLike, frac: number) => {
      const max = a.stats.get('life');
      if (max > 0) a.life = Math.min(max, a.life + max * frac);
    };
    return {
      update() {
        const t = level.time();
        for (let i = blasts.length - 1; i >= 0; i--) {
          const b = blasts[i]!;
          b.sign.update(1 - (b.due - t) / FUSE);
          if (t >= b.due) {
            blasts.splice(i, 1);
            explode(b);
          }
        }
        for (const al of altars) {
          const hero = al.used ? undefined : level.heroes().find((h) => Math.hypot(h.position.x - al.at.x, h.position.z - al.at.z) <= 1.6);
          if (!hero) continue;
          al.used = true;
          al.pool.visible = false;
          al.light?.update({ intensity: 0.8 });
          st.pactUntil = t + PACT;
          level.buff(hero, 'mechanic:bloodmoon:pact', [inc('damage', 0.2), flat('life.onKill', Math.max(1, hero.stats.get('life') * 0.02))], PACT);
          level.burst('blood', al.at, { count: 16 });
          level.sound('shrine');
          level.emit('bloodmoon', 'pact', al.at);
        }
      },
      save() {
        const l = st.lastBlast;
        return {
          blasts: blasts.map((b) => ({ at: b.at.toArray(), due: b.due, chain: b.chain })),
          lastBlast: { at: l.at.toArray(), time: l.time, chain: l.chain },
          pactUntil: st.pactUntil,
          caught: [...caught].map(([id, times]) => [id, [...times]]),
          used: altars.map((a) => a.used),
        };
      },
      load(raw) {
        type V = [number, number, number];
        const s = raw as { blasts: { at: V; due: number; chain: number }[]; lastBlast: { at: V; time: number; chain: number }; pactUntil: number; caught?: [number, number[]][]; used: boolean[] };
        sameCount('bloodmoon: altars', s.used, altars);
        for (const b of blasts) b.sign.dispose();
        blasts.length = 0;
        for (const x of s.blasts) {
          const at = new Vector3().fromArray(x.at);
          const sign = makeSign(at);
          sign.update(1 - (x.due - level.time()) / FUSE);
          blasts.push({ at, due: x.due, sign, chain: x.chain });
        }
        st.lastBlast = { at: new Vector3().fromArray(s.lastBlast.at), time: s.lastBlast.time, chain: s.lastBlast.chain };
        st.pactUntil = s.pactUntil;
        caught.clear();
        for (const [id, times] of s.caught ?? []) caught.set(id, [...times]);
        altars.forEach((al, i) => {
          al.used = s.used[i]!;
          al.pool.visible = !al.used;
          al.light?.update({ intensity: al.used ? 0.8 : 3 });
        });
      },
      dispose() {
        off();
        for (const b of blasts) b.sign.dispose();
        for (const a of altars) a.light?.release();
      },
    };
  },
};
