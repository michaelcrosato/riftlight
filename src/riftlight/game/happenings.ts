import type { Camera, Vector3 } from 'three/webgpu';
import type { HudColor } from '../../engine';
import { t } from '../lang';
import { eventName } from '../lang/events';
import { EVENTS, type EventView } from '../levels/events';
import type { UiCanvas } from '../ui/kit';
import type { Box, HudLayout } from '../ui/layout';
import { beacon, bubble, offScreen, worldBox } from '../ui/world';
import type { LevelHandle } from './ports';

/**
 * What the shell shows of a level's events (levels/events/, docs/game/events.md): what their people
 * say, an arrow to one that runs off the screen, their marks on the maps, the ground to hold and for
 * how long, what the interact button does there, and a banner the first time a player meets each.
 */

const colorOf = (v: EventView): HudColor => EVENTS.get(v.id).mark;

const views = (level: LevelHandle | null): readonly EventView[] => level?.events?.() ?? [];

/** The marks of events on the maps: what a hero has seen, or what calls for one, until nothing more comes of it. */
export function eventMarks(level: LevelHandle | null): { x: number; z: number; color: HudColor; calls: boolean }[] {
  return views(level)
    .filter((v) => (v.seen || v.calls) && !v.over)
    .map((v) => ({ x: v.at.x, z: v.at.z, color: colorOf(v), calls: v.calls }));
}

/** What an event offers: for the prompt, the touch button and F (`near`: to a hero who stands by it), and for the mouse that points at it from afar. */
export function eventOffer(level: LevelHandle | null, near = true): { id: string; label: string; sub: string; verb: string; name: string; at: Vector3 } | null {
  const v = views(level).find((x) => x.seen && x.offer && (x.offer.near || !near));
  return v?.offer ? { id: v.id, label: t(v.offer.line), sub: t(v.offer.sub), verb: t(v.offer.verb), name: eventName(v.id), at: v.at } : null;
}

/** An event's thing on screen, for the mouse. */
export const eventBox = (at: Vector3, cam: Camera, ui: UiCanvas): Box | null => worldBox(at, 1.4, 1.6, cam, ui);

/** Seconds left of the ground a player is holding, as the HUD's clock says them; `urgent`: nobody stands on it, and it blinks to be seen over any floor. */
export function holdLeft(level: LevelHandle | null, time: number): { text: string; urgent: boolean; color?: HudColor } | null {
  const hold = views(level).find((x) => x.hold)?.hold;
  if (!hold) return null;
  const count = Math.ceil(hold.left);
  return hold.inside ? { text: t('event.hold.left', { count }), urgent: false } : { text: t('event.hold.back', { count: Math.max(0, Math.ceil(hold.grace)) }), urgent: true, color: time % 0.4 < 0.2 ? 'white' : 'orange' };
}

/** An event the player meets for the first time, ever: its name and what it is about, and `event:<id>` to keep. */
export function newlyMet(level: LevelHandle | null, taught: readonly string[]): { key: string; title: string; text: string } | null {
  const v = views(level).find((x) => x.seen && !x.over && !taught.includes(`event:${x.id}`));
  return v ? { key: `event:${v.id}`, title: eventName(v.id), text: t(`event.${v.id}.first`) } : null;
}

/** Where an event's people and things stand on screen: a banner and the labels keep off them, as off the heroes. */
export function eventBodies(ui: UiCanvas, cam: Camera, level: LevelHandle | null): Box[] {
  return views(level).flatMap((v) => {
    const b = v.seen && !v.over ? worldBox(v.at, 2, 1.2, cam, ui) : null;
    return b && b.x + b.w > 0 && b.x < ui.w && b.y + b.h > 0 && b.y < ui.h ? [b] : [];
  });
}

/** Over the world, under the labels: what an event's people say, how much is left of one that runs, and the way to it when it is out of the picture. */
export function drawEvents(ui: UiCanvas, cam: Camera, level: LevelHandle | null, layout: HudLayout, time: number): void {
  for (const v of views(level)) {
    if (v.calls && !v.over && offScreen(v.at, cam, ui)) {
      beacon(ui, cam, v.at, 1, colorOf(v), time, layout, 2);
      continue;
    }
    const body = v.life === undefined || v.over ? null : worldBox(v.at, 2.15, 1.5, cam, ui);
    if (body) {
      const bar = { x: Math.round(body.x + body.w / 2 - 14), y: body.y - 5, w: 28, h: 5 };
      if (layout.free(bar)) {
        layout.reserve(bar);
        ui.rect(bar.x, bar.y, bar.w, bar.h, 'ink');
        ui.bar(bar.x + 1, bar.y + 1, bar.w - 2, 3, Math.max(0, Math.min(1, v.life!)), colorOf(v), 'plum');
      }
    }
    if (!v.says) continue;
    const { at, height, age } = v.says;
    const words = t(v.says.line);
    // over their head; with something of the HUD's there, in front of them: a shriek nobody reads is none
    if (!bubble(ui, cam, at.clone().setY(at.y + height), words, age, layout)) bubble(ui, cam, at.clone().setY(at.y + height * 0.4), words, age, layout);
  }
}
