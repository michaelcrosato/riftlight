import { describe, expect, it } from 'vitest';
import { PLAY_EVENT, playBegan, playHasBegun } from './play';

describe('playBegan', () => {
  it('tells the page once, with nothing in it; a replay tells nobody', () => {
    const page = new EventTarget();
    const heard: Event[] = [];
    page.addEventListener(PLAY_EVENT, (e) => heard.push(e));
    const replay = { input: { playing: true } };
    playBegan(replay, page);
    expect(playHasBegun(replay)).toBe(false);
    expect(heard).toHaveLength(0);
    const live = { input: { playing: false } };
    playBegan(live, page);
    playBegan(live, page);
    expect(playHasBegun(live)).toBe(true);
    expect(heard.map((e) => e.type)).toEqual(['52in1:playing']);
    expect('detail' in heard[0]!).toBe(false);
  });
});
