/**
 * Ghost mode (docs/game/session.md): every player clears their own copy of the round, and each
 * copy shows the other players' heroes where they are, see-through and ringed in their colour,
 * touching nothing (`RemoteHero`: a phantom hero in a combat world of its own).
 */
import type { HubPlayer, HubSession } from '../../engine';
import { type HeroShell, OtherHeroes } from './remote';

export class GhostMode extends OtherHeroes {
  constructor(session: HubSession, shell: HeroShell, players: readonly HubPlayer[]) {
    super(session, shell, players, { see: true });
  }

  /** The race's standings are the hub's board: no strips. */
  override strips(): [] {
    return [];
  }
}
