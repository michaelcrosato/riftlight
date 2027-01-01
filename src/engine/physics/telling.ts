/**
 * Telling everyone who listens, whatever one of them throws: a typo in one game callback must not
 * keep the others from hearing that a body left (they would hold on to one that is gone).
 *
 *   const telling = new Telling();
 *   for (const f of listeners) telling.tell(() => f(body));
 *   telling.done();                     // throws the first error, if any: all have heard
 */
export class Telling {
  private first: { readonly error: unknown } | null = null;

  tell(f: () => void): void {
    try {
      f();
    } catch (error) {
      if (!this.first) this.first = { error };
      else if (String(error) !== String(this.first.error)) console.error('[physics] another listener threw as well:', error);
    }
  }

  done(): void {
    if (this.first) throw this.first.error;
  }
}
