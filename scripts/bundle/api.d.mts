import type ts from 'typescript';

/** The sections an export can be filed under: a title, and the files (relative to src/) whose exports it holds. */
export const SECTIONS: readonly (readonly [string, RegExp])[];

/** API.md from the bundle's TypeScript program (see api.mjs): its markdown, every export's name, and the types with an entry that are none. */
export function generateApi(program: ts.Program, entryFile: string, srcDir: string, meta: { version: string; build: string }): { markdown: string; names: string[]; types: string[] };
