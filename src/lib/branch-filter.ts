/**
 * Branch filter in the URL: `b=<id>,<id>` (or `branch=<id>` in older links). Branches the user may not
 * see are ignored; `picked` is undefined when nothing is left out, so every branch counts.
 */
export function readBranches(sp: Record<string, string | undefined>, allowed: string[]): { ids: string[]; picked: string[] | undefined } {
  const wanted = new Set((sp.b || sp.branch || "").split(",").filter(Boolean));
  const ids = allowed.filter((id) => wanted.has(id));
  return ids.length && ids.length < allowed.length ? { ids, picked: ids } : { ids: allowed, picked: undefined };
}

/** Query string from parts; empty values are left out. */
export function queryOf(params: Record<string, string | number | undefined>) {
  return new URLSearchParams(Object.entries(params).flatMap(([k, v]) => (v === undefined || v === "" || v === 0 ? [] : [[k, String(v)]]))).toString();
}
