import type { Actor } from '../actors/Actor';

/**
 * Pay a skill cost, honouring the keystones (KEYSTONE_FLAGS): `skills.costLife` pays from life
 * (never the last point), `es.protectsMana` takes it from energy shield first. False when the
 * actor can't afford it (nothing is paid).
 */
export function payCost(a: Actor, cost: number): boolean {
  if (cost <= 0) return true;
  if (a.stats.has('skills.costLife')) {
    if (a.life - cost < 1) return false;
    a.life -= cost;
    return true;
  }
  const fromEs = a.stats.has('es.protectsMana') ? Math.min(a.es, cost) : 0;
  if (a.mana + fromEs < cost) return false;
  a.es -= fromEs;
  a.mana -= cost - fromEs;
  return true;
}
