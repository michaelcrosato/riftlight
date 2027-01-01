/**
 * Pixel art of everything worn: a shape a line of items (`itemTier`), a plain one for its first tiers and an
 * ornate one from the middle on, in the material of the tier. To draw one, look at all of them at once:
 * `npm run loot -- icons` writes the sheet.
 *
 * A shape is rows of letters as wide as the item's box in the bag (cells × 10 − 3: 7, 17, 27, 37); a row half as
 * wide (its middle column last) is mirrored. Letters: `m` the material, `t` its trim, `b` wood or leather, `c` the
 * rarity's colour, `s` the stone (a ring's, an amulet's), `g` a glint, `o` a dark line, `w` a bow's string, `.` nothing. Light falls from the top
 * left: edges of `m`, `t` and `b` are lit and shaded, and the whole is outlined, by `shade`.
 */
import { PALETTE, type PaletteColor } from '../../../engine/palette';
import type { ItemBase } from '../../core/types';
import { itemTier } from '../../loot/generate';

type Ramp = readonly [light: PaletteColor, main: PaletteColor, dark: PaletteColor];
interface Finish {
  readonly m: Ramp;
  readonly t: Ramp;
}

/** What each tier is made of, first to last. */
const METAL: readonly Finish[] = [
  { m: ['mist', 'slate', 'night'], t: ['orange', 'red', 'plum'] },
  { m: ['white', 'mist', 'slate'], t: ['mist', 'slate', 'night'] },
  { m: ['white', 'mist', 'slate'], t: ['sand', 'orange', 'red'] },
  { m: ['mist', 'slate', 'night'], t: ['white', 'sand', 'orange'] },
  { m: ['orange', 'red', 'plum'], t: ['white', 'sand', 'orange'] },
  { m: ['white', 'cyan', 'sky'], t: ['white', 'sand', 'orange'] },
];
const LEATHER: readonly Finish[] = [
  { m: ['sand', 'orange', 'red'], t: ['orange', 'red', 'plum'] },
  { m: ['orange', 'red', 'plum'], t: ['white', 'sand', 'orange'] },
  { m: ['mist', 'slate', 'night'], t: ['white', 'mist', 'slate'] },
  { m: ['lime', 'green', 'teal'], t: ['sand', 'orange', 'red'] },
  { m: ['blue', 'navy', 'night'], t: ['cyan', 'sky', 'blue'] },
  { m: ['cyan', 'sky', 'blue'], t: ['white', 'white', 'mist'] },
];
const CLOTH: readonly Finish[] = [
  { m: ['white', 'mist', 'slate'], t: ['slate', 'night', 'night'] },
  { m: ['sky', 'blue', 'navy'], t: ['white', 'mist', 'slate'] },
  { m: ['red', 'plum', 'night'], t: ['white', 'sand', 'orange'] },
  { m: ['green', 'teal', 'navy'], t: ['white', 'cyan', 'sky'] },
  { m: ['white', 'lime', 'green'], t: ['white', 'cyan', 'sky'] },
  { m: ['blue', 'navy', 'night'], t: ['white', 'sand', 'orange'] },
];
/** Wood and its like, for bows, staves and wands. */
const WOOD: readonly Finish[] = [
  { m: ['sand', 'orange', 'red'], t: ['orange', 'red', 'plum'] },
  { m: ['orange', 'red', 'plum'], t: ['white', 'mist', 'slate'] },
  { m: ['orange', 'red', 'plum'], t: ['white', 'sand', 'orange'] },
  { m: ['green', 'teal', 'navy'], t: ['lime', 'green', 'teal'] },
  { m: ['mist', 'slate', 'night'], t: ['white', 'cyan', 'sky'] },
  { m: ['white', 'mist', 'slate'], t: ['white', 'sand', 'orange'] },
];

/** Bases drawn as another tier than their own: they are named after its material. */
const AS_TIER: Readonly<Record<string, number>> = { 'ember-sabre': 4, 'ember-gauntlets': 4, 'pylon-grips': 3, 'cinder-cleaver': 4 };

/** The stones of rings and amulets (any other: the rarity's colour), and the bands that aren't steel. */
const STONES: Readonly<Record<string, PaletteColor>> = {
  'iron-ring': 'slate', 'ruby-ring': 'red', 'sapphire-ring': 'sky', 'topaz-ring': 'sand', 'moonstone-ring': 'white', 'gold-ring': 'sand', 'prism-ring': 'cyan', 'amethyst-ring': 'plum', 'twin-sun-band': 'orange',
  'coral-amulet': 'orange', 'amber-amulet': 'sand', 'lapis-amulet': 'blue', 'lantern-amulet': 'lime', 'onyx-amulet': 'night', 'riftglass-amulet': 'cyan',
};
const BANDS: readonly Finish[] = [{ m: ['white', 'sand', 'orange'], t: METAL[1]!.t }, METAL[1]!];
const GOLDEN = new Set(['gold-ring', 'twin-sun-band', 'amber-amulet', 'lantern-amulet', 'riftglass-amulet', 'prism-ring']);

