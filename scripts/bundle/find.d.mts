export interface ApiMember { name: string; sig: string; doc: string; text: string }
export interface ApiEntry { name: string; kind: string; doc: string; members: ApiMember[]; text: string; sig: string; base: string | null; inner: boolean }
export interface GuideSection { file: string; level: number; title: string; text: string }
export function readApi(markdown: string): Map<string, ApiEntry>;
export function resolve(api: Map<string, ApiEntry>, name: string): { entry: ApiEntry; members: ApiMember[] | null; missing?: string } | null;
export function shown(api: Map<string, ApiEntry>, of: { entry: ApiEntry; members: ApiMember[] | null }): string;
export function nearest(names: Iterable<string>, name: string): string[];
export function readGuides(files: readonly (readonly [string, string])[]): GuideSection[];
export function searchApi(api: Map<string, ApiEntry>, asked: readonly string[]): [ApiEntry, ApiMember | null][];
/** What `node find.mjs ...args` prints, and whether anything matched. */
export function find(args: readonly string[], kit: { api: Map<string, ApiEntry>; guides: () => GuideSection[]; records: () => unknown[] }): { ok: boolean; text: string };
