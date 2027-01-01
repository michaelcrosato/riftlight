import { type Mesh, Vector3 } from 'three/webgpu';
import { createTelegraph, type Telegraph, wallCut } from '../../combat/telegraph';
import { inc } from '../../core/mods';
import type { ActorLike } from '../../core/types';
import { buildProp, fireMeshes } from '../themes/props';
import { asMechanicLevel, heroHas, heroScale, inBlast, mechanicDamage, monsterScaleDamage, perRoom, PropTarget, sameCount, slotOrFree } from './common';
import type { LevelMechanicDef } from './types';
import type { LightHandle } from '../../../engine/render/lights';

/**
 * Level 1 — Embers. Explosive braziers: hit one and, half a second after a circle on the floor shows
 * how far, it blasts everything near it that no wall hides, lighting any brazier in reach. Casuals fight normally; speedrunners pull packs onto
 * braziers and chain the blasts (each link hits harder and stacks an XP/fire buff).
 */
const BLAST_RADIUS = 3.2;
const CHAIN_RADIUS = 4.6;
const RELIGHT = 18;
/** Seconds between a brazier catching and its blast, shown on the floor. */
const FUSE = 0.55;
/** Seconds a hero burns harmlessly after a blast with `brazier.selfIgnite` (the `ignited` condition). */
const SELF_IGNITE = 6;

/**
 * Loot that bends Embers (read off the hero when a brazier blows):
 *   brazier.area       inc: blast and chain radius (× √)
 *   brazier.damage     inc: blast damage to monsters
 *   explosion.damage   inc: every explosion, braziers included
 *   brazier.selfIgnite flag: blasts don't hurt you; they set you alight (`ignited` for 6 s:
 *                      Emberheart's 10% more damage while ignited)
 */