interface Shape {
  readonly of: readonly Finish[];
  readonly w: number;
  /** The plain one, and the ornate one (left out: the plain one throughout). */
  readonly rows: readonly string[];
  readonly ornate?: readonly string[];
}

const art = (s: string): string[] => s.trim().split(/\s+/);

/** By `look`, and what it protects by (`helm:ev`) or its hands (`sword:2`) where those are drawn apart; or one base alone, by its id. */
export const ITEM_SHAPES: Readonly<Record<string, Shape>> = {
  'helm:ar': {
    of: METAL,
    w: 17,
    rows: art(`
      ......... .....mmmc ...mmmmmc ..mmmmmmc ..mmmmmmc .mmmmmmmc .mmmmmmmc .tttttttt .moooooot
      .mmmmmmmt .mmmmmmmt .mmmmomom .mmmmomom ..mmmmmmm ...mmmmmm .....mmmm .........`),
    ornate: art(`
      ......... .t.....cc .tt..mmcc .tttmmmmc ..ttmmmmc ...mmmmmc ..mmmmmmt ..ttttttt ..mooooot
      ..mmooomt ..mmmmmmt ..mmmomom ..mmmomom ...mmomom ...mmmmmm .....mmmm .........`),
  },
  'helm:ev': {
    of: LEATHER,
    w: 17,
    rows: art(`
      ........m .......mm ......mmm .....mmmm ....mmmmm ...mmmmmm ..mmmmmtt ..mmmmtoo ..mmmttoo
      .mmmmtooo .mmmmtooo .mmmmttoo .mmmmmtoo ..mmmmmtt .mmmmmmtc mmmmmmmtc mmmmmmmmm`),
    ornate: art(`
      .t......m .tt....mm .ttt..mmm ..ttmmmmm ...tmmmmm ..tmmmmmm ..mmmmmtt ..mmmmtoo ..mmmttoo
      .mmmmtooo .mmmmtcoo .mmmmttoo .tmmmmtoo ..tmmmmtt .ttmmmmtc ttmmmmmtc tmmmttmmm`),
  },
  'helm:es': {
    of: CLOTH,
    w: 17,
    rows: art(`
      ......... ......... ......... ........c .......cc .t.....cc .m...t..c .mm..m..t .mm..m.mm
      .mmm.mmmm .mmmmmmmm .mmmmmmmm .tttttttt ..mmmmmmm ......... ......... .........`),
    ornate: art(`
      .....cccc ...cc.... ...c....c ....cc.cc .....cccc .t....ccc .t...t..c .mt..m..t .mm..m.mm
      .mmmmmmmm .mmmmmcmm .mmmmcccm .tttttttt .mmmmmmmm ..mm...mm ..m.....m .........`),
  },
  'body:ar': {
    of: METAL,
    w: 17,
    rows: art(`
      ......... ...ttt... .mmmmtt.. mmmmmmttt mmmmmmmmt mmmommmmm mmmommmmc mmmommmmc .mmommmmc
      ...mmmmmc ...mmmmmc ...mmmmmm ...mmmmmm ...ommmmm ...mooomm ...mmmooo ....mmmmm ....bbbbb
      ....bbbbt ...mmmmmm ...mmmomm ..mmmmomm ..mmmmomm ..mmmmomm ..mmmm..m ...mm.... .........`),
    ornate: art(`
      .t....... .tt.ttt.. .mmmmttt. mmmmmmttt mmmmmmmtt tttmommmm mmmmommcc mmmmommcc tttmommcc
      mmm.mmmcc .m..mmmmc ...tmmmmc ...ttmmmm ...mtttmm ...mmmttt ....mmmmt ....mmmmm ....bbbcc
      ....bbbcc ...tttttt ...mmmomm ..mmmmomm ..ttttott ..mmmmomm .mmmmm..m .mmm..... .........`),
  },
  'body:ev': {
    of: LEATHER,
    w: 17,
    rows: art(`
      ......... ....tt... ..mmttt.. .mmmmttt. mmmmmmttt mmmmmmmto mmmommmto mmmommmmo mmmommmmc
      mmm.mmmmo mmm.mmmmc mm..mmmmo ....mmmmc ....mmmmo ....mmmmo ....bbbbb ....bbbbt ...mmmmmo
      ...mmmmmo ...mmmmmo ..mmmmmmo ..mmmmmmo ..mmmmmm. ..mmmmm.. ..tttt... ......... .........`),
    ornate: art(`
      ..tt..... ..ttt.t.. .tmmttt.. tmmmmttt. tmmmmmttt mmmmmmmtc mmmommmtc tttommmmo mmmommmmc
      mmm.mmtto mmm.mmmmc mmm.mttto ttt.mmmmc ....mttto ....mmmmo ....bbbbc ....bbbbc ...mmmmmo
      ...mmmmmo ..tmmmmmo ..mmmmmmo ..tmmmmm. .tmmmmm.. .mmmmm... .tmmm.... .ttt..... .t.......`),
  },
  'body:es': {
    of: CLOTH,
    w: 17,
    rows: art(`
      ......... .....tt.. ...mmttt. ..mmmmttt .mmmmmmtt mmmmmmmmt mmmmmmmmt mmmmmmmmt mmm.mmmmt
      mmm.mmmmt mmm.mmmmt ttt.mmmmt ....mmmmt ....ccccc ....ccccc ....mmmmt ...mmmmmt ...mmommt
      ...mmommt ..mmmommt ..mmmommt ..mmmommt .mmmmommt .mmmmommt .tttttttt ......... .........`),
    ornate: art(`
      ...t..... ...tt.... .tmmtt... tmmmmttt. tmmmmmttt mmmmmmmmc mmmmmmmcc mmmmmmccc mmm.mmmcc
      mmm.mmmmc mmmtmmmmt mmmtmmmmt ttt.ccccc ....ccccc ....mmmmt ...mmommt ...mmommt ...mtommt
      ..mmmommt ..mtmommt ..mmmommt .mmtmommt .mmmmommt .mmmtommt mmmmmommt ttttttttt .........`),
  },
  'gloves:ar': {
    of: METAL,
    w: 17,
    rows: art(`
      ......... .tttttt.. .mmmmmm.. .mmmmmm.. ..mmmm... ..mmmm... ..cccc... .mmmmmm.. .mmmmmm..
      .mmmmmmm. .mmmmmmm. .momommm. .momomm.. .momom... .mmmmm... ......... .........`),
    ornate: art(`
      .t....... .tt.ttt.. .ttttttt. .mmmmmm.. .mmmmmm.. ..tttt... ..cccc... .tttttt.. .mtmtmm..
      .mmmmmmm. .tttttmm. .momommm. .momomm.. .momom... .tmtmt... ......... .........`),
  },
  'gloves:ev': {
    of: LEATHER,
    w: 17,
    rows: art(`
      ......... ..tttt... .mmmmm... ..mmmm... ..mmmm... ..cccc... ..mmmm... .mmmmmm.. .mmmmmm..
      .mmmmmmm. .mmmmmmm. .momommm. .tomomm.. .tttom... ..ttt.... ......... .........`),
    ornate: art(`
      .tt...... .ttttt... .tmmmtt.. ..mmmt... ..tttt... ..mmmm... ..cccc... .mmmmmm.. .mtttmm..
      .mmmmmmm. .mtttmmm. .momommm. .momomm.. .tomom... .t.t.t... ......... .........`),
  },
  'gloves:es': {
    of: CLOTH,
    w: 17,
    rows: art(`
      ......... .ttttttt. .mmmmmmm. ..mmmmm.. ..mmmm... ...mmm... ..cccc... ..mmmm... .mmmmmm..
      .mmmmmm.. .mmmmmmm. .mmmmmmm. .momomm.. .momom... ..mm..... ......... .........`),
    ornate: art(`
      ......... ttttttttt tmmmmmmmt .mmmmmmm. ..mmmmm.. ...ttt... ..cccc... ..mmmm... .mmccmm..
      .mccccm.. .mmccmmm. .mmmmmmm. .momomm.. .momom... .tmtm.... ......... .........`),
  },
  'boots:ar': {
    of: METAL,
    w: 17,
    rows: art(`
      ......... ..ttttt.. ..mmmmm.. ..mmmmm.. ..mmmmm.. ..mmmmm.. ..ccccc.. ..mmmmm.. ..mmmmm..
      ..mmmmm.. .mmmmmm.. mmmommm.. mmommmm.. mmmmmmm.. bbbbbbb.. ......... .........`),
    ornate: art(`
      ..t...t.. ..ttttt.. ..mmmmm.. ..mtttm.. ..mmtmm.. ..tttttt. ..cccct.. ..mmmmm.. ..mmmmm..
      .ttttmm.. .mmmmmm.. tttommm.. mmommmm.. ttmmmmm.. bbbbbbb.. ......... .........`),
  },
  'boots:ev': {
    of: LEATHER,
    w: 17,
    rows: art(`
      ......... ..ttttt.. ..ttttt.. ..mmmmm.. ..mmmmm.. ..mmmmm.. ..mmmmm.. ..ccccc.. ..mmmmm..
      ..mmmmm.. .mmmmmm.. mmmmmmm.. mmmmmmm.. bbbbbbb.. ......... ......... .........`),
    ornate: art(`
      ......... .tttttt.. ..ttttt.. ..mmmmm.t ..mmmmmtt ..tttmttt ..mmmmttt ..cccctt. ..mmmmm..
      ..tttmm.. .mmmmmm.. mmmmmmm.. tmmmmmm.. bbbbbbb.. ......... ......... .........`),
  },
  'boots:es': {
    of: CLOTH,
    w: 17,
    rows: art(`
      ......... ......... ......... ......... ......... ..ttttt.. ..mmmmm.. ..mmmmm.. ..ccccc..
      .mmmmmm.. tmmmmmm.. mmmmmmm.. .mmmmmm.. ......... ......... ......... .........`),
    ornate: art(`
      ......... ......... ......... ......... ..t...t.. ..ttttt.. ..mmmmm.t ..mmmmmtt ..ccccctt
      tmmmmmmt. tmmmmmm.. ttmmmmm.. .mmmmmm.. ..ttttt.. ......... ......... .........`),
  },
  'shield:ar': {
    of: METAL,
    w: 17,
    rows: art(`
      ......... ......... .mmmmmmmm .mtttttto .mtmmmmmo .mtmmmmmo .mtmmmmco .mtmmmcco .mtmmccco
      .mooooooo .mtmmccco .mtmmmcco .mtmmmmco .mtmmmmmo .mtmmmmmo ..mtmmmmo ..mtmmmmo ..mmtmmmo
      ...mtmmmo ...mmtmmo ....mmtmo .....mmto ......mmm .......mm ......... ......... .........`),
    ornate: art(`
      ......... .tt...... .tttmmmtt .mmttttmt .mmmmmmtt .mtttttmt .mtmmmmtt .mtmmmccc .mtmmcccc
      .mtmmcccc .mtmccccc .mtmmcccc .mtmmcccc .mtmmmccc .mtmmmmtt .mttmmmmt ..mttmmmt ..mmttmmt
      ...mmttmt ...tmmttt ....tmmtt .....tmmt ......ttt ........t ......... ......... .........`),
  },
  'tower-shield': { of: [METAL[3]!], w: 17, rows: art(`
      ......... .tttttttt .tmmmmmmm .tmmmmmmm .tmtttttt .tmtmmmmm .tmtmmmmm .tmtmmmmm .tmtmmmmm
      .tmtmmmmc .tmtmmmcc .tmtmmccc .tmtmcccc .tmtmmccc .tmtmmmcc .tmtmmmmc .tmtmmmmm .tmtmmmmm
      .tmtttttt .tmtmmmmm .tmtmmmmm .tmtmmmmm .tmtmmmmm .tmtmmmmm .tmtmmmmm .tmtttttt .tmmmmmmm
      ..tmmmmmm ..tmmmmmm ...tmmmmm ...tmmmmm ....tmmmm .....tmmm ......tmm .......tt .........
      .........`) },
  'shield:ev': {
    of: LEATHER,
    w: 17,
    rows: art(`
      ......... ......... ......... ......... ......... .....tttt ...ttmmmm ..tmmmmmm ..tmmmmmm
      .tmmmmmmm .tmmmmmtt .tmmmmttc .tmmmmtcc .tmmmmtcc .tmmmmtcc .tmmmmttc .tmmmmmtt .tmmmmmmm
      ..tmmmmmm ..tmmmmmm ...ttmmmm .....tttt ......... ......... ......... ......... .........`),
    ornate: art(`
      ......... ......... ........t .t.....tt .tt...ttt .ttt.ttmm ..ttttmmm ..tmmmmmm ..tmmmtmm
      .tmmmttmm .tmmmmttt .tmmmmttc .tmmmmtcc .tmmmmtcc .tmmmmtcc .tmmmmttc .tmmmmttt .tmmmttmm
      ..tmmmtmm ..tmmmmmm ..ttttmmm .ttt.ttmm .tt...ttt .t.....tt ........t ......... .........`),
  },
  'shield:es': {
    of: CLOTH,
    w: 17,
    rows: art(`
      ......... ......... ......ttt ....ttmmm ...tmmmmm ..tmmmmmm ..tmmmmmm .tmmmmmmc .tmmmmmcc
      .tmmmmmcc .tmmmmccc .tmmmmccc .tmmmmccc .tmmmmccc .tmmmmccc .tmmmmccc .tmmmmmcc .tmmmmmcc
      .tmmmmmmc ..tmmmmmm ..tmmmmmm ...tmmmmm ....ttmmm ......ttt ......... ......... .........`),
    ornate: art(`
      ........t .......tt .....tttt ...tttmmm ..ttmmmmm ..tmmmmmc .ttmommmc .tmmmommc .tmmmmocc
      ttmmmmccc tmmmmcccc tooomcccc tmmmccccc tooomcccc tmmmmcccc ttmmmmccc .tmmmmocc .tmmmommc
      .ttmommmc ..tmmmmmc ..ttmmmmm ...tttmmm .....tttt .......tt ........t ......... .........`),
  },
  'shield:ar,es': {
    of: [{ m: ['white', 'mist', 'slate'], t: ['cyan', 'sky', 'blue'] }],
    w: 17,
    rows: art(`
      ......... ......... ......ttt ....ttmmm ...tmmmmm ..tmmmmgg ..tmmmggm .tmmmggmm .tmmggmmm
      .tmggmmmm .tmgmmmmc .tmmmmmcc .tmmmmccc .tmmmmccc .tmmmmccc .tmmmmmcc .tmmmmmmc .tmmmmmmm
      .tmmmmmmm ..tmmmmmm ..tmmmmmm ...tmmmmm ....ttmmm ......ttt ......... ......... .........`),
  },
  quiver: {
    of: LEATHER,
    w: 17,
    rows: art(`
      .....c...c.....c. ....cc..cc....cc. ....ccc.ccc...cc. .....b...b....b.. .....b...b....b..
      .....b...b....b.. ....ttttttttttt.. ....ttttttttttt.. ....mmmmmmmmmmm.. ....mmmmmmmmmmm..
      ....mmmmmmmmmmm.. ...mmmmmmmmmmm... ...mmmmmmmmmmm... ...ttttttttttt... ...mmmmmmmmmmm...
      ...mmmmmmmmmmm... ..mmmmmmmmmmm.... ..mmmmmmmmmmm.... ..mmmmmmmmmmm.... ..mmmmmmmmmmm....
      ..ttttttttttt.... .mmmmmmmmmmm..... .mmmmmmmmmmm..... .mmmmmmmmmmm..... .ttttttttttt.....
      ..ttttttttt...... .................`),
  },
  focus: {
    of: CLOTH,
    w: 17,
    rows: art(`
      ......... ......ccc ....ccccc ...ccgggccccccc.. ...cggccccccccc.. ..ccggccccccccc.. ..ccccccc ..ccccccc ..ccccccc
      ...cccccccccgcc.. ...cccccccccgc... .t....ccc .tt...... ..ttttttt ....mmmmm ...mmmmmm .........`),
    ornate: art(`
      ........t .t....ccc .t..ccccc ...ccgggccccccc.. t.ccggccccccccc.t t.cggcccccccccc.t ..ccccccc t.ccccccc t.cccccccccccgc.t
      .t.cccccccccgc.t. .tt.ccccc ..tt..ccc ...tttttt ....ttmmm .....mmmm ...mmmmmm .........`),
  },
  sword: {
    of: METAL,
    w: 7,
    rows: art(`
      .... ...m ..mm ..mm ..mm ..mm ..mm ..mm ..mm ..mm ..mm ..mm ..mm ..mm ..mm ..mm ..mm
      .ttc .ttc ...b ...b ...b ...b ...b ..tt ..tt ....`),
    ornate: art(`
      ...m ..mm ..mm .mmm .mmc ..mm ..mc ..mm ..mc ..mm ..mc ..mm ..mc ..mm ..mm .mmm .mmc
      tttc .tcc ..tc ...b ...b ...b ...b ..tt ..cc ...t`),
  },
  'sword:2': {
    of: METAL,
    w: 17,
    rows: art(`
      ........m .......mm ......mmm .....mmmo .....mmmo .....mmmo .....mmmo .....mmmo .....mmmo
      .....mmmo .....mmmo .....mmmo .....mmmo .....mmmo .....mmmo .....mmmo .....mmmo .....mmmo
      .....mmmo .....mmmo .....mmmm .....mmmm .....mmmm ...tttttt ...tttttc ......ttc .......bb
      .......bb .......bb .......tt .......bb .......bb .......bb .......tt ......ttt ......tcc
      ......ttc`),
    ornate: art(`
      ........m .......mm ......mmm .....mmmm .....mmcc .....mmmc .....mmmc .....mmcc .....mmmc
      .....mmmc .....mmcc .....mmmc .....mmmc .....mmcc .....mmmc .....mmmc .....mmcc .....mmmc
      .....mmmc .....mmcc ....mmmmm ...mmmmmm ...t.mmmm ..tttmmmc ..tttttcc .t.tttccc ..t..ttcc
      .......tt .......bb .......bb .......tt .......bb .......bb .......tt ......tcc ......tcc
      .......tt`),
  },
  dagger: {
    of: METAL,
    w: 7,
    rows: art('.... ...m ..mm ..mm ..mm ..mm ..mm ..mm ..mm .ttc .ttc ...b ...b ...b ...b ..tt ....'),
    ornate: art(`...m ..mm .mmm .mmc ..mm ..mm ..mc .mmm .mmm tttc t.tc ...b ...b ...b ..tt ..cc ...t`),
  },
  axe: {
    of: METAL,
    w: 17,
    rows: art(`
      ................. ................. .........bb...... ...mmm...bb...... ..mmmmmmmbbm..... .cmmmmmmmbbmm....
      .cmmmmmmmbbmm.... .cmmmmmmmbbmm.... .cmmmmmmmbbm..... .ccmmmm..bb...... ..ccmm...bb...... ...cc....bb......
      .........bb...... .........bb...... .........bb...... .........bb...... .........bb...... .........bb......
      .........bb...... .........bb...... .........bb...... .........tt...... .........bb...... .........bb......
      .........tt...... .........tt...... .................`),
    ornate: art(`
      .........tt...... ....mm...tt...... ...mmmm..bb..t... .cmmmmmmtttttt... .cmmmmmmtbbtmtt.. ccmmmmmmtbbtmmtt.
      ccmmoommtbbtmtt.. ccmmoommtbbttt... .cmmmmmmtttt..... .ccmmmm..bb...... ..ccmmm..bb...... ...ccmm..bb......
      ....ccm..bb...... .....cc..bb...... .........tt...... .........bb...... .........bb...... .........bb......
      .........bb...... .........tt...... .........bb...... .........tt...... .........bb...... .........tt......
      .........cc...... .........tt...... .................`),
  },
  'axe:2': {
    of: METAL,
    w: 17,
    rows: art(`
      ......... ........b ..m.....b .cmm...mb .cmmmmmmb ccmmmmmmb ccmmmmmmb ccmmmmmmb ccmmmmmmb
      .cmmmmmmb .cmm...mb ..m.....b ........b ........b ........b ........b ........b ........b
      ........b ........b ........b ........b ........b ........b ........b ........b ........b
      ........b ........b ........b ........t ........b ........b ........b ........t .......tt
      .........`),
    ornate: art(`
      ........t .cm....tt ccmm...tb ccmmm.mtb cmmmmmmtb cmmmmmtcc cmmoommcc cmmoomccc cmmoommcc
      cmmmmmtcc cmmmmmmtb ccmmm.mtb ccmm...tb .cm....tt ..c.....b ........b ........b ........t
      ........b ........b .......tt ........b ........b ........b ........b .......tt ........b
      ........b ........b ........b ........t ........b ........b ........t .......tt ........c
      .........`),
  },
  mace: {
    of: METAL,
    w: 17,
    rows: art(`
      ......... ......... .......tt .....mmmm ....mmmmm ....mommm ....mommc ....mommc ....mommc
      ....mommm ....mmmmm .....mmmm .......tt ........b ........b ........b ........b ........b
      ........b ........b ........b ........t ........b ........b ........t .......tt .........`),
    ornate: art(`
      ........t .......tt ...m..ttt ...mmmmmm .ttmmommm ..tmmommc .ttmmomcc ..tmmomcc .ttmmomcc
      ..tmmommc .ttmmommm ...mmmmmm ...m..ttt .......tt ........b ........b ........b ........t
      ........b ........b ........b ........t ........b ........t .......tt .......cc ........t`),
  },
  'mace:2': {
    of: METAL,
    w: 17,
    rows: art(`
      ......... ......... ..mmmmmmm .tmmmmmmm .tmommmmm .tmommmmc .tmommmcc .tmommmmc .tmommmmm
      .tmmmmmmm ..mmmmmmm .......tt ........b ........b ........b ........b ........b ........b
      ........b ........b ........b ........b ........b ........b ........b ........b ........b
      ........b ........b ........b ........b ........t ........b ........b ........t .......tt
      .........`),
    ornate: art(`
      ........t ..t....tt .ttmmmmmm ttmmmmmmm ttmommmtt ttmommtcc .tmomtccc ttmommtcc ttmommmtt
      ttmmmmmmm .ttmmmmmm ..t....tt .......tb ........b ........b ........b ........t ........b
      ........b ........b .......tt ........b ........b ........b ........b .......tt ........b
      ........b ........b ........b ........t ........b ........b ........t .......tt .......cc
      ........t`),
  },
  bow: {
    of: WOOD,
    w: 17,
    rows: art(`
      ................. ..tt............. ..wmm............ ..w.mm........... ..w..mm.......... ..w...mm.........
      ..w....mm........ ..w.....mm....... ..w......mm...... ..w.......mm..... ..w.......mm..... ..w........mm....
      ..w........mm.... ..w........mm.... ..w.........mm... ..w.........mm... ..w.........bb... ..w.........bb...
      ..w.........cc... ..w.........bb... ..w.........bb... ..w.........mm... ..w.........mm... ..w........mm....
      ..w........mm.... ..w........mm.... ..w.......mm..... ..w.......mm..... ..w......mm...... ..w.....mm.......
      ..w....mm........ ..w...mm......... ..w..mm.......... ..w.mm........... ..wmm............ ..tt.............
      .................`),
    ornate: art(`
      .tt.............. ..ttt............ ..wtmm.t......... ..w..mmtt........ ..w...mmtt....... ..w....mmt.......
      ..w.....mmm...... ..w......mmm..... ..w.......mmm.... ..w........mm.t.. ..w........mmtt.. ..w.........mtt..
      ..w.........mm... ..w........ttm... ..w........tmm... ..w.........bbt.. ..w........cbbt.. ..w.......ccbbt..
      ..w......cccbbt.. ..w.......ccbbt.. ..w........cbbt.. ..w.........bbt.. ..w........tmm... ..w........ttm...
      ..w.........mm... ..w.........mtt.. ..w........mmtt.. ..w........mm.t.. ..w.......mmm.... ..w......mmm.....
      ..w.....mmm...... ..w....mmt....... ..w...mmtt....... ..w..mmtt........ ..wtmm.t......... ..ttt............
      .tt..............`),
  },
  staff: {
    of: WOOD,
    w: 17,
    rows: art(`
      ......... ........c .......cc ......ccc ......ccc .....m.cc .....m..c .....mm.. ......mmm
      .......mm ........m ........m ........m ........m ........m ........m .......tt ........m
      ........m ........m ........m ........m ........m ........m ........m ........m .......tt
      ........m ........m ........m ........m ........m ........m ........m .......tt ........t
      .........`),
    ornate: art(`
      ........t ....t...c ...tt..cc ..tt..ccc ..tt.cccc ..tt.cccc ..ttt.ccc ...tt..cc ...ttt..c
      ....tttt. .....tttt .......tm .......mm ........m ........m .......tt .......tc .......tt
      ........m ........m .......mm ........m ........m ........m ........m .......tt .......tc
      .......tt ........m ........m ........m ........m .......mm .......tt ........c ........t
      .........`),
  },
  wand: {
    of: WOOD,
    w: 7,
    rows: art(`
      .... ...c ..cc ..cc ...c ..tt ...m ...m ...m ...m ...m ...m ...m ...m ...m ...m ..tt
      ..mm ..mm ..mm ..mm ..mm ..mm ..tt ...t .... ....`),
    ornate: art(`
      ...c ..cc .ccc .ccc t.cc tt.c .ttt ..tt ...m ...m ...m ..tm ...m ...m ..tm ...m ..tt
      .ttc ..tt ..mm ..mm ..tt ..mm ..tt ..cc ...t ....`),
  },
  sceptre: {
    of: METAL,
    w: 7,
    rows: art(`
      .... ..tt .tcc .tcc .tcc .ttc ..tt ...m ...m ..mm ..mm ..mm ..mm ..mm ..mm ..mm ..mm
      ..mm ..tt ...b ...b ...b ...b ...b ..tt ..tt ....`),
    ornate: art(`
      ...t .t.c ttcc tccc tccc ttcc .ttc ..tt ..mm ..mo ..mo ..mo ..mo ..mo ..mo ..mm .ttt
      .ttc ..tt ...b ...b ..tt ...b ...b ..tt ..cc ...t`),
  },
  amulet: { of: BANDS, w: 7, rows: art('m... .m.. .m.. ..ms ..ss ..ss ...s') },
  ring: { of: BANDS, w: 7, rows: art('...s ..ss ..ms .m.. .m.. .m.. ..mm') },
  belt: {
    of: LEATHER,
    w: 17,
    rows: art('......... .....tttt mmmmmt.cc mommmtccc mmmmmt.cc .....tttt .........'),
    ornate: art('.....tttt .t.t.tccc mmmmmtccc momomtccc mmmmmtccc .t.t.tccc .....tttt'),
  },
};

