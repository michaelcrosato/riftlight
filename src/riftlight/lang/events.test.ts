// The words of events: every line an event may pick is there, every one of them with a note for the
// translator, and nobody has lines no event knows of.
import { describe, expect, it } from 'vitest';
import { CAPTIVE_SAYS } from '../levels/events/captive';
import { CURSED_SAYS } from '../levels/events/cursed';
import { HOARDER_SAYS } from '../levels/events/hoarder';
import { EVENTS } from '../levels/events';
import { FAVOURS } from '../town/favours';
import { riftlightLines } from './index';

describe('the lines of events', () => {
  const { lines, notes } = riftlightLines();
  const ids = Object.keys(lines).filter((id) => id.startsWith('event.'));
  const numbered = (prefix: string) => ids.filter((id) => new RegExp(`^${prefix.replace(/\./g, '\\.')}\\.\\d+$`).test(id)).length;

  it('as many of each as the events pick from', () => {
    for (const [who, says] of Object.entries({ hoarder: HOARDER_SAYS, cursed: CURSED_SAYS, captive: CAPTIVE_SAYS }))
      for (const [what, n] of Object.entries(says)) expect(numbered(`event.${who}.${what}`), `${who}: ${what}`).toBe(n);
  });

  it('a name and a first word for every event, thanks and a favour from everybody who may be caged', () => {
    for (const { id } of EVENTS.all()) for (const part of ['name', 'first']) expect(lines[`event.${id}.${part}`], `${id}.${part}`).toBeDefined();
    for (const { id } of FAVOURS.all()) for (const part of ['thanks', 'home']) expect(lines[`event.captive.${part}.${id}`], `${part} of ${id}`).toBeDefined();
  });

  it('each tells the translator who says it and when', () => {
    expect(ids.filter((id) => !notes?.[id])).toEqual([]);
  });

  it('what is said in a bubble is read at a glance', () => {
    for (const id of ids) if (/\.\d+$/.test(id)) expect(String(lines[id]).length, id).toBeLessThanOrEqual(26);
  });
});
