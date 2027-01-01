/** The tale told as the hero comes home from the twelfth rift (game/ending.ts): the run in a few numbers, and that the rifts go on. */
import type { SaveData } from '../core/types';
import { DESIGNED_LEVELS, formatTime } from '../game/progress';
import { lang, t } from '../lang';
import { Menu, type Widget } from './menu';
import type { MenuHost } from './menus';

/** Hours and minutes as the language writes them ("4h 12m"). */
function played(seconds: number): string {
  const unit = (n: number, u: 'hour' | 'minute') => lang().formatNumber(Math.floor(n), { style: 'unit', unit: u, unitDisplay: 'narrow' });
  return [...(seconds >= 3600 ? [unit(seconds / 3600, 'hour')] : []), unit((seconds % 3600) / 60, 'minute')].join(' ');
}

export function endingMenu(h: Pick<MenuHost, 'closeMenu' | 'sound'> & { readonly save: SaveData }, playtime: number): Menu {
  const { deaths, kills, best } = h.save.stats!;
  const quickest = Array.from({ length: DESIGNED_LEVELS }, (_, i) => best[String(i + 1)] ?? 0).reduce((n, s) => n + s, 0);
  const line = (id: string, label: string, color: 'white' | 'sand' | 'mist'): Widget => ({ kind: 'label', id, label, color });
  return new Menu(
    [
      line('done', t('ending.done'), 'white'),
      { kind: 'gap', id: 'g1' },
      line('played', t('ending.played', { time: played(playtime) }), 'sand'),
      line('slain', t('ending.slain', { count: kills }), 'sand'),
      line('deaths', deaths ? t('ending.deaths', { count: deaths }) : t('ending.deathless'), 'sand'),
      line('best', t('ending.best', { time: formatTime(quickest) }), 'sand'),
      { kind: 'gap', id: 'g2' },
      line('rifts', t('ending.rifts'), 'mist'),
      { kind: 'button', id: 'on', label: t('ending.on'), onClick: () => h.closeMenu(), accent: 'teal' },
    ],
    { id: 'ending', title: t('ending.title'), width: 246, onSound: (s) => h.sound(s) },
  );
}