/** A run of one colour, in an icon's own pixels; the rarity's as `c`, lit `C`, shaded `x`. */
type Run = readonly [x: number, y: number, w: number, color: number | 'c' | 'C' | 'x'];
export interface ItemArt {
  readonly w: number;
  readonly h: number;
  readonly runs: readonly Run[];
}

const mirror = (row: string, w: number): string => (row.length === w ? row : row + [...row.slice(0, -1)].reverse().join(''));

/** `a` with `k` (0..1) of `b` in it. */
export function mix(a: number, b: number, k: number): number {
  const ch = (s: number) => Math.round(((a >> s) & 255) * (1 - k) + ((b >> s) & 255) * k) << s;
  return ch(16) | ch(8) | ch(0);
}

/** The shape's letters in colours: lit from the top left, shaded at the bottom right, outlined. */
function shade(shape: Shape, rows: readonly string[], finish: Finish, stone: number | null): ItemArt {
  const grid = rows.map((r) => mirror(r, shape.w));
  const at = (x: number, y: number) => grid[y]?.[x] ?? '.';
  const solid = (x: number, y: number) => !'.w'.includes(at(x, y));
  const ramps: Readonly<Record<string, Ramp>> = { m: finish.m, t: finish.t, b: ['orange', 'red', 'plum'] };
  const color = (x: number, y: number): Run[3] | null => {
    const l = at(x, y);
    if (l === '.') return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => solid(x + dx!, y + dy!)) ? PALETTE.ink : null;
    if (l === 'o') return PALETTE.ink;
    if (l === 'w') return PALETTE.mist;
    if (l === 'g') return PALETTE.white;
    const light = !solid(x - 1, y) || !solid(x, y - 1);
    const dark = !solid(x + 1, y) || !solid(x, y + 1);
    const side = light === dark ? 1 : light ? 0 : 2;
    if (l === 'c' || (l === 's' && stone === null)) return (['C', 'c', 'x'] as const)[side]!;
    if (l === 's') return [mix(stone!, PALETTE.white, 0.5), stone!, mix(stone!, PALETTE.ink, 0.4)][side]!;
    return PALETTE[ramps[l]![side]!];
  };
  const runs: Run[] = [];
  for (let y = 0; y < grid.length; y++)
    for (let x = 0; x < shape.w; ) {
      const c = color(x, y);
      let n = 1;
      while (x + n < shape.w && color(x + n, y) === c) n++;
      if (c !== null) runs.push([x, y, n, c]);
      x += n;
    }
  return { w: shape.w, h: grid.length, runs };
}

