export interface ImportGraph {
  /** A file → the files that import it, or read it as text. */
  users: Map<string, Set<string>>;
  /** A file → the files it imports, or reads as text. */
  uses: Map<string, Set<string>>;
}
export function importGraph(files: readonly string[], read: (path: string) => string): ImportGraph;
export function distances(graph: ImportGraph, file: string): Map<string, number>;
export function affected(o: {
  changed: readonly string[];
  files: readonly string[];
  read: (path: string) => string;
  seconds?: (test: string) => number | undefined;
  before?: (path: string) => string | null;
}): { steps: string[]; tests: 'all' | string[]; related: number; left: string[] };
