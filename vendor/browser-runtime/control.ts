type Mode = 'agent' | 'pending' | 'owner' | 'closed';

/**
 * Who may drive one browser session. It has no dependencies, so a host embeds this file verbatim
 * instead of keeping a second state machine.
 *
 * Control changes hands only through `begin`: admission for the current holder stops at once, and the
 * returned epoch owns the transfer until it settles. The holder drains the work it had already admitted
 * and then settles. `settle` fails once the session closed, so a transfer that was still waiting can
 * never grant control afterwards. `close` is allowed in every mode.
 */
export class BrowserControl {
  #mode: Mode = 'agent';
  #epoch = 0;
  get mode(): Mode { return this.#mode; }
  /** Counts accepted begins and closes; a settled transfer keeps the epoch it began with. */
  get epoch(): number { return this.#epoch; }
  /** `from` gives up control and waits as `pending`. Null when `from` does not hold control. */
  begin(from: 'agent' | 'owner'): number | null {
    if (this.#mode !== from) return null;
    this.#mode = 'pending';
    return ++this.#epoch;
  }
  /** `to` takes control; settling back to the mode the transfer began from abandons it. False, changing nothing, when `epoch` is not the transfer still waiting. */
  settle(epoch: number, to: 'agent' | 'owner'): boolean {
    if (this.#mode !== 'pending' || this.#epoch !== epoch) return false;
    this.#mode = to;
    return true;
  }
  /** Final; a transfer still waiting can no longer settle. */
  close(): void {
    if (this.#mode === 'closed') return;
    this.#mode = 'closed';
    ++this.#epoch;
  }
}