const drawn = new Map<string, ItemArt>();

/** What draws an item of `base`. */
export function itemArt(base: ItemBase): ItemArt | null {
  const had = drawn.get(base.id);
  if (had) return had;
  const look = base.look ?? base.slot;
  const has = (t: string) => base.tags?.includes(t) ?? false;
  const shape = ITEM_SHAPES[base.id] ?? ITEM_SHAPES[`${look}:${['ar', 'ev', 'es'].filter(has).join()}`] ?? (has('twohand') ? ITEM_SHAPES[`${look}:2`] : undefined) ?? ITEM_SHAPES[look];
  if (!shape) return null;
  const { tier, tiers } = itemTier(base);
  const top = shape.of.length - 1;
  const n = AS_TIER[base.id] ?? (tiers > 1 ? Math.round((tier * top) / (tiers - 1)) : 0);
  const jewel = look === 'ring' || look === 'amulet';
  const finish = shape.of[jewel ? (GOLDEN.has(base.id) ? 0 : 1) : n]!;
  const stone = STONES[base.id];
  const made = shade(shape, (n >= top / 2 && shape.ornate) || shape.rows, finish, stone ? PALETTE[stone] : null);
  drawn.set(base.id, made);
  return made;
}

/** The outline of an item class, for a place where one goes. */
export function classArt(look: string): ItemArt | null {
  const shape = ITEM_SHAPES[look] ?? ITEM_SHAPES[`${look}:ar`];
  return shape ? shade(shape, shape.rows, shape.of[1]!, null) : null;
}