export const EMBERS: LevelMechanicDef = {
  id: 'embers',
  name: 'Embers',
  tags: ['fire', 'explosive', 'destructible'],
  color: 0xef7d57,
  element: 'brazier',
  description: 'Explosive braziers: hit one to blast everything near it; blasts ignite nearby braziers.',
  bypass: 'Fight normally; braziers only explode when hit.',
  exploit: 'Pull packs onto braziers and chain the blasts: each link hits harder and stacks an XP and fire-damage buff.',
  place(ctx) {
    const per = ctx.depth > 6 ? 3 : 2;
    perRoom(
      ctx.rooms({ boss: true }),
      (r) => (ctx.layout.room(r.id).tags.includes('boss') ? 4 : per),
      (room) => {
        const c = slotOrFree(ctx, room, 2);
        if (!c) return false;
        return !!ctx.add({ kind: 'brazier', x: c.x + 0.5, z: c.z + 0.5, cells: [c.z * ctx.layout.width + c.x], block: 'solid' });
      },
    );
  },
  install(raw) {
    const level = asMechanicLevel(raw);
    const depth = level.depth;
    interface Brazier {
      at: Vector3;
      target: PropTarget;
      flames: Mesh[];
      light: LightHandle | null;
      /** The light's intensity while it burns. */
      intensity: number;
      lit: boolean;
      /** Seconds until it blows (-1: nothing set it off), how far, and the circle that says so. */
      fuse: number;
      reach: number;
      sign: Telegraph | null;
      chain: number;
      relight: number;
      puff: number;
    }
    const braziers: Brazier[] = [];
    /** The circle a brazier's blast will cover, filling as its fuse burns. */
    const show = (b: Brazier) => {
      b.sign?.dispose();
      b.sign = null;
      if (b.fuse < 0) return;
      const at = new Vector3(b.at.x, 0, b.at.z);
      b.sign = createTelegraph({ shape: 'circle', size: b.reach }, 'fire', 1, { cut: wallCut(level.wall, at, b.reach) });
      b.sign.object.position.set(at.x, 0.03, at.z);
      b.sign.object.name = 'embers:sign';
      b.sign.update(1 - b.fuse / FUSE);
      level.root.add(b.sign.object);
    };
    /** Something sets a brazier off, the `chain`th in a row. */
    const ignite = (b: Brazier, chain: number) => {
      b.fuse = FUSE;
      b.reach = BLAST_RADIUS * Math.sqrt(heroScale(level.hero(), 'brazier.area'));
      b.chain = chain;
      level.burst('ember', [b.at.x, 1.35, b.at.z], { count: 6 });
      show(b);
    };
    for (const e of level.elementsOf('embers')) {
      const p = buildProp('brazier', { theme: level.theme, rng: level.rng.fork(`brazier:${e.id}`) }, e.x, e.z);
      p.root.name = 'embers:brazier';
      level.root.add(p.root);
      const at = new Vector3(e.x, 1.2, e.z);
      const flames = fireMeshes(p.root);
      const g = p.glow!;
      const light = level.light({ position: [e.x + g.offset[0], g.offset[1], e.z + g.offset[2]], color: g.color, intensity: g.intensity, radius: g.radius, flicker: 'brazier', name: 'brazier' });
      const b: Brazier = { at, target: null!, flames, light, intensity: g.intensity, lit: true, fuse: -1, reach: 0, sign: null, chain: 0, relight: 0, puff: level.rng.range(0, 1) };
      b.target = new PropTarget('brazier', new Vector3(e.x, 0, e.z), 0.45, () => {
        if (!b.lit || b.fuse >= 0) return false;
        ignite(b, 0);
        return true;
      });
      level.addTarget(b.target);
      braziers.push(b);
    }

    /** Who burns harmlessly (`brazier.selfIgnite`), and the seconds they still do. */
    const burning = new Map<ActorLike, number>();
    const explode = (b: Brazier) => {
      b.lit = false;
      b.relight = RELIGHT;
      for (const f of b.flames) f.visible = false;
      b.light?.update({ intensity: 0 });
      b.sign?.dispose();
      b.sign = null;
      const hero = level.hero();
      const area = Math.sqrt(heroScale(hero, 'brazier.area'));
      const mult = (1 + 0.25 * b.chain) * heroScale(hero, 'brazier.damage') * heroScale(hero, 'explosion.damage');
      const party = level.heroes();
      for (const a of level.actors()) {
        if (!a.alive || !inBlast(level, b.at, b.reach, a)) continue;
        if (party.includes(a) && heroHas(a, 'brazier.selfIgnite')) {
          burning.set(a, SELF_IGNITE);
          level.condition(a, 'ignited', true, SELF_IGNITE);
          level.burst('ember-blast', [a.position.x, 1, a.position.z], { count: 8 });
          level.emit('embers', 'selfIgnite', a.position);
          continue;
        }
        const amount = a.faction === 'hero' ? mechanicDamage(depth, 18) : monsterScaleDamage(depth, 34) * mult;
        level.damage(a, { fire: amount }, 'embers', { knockback: 9, from: b.at, ailments: { ignite: 0.5 } });
      }
      level.light({ position: b.at, color: 0xffb060, intensity: 16, radius: 9 * area, lifetime: 0.45, fadeIn: 0.02, fadeOut: 0.3, priority: 3, name: 'blast' });
      level.burst('ember-blast', b.at, { scale: area });
      level.sound('ember-boom', { pitch: -b.chain });
      level.emit('embers', b.chain ? 'chain' : 'explode', b.at);
      if (b.chain > 0 && hero) level.buff(hero, 'mechanic:embers:chain', [inc('xp.gain', 0.1 * b.chain), inc('damage', 0.05 * b.chain, ['fire'])], 8);
      // Light the fuse of every brazier in reach.
      for (const o of braziers) {
        if (o === b || !o.lit || o.fuse >= 0) continue;
        if (o.at.distanceTo(b.at) <= CHAIN_RADIUS * area) ignite(o, b.chain + 1);
      }
    };

    return {
      update(dt) {
        const hero = level.hero();
        for (const [a, was] of burning) {
          const left = was - dt;
          if (left <= 0 || !a.alive) burning.delete(a);
          else burning.set(a, left);
          if (left > 0 && a.alive && Math.floor(was * 6) !== Math.floor(left * 6)) level.burst('ember', [a.position.x, 1.2, a.position.z]);
        }
        for (const b of braziers) {
          if (b.fuse >= 0) {
            b.fuse -= dt;
            b.sign?.update(1 - b.fuse / FUSE);
            if (b.fuse < 0) explode(b);
          } else if (!b.lit) {
            b.relight -= dt;
            if (b.relight <= 0) {
              b.lit = true;
              for (const f of b.flames) f.visible = true;
              b.light?.update({ intensity: b.intensity });
              level.emit('embers', 'relight', b.at);
            }
          } else if (hero && hero.position.distanceToSquared(b.at) < 196) {
            b.puff -= dt;
            if (b.puff <= 0) {
              b.puff = 0.5 + level.rng.next() * 0.6;
              level.burst('ember', [b.at.x, 1.35, b.at.z]);
            }
          }
        }
      },
      save() {
        return { burning: [...burning].map(([a, left]) => [a.id, left]), braziers: braziers.map((b) => ({ lit: b.lit, fuse: b.fuse, reach: b.reach, chain: b.chain, relight: b.relight, puff: b.puff })) };
      },
      load(raw, actors) {
        const s = raw as { burning: [number, number][]; braziers: Pick<Brazier, 'lit' | 'fuse' | 'reach' | 'chain' | 'relight' | 'puff'>[] };
        sameCount('embers: braziers', s.braziers, braziers);
        burning.clear();
        for (const [id, left] of s.burning) {
          const a = actors(id);
          if (a) burning.set(a, left);
        }
        s.braziers.forEach((x, i) => {
          const b = braziers[i]!;
          Object.assign(b, x);
          for (const f of b.flames) f.visible = b.lit;
          b.light?.update({ intensity: b.lit ? b.intensity : 0 });
          show(b);
        });
      },
      dispose() {
        for (const b of braziers) {
          level.removeTarget(b.target);
          b.light?.release();
          b.sign?.dispose();
        }
      },
    };
  },
};
