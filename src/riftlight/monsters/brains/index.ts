import { ARCHETYPES } from './archetypes';
import { type BrainOptions, MonsterBrain } from './brain';
import { HoarderBrain } from './hoarder';

/** The brain of a monster of `o.archetype`: its own kind's mind (`MonsterArchetypeDef.mind`), or the utility brain. */
export function mindOf(o: BrainOptions): MonsterBrain {
  return ARCHETYPES.has(o.archetype) && ARCHETYPES.get(o.archetype).mind === 'hoarder' ? new HoarderBrain(o) : new MonsterBrain(o);
}
