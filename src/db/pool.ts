import { Pool, type PoolClient } from "@neondatabase/serverless";

/** Unused connections are closed after this long, well before Neon or a paused Vercel instance cuts them. */
const IDLE_MS = 5_000;
/** One try plus two more: the first may hit a cut connection, the second a database that is still waking up. */
const TRIES = 3;

const LOST_CODES = ["ECONNRESET", "ECONNREFUSED", "EPIPE", "ETIMEDOUT", "57P01", "57P02", "57P03"];
const LOST_TEXT = /connection terminated|connection error and is not queryable|client was closed|terminating connection/i;

/** The connection to the database broke, as opposed to a query the database refused. Looks through Drizzle's wrapper too. */
export function connectionLost(e: unknown): boolean {
  for (let cur = e, depth = 0; cur && typeof cur === "object" && depth < 5; depth++) {
    const { code, message, type, cause } = cur as { code?: unknown; message?: unknown; type?: unknown; cause?: unknown };
    if (typeof code === "string" && (LOST_CODES.includes(code) || code.startsWith("08"))) return true;
    // Drizzle's own message holds the SQL and its parameters, so only the text of the error under it counts.
    if (!cause && typeof message === "string" && LOST_TEXT.test(message)) return true;
    // A WebSocket that cannot open is reported as an ErrorEvent, not as an Error.
    if (type === "error" && !(cur instanceof Error)) return true;
    cur = cause;
  }
  return false;
}

/** Only plain reads are run again: a write may have been saved just before the connection broke. */
const isRead = (query: unknown) => /^\s*select\b/i.test(typeof query === "string" ? query : String((query as { text?: unknown } | null)?.text ?? ""));

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Neon's pool, made safe for a serverless server. Neon closes connections on its side, and Vercel
 * pauses an instance between requests, so a connection kept from an earlier request may be dead
 * without the pool knowing. Handing one out made whole pages fail.
 *  - A connection that sat unused too long, or that is older than the last break, is replaced.
 *  - A read whose connection breaks half-way is run again on a new one.
 */
export class SafePool extends Pool {
  private usedAt = new WeakMap<PoolClient, number>();
  private bornIn = new WeakMap<PoolClient, number>();
  /** Goes up at every break: connections from before it are suspect, as they usually break together. */
  private generation = 0;

  constructor(options: ConstructorParameters<typeof Pool>[0]) {
    super({ idleTimeoutMillis: IDLE_MS, connectionTimeoutMillis: 15_000, ...options });
    // Without these listeners a connection that breaks while unused is an uncaught exception.
    this.on("error", (e: unknown, client: PoolClient) => this.broke(e, client));
    this.on("connect", (client: PoolClient) => {
      this.bornIn.set(client, this.generation);
      this.usedAt.set(client, Date.now());
      client.on("error", () => {});
    });
    this.on("release", (_e: unknown, client: PoolClient) => this.usedAt.set(client, Date.now()));
  }

  /** Counts each break once: the other connections that went down with it do not start a new generation. */
  private broke(e: unknown, client: PoolClient): boolean {
    const lost = connectionLost(e);
    if (lost && this.bornIn.get(client) === this.generation) this.generation++;
    return lost;
  }

  private async freshClient(): Promise<PoolClient> {
    for (let tries = 1; ; ) {
      try {
        const client = await super.connect();
        const idle = Date.now() - (this.usedAt.get(client) ?? 0);
        if (idle <= IDLE_MS && this.bornIn.get(client) === this.generation) return client;
        client.release(true);
      } catch (e) {
        // Nothing has been sent yet, so connecting again is always safe.
        if (!connectionLost(e) || tries++ >= TRIES) throw e;
        await pause(150 * tries);
      }
    }
  }

  // The overloads of pg's connect() and query() cannot be spelled out here; callers still see Pool's types.
  /* eslint-disable @typescript-eslint/no-explicit-any */
  override connect(callback?: any): any {
    if (!callback) return this.freshClient();
    this.freshClient().then(
      (client) => callback(undefined, client, client.release),
      (e) => callback(e, undefined, () => {}),
    );
  }

  override async query(...args: any[]): Promise<any> {
    for (let tries = 1; ; tries++) {
      const client: PoolClient = await this.connect();
      try {
        const result = await (client as any).query(...args);
        client.release();
        return result;
      } catch (e) {
        const lost = this.broke(e, client);
        client.release(true);
        if (!lost || !isRead(args[0]) || tries >= TRIES) throw e;
      }
    }
  }
  /* eslint-enable @typescript-eslint/no-explicit-any */
}
