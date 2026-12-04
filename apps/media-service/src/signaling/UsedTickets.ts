/**
 * Ticket ids (jti) this node has accepted, kept until the ticket expires: each ticket opens one
 * session. In memory: a ticket names one node and lives 60 s, so no other process needs to know.
 * (A node restart forgets them, but also ends every call on it.)
 *   use("a1", exp) → true    use("a1", exp) → false    after exp: forgotten
 */
export class UsedTickets {
  /** jti → expiry, ms since 1970. */
  private readonly used = new Map<string, number>();

  /** true the first time `jti` is seen, false if it was used before. */
  use(jti: string, expiresAtMs: number, nowMs = Date.now()): boolean {
    for (const [id, expiry] of this.used) {
      if (expiry <= nowMs) this.used.delete(id);
    }
    if (this.used.has(jti)) return false;
    this.used.set(jti, expiresAtMs);
    return true;
  }

  get size(): number {
    return this.used.size;
  }
}
