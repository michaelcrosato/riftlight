import { afterEach, describe, expect, it, vi } from 'vitest';
import { PLAY_EVENT, playBegan } from './play';

afterEach(() => vi.unstubAllGlobals());

describe('playBegan', () => {
  it('tells the page once, with nothing in it; a replay and a page of no browser tell nobody', () => {
    const live = { input: { playing: false } };
    playBegan({ input: { playing: false } }); // Node: no page
    const page = new EventTarget();
    const heard: Event[] = [];
    page.addEventListener(PLAY_EVENT, (e) => heard.push(e));
    vi.stubGlobal('window', page);
    playBegan({ input: { playing: true } });
    expect(heard).toHaveLength(0);
    playBegan(live);
    playBegan(live);
    expect(heard.map((e) => e.type)).toEqual(['52in1:playing']);
    expect('detail' in heard[0]!).toBe(false);
  });
});
