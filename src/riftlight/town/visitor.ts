import type { Object3D } from 'three/webgpu';
import { restPoseOf } from '../../engine/animation';
import { compileClip } from '../../engine/animation/compile';
import { setLookLayer } from '../../engine/render/lookLayer';
import { PushIdle } from '../../game/hero/clips/block';
import { Victory, Wave } from '../../game/hero/clips/emotes';
import { Walk } from '../../game/hero/clips/locomotion';
import { Idle } from '../../game/hero/clips/standing';
import { HERO_RIG } from '../../game/hero/rig';
import { ClipPlayer } from '../game/clipPlayer';
import type { EventPerson } from '../levels/events/types';
import { TOWNSFOLK } from './npcModel';
import { NPCS } from './npcs';

/** What one of Emberfall's people does away from home: they wear the hero's rig, so the hero's clips fit them. */
const CLIPS = [Idle, Walk, Wave, Victory, PushIdle] as const;

/** One of Emberfall's people out in a level (levels/events/captive.ts): their body and how it moves; where they go and what they say is the event's. */
export class Visitor implements EventPerson {
  readonly object: Object3D;
  readonly head: number;
  private readonly player: ClipPlayer;

  constructor(id: string) {
    const def = NPCS[id];
    const build = TOWNSFOLK[id];
    if (!def || !build) throw new Error(`Visitor: nobody called "${id}" in Emberfall`);
    this.object = build();
    this.object.scale.setScalar(def.scale);
    this.head = def.head * def.scale;
    setLookLayer(this.object, 'actors');
    const rest = restPoseOf(this.object, HERO_RIG);
    this.player = new ClipPlayer(this.object, CLIPS.map((c) => compileClip(c, HERO_RIG, rest)));
    this.player.play('Idle', { fade: 0 });
    this.player.update(0);
  }

  play(clip: Parameters<EventPerson['play']>[0], o?: Parameters<EventPerson['play']>[1]): void {
    this.player.play(clip, o);
  }

  get finished(): boolean {
    return this.player.finished;
  }

  update(dt: number): void {
    this.player.update(dt);
  }

  save() {
    return this.player.save();
  }

  load(s: ReturnType<Visitor['save']>): void {
    this.player.load(s);
  }

  dispose(): void {
    this.player.dispose();
  }
}
