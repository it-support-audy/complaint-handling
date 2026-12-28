type DbError = Error & { code?: string; table?: string; column?: string; constraint?: string };

/**
 * Writes an unplanned error to the server log and returns its code (PostgreSQL's SQLSTATE, or the name
 * of a code error). Drizzle's own message is left out, as it repeats the values: names and phone numbers.
 */
export function logError(where: string, e: unknown): string {
  let root = e as DbError & { cause?: unknown };
  while (root?.cause && typeof root.cause === "object") root = root.cause as typeof root;
  const code = root?.code ?? root?.name ?? "?";
  const { message, table, column, constraint, stack } = root ?? {};
  console.error(`[${where}] ${code}: ${message}`, { table, column, constraint, query: (e as { query?: string })?.query?.slice(0, 500), stack });
  return code;
}
