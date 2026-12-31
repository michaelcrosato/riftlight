/**
 * 52in1's signal that play began (AI Hub Catalogue v1, *Reporting the start of play*): a page whose
 * head has `<meta name="hub:play-start" content="1">` sends it when the player first has control of
 * the action, and 52in1 times how long its games take to start. Nobody else listens.
 *
 *   playBegan(ctx.engine);   // each frame the player can move will do: it is sent once
 *
 * Not from a menu, a demo or a loading screen, nor in a session's round (its `ready()` says that).
 */
export const PLAY_EVENT = '52in1:playing';

/** The engines whose play began: the hub takes the first signal alone. */
const began = new WeakSet<object>();

/** The player has control now. Sent once for an engine, and never in a replay (nobody plays it). `page` hears it: the window, in a browser. */
export function playBegan(engine: { readonly input: { readonly playing: boolean } }, page: EventTarget | null = typeof window === 'undefined' ? null : window): void {
  if (began.has(engine) || engine.input.playing) return;
  began.add(engine);
  page?.dispatchEvent(new Event(PLAY_EVENT));
}

/** Whether `engine`'s play has begun. */
export const playHasBegun = (engine: object): boolean => began.has(engine);
