import type { Scope } from "./domain";

/** V view · C create · E edit · D delete · X export (.xlsx) · A approve (close a case). */
export const ACTIONS = ["V", "C", "E", "D", "X", "A"] as const;
export type Action = (typeof ACTIONS)[number];

/** Menus, each followed by its cards: `parent` is the menu, and a card needs the menu's View as well. */
export const MODULES = [
  { key: "dash", group: "main", actions: "VX" },
  { key: "dashKpi", group: "main", actions: "V", parent: "dash" },
  { key: "dashStuck", group: "main", actions: "V", parent: "dash" },
  { key: "dashSource", group: "main", actions: "V", parent: "dash" },
  { key: "dashDue", group: "main", actions: "V", parent: "dash" },
  { key: "mine", group: "main", actions: "V" },
  { key: "mineKpi", group: "main", actions: "V", parent: "mine" },
  { key: "mineNeeds", group: "main", actions: "V", parent: "mine" },
  { key: "mineInbox", group: "main", actions: "V", parent: "mine" },
  { key: "mineTeam", group: "main", actions: "V", parent: "mine" },
  { key: "mineFrt", group: "main", actions: "V", parent: "mine" },
  { key: "log", group: "main", actions: "C" },
  { key: "case", group: "main", actions: "VEA" },
  { key: "caseMembers", group: "main", actions: "VE", parent: "case" },
  { key: "caseChrono", group: "main", actions: "V", parent: "case" },
  { key: "caseThread", group: "main", actions: "VE", parent: "case" },
  { key: "caseAi", group: "main", actions: "V", parent: "case" },
  { key: "caseSla", group: "main", actions: "V", parent: "case" },
  { key: "caseScore", group: "main", actions: "V", parent: "case" },
  { key: "caseComp", group: "main", actions: "VE", parent: "case" },
  { key: "survey", group: "data", actions: "VX" },
  { key: "surveyKpi", group: "data", actions: "V", parent: "survey" },
  { key: "surveySheet", group: "data", actions: "VCE", parent: "survey" },
  { key: "surveyRecap", group: "data", actions: "V", parent: "survey" },
  { key: "surveyMention", group: "data", actions: "V", parent: "survey" },
  { key: "surveyAnswers", group: "data", actions: "VE", parent: "survey" },
  { key: "reviews", group: "data", actions: "VC" },
  { key: "reviewsKpi", group: "data", actions: "V", parent: "reviews" },
  { key: "reviewsTarget", group: "data", actions: "VX", parent: "reviews" },
  { key: "reviewsList", group: "data", actions: "VEX", parent: "reviews" },
  { key: "reviewsMention", group: "data", actions: "V", parent: "reviews" },
  { key: "history", group: "data", actions: "VX" },
  { key: "historyMonth", group: "data", actions: "V", parent: "history" },
  { key: "historyCategory", group: "data", actions: "V", parent: "history" },
  { key: "historyHandler", group: "data", actions: "V", parent: "history" },
  { key: "historyTreatment", group: "data", actions: "V", parent: "history" },
  { key: "historyList", group: "data", actions: "V", parent: "history" },
  { key: "raport", group: "data", actions: "VX" },
  { key: "raportKpi", group: "data", actions: "V", parent: "raport" },
  { key: "raportTable", group: "data", actions: "VE", parent: "raport" },
  { key: "raportSpv", group: "data", actions: "V", parent: "raport" },
  { key: "insights", group: "data", actions: "V" },
  { key: "insKpi", group: "data", actions: "V", parent: "insights" },
  { key: "insIssues", group: "data", actions: "V", parent: "insights" },
  { key: "insPsi", group: "data", actions: "V", parent: "insights" },
  { key: "insTreat", group: "data", actions: "V", parent: "insights" },
  { key: "insFeedback", group: "data", actions: "V", parent: "insights" },
  { key: "insSoa", group: "data", actions: "VX", parent: "insights" },
  { key: "insNps", group: "data", actions: "VX", parent: "insights" },
  { key: "insSop", group: "data", actions: "VEX", parent: "insights" },
  { key: "insRefund", group: "data", actions: "VX", parent: "insights" },
  { key: "insVoucher", group: "data", actions: "VX", parent: "insights" },
  { key: "perf", group: "data", actions: "VEX" },
  { key: "perfTeam", group: "data", actions: "VE", parent: "perf" },
  { key: "perfDaily", group: "data", actions: "VE", parent: "perf" },
  { key: "perfFrt", group: "data", actions: "V", parent: "perf" },
  { key: "perfTax", group: "data", actions: "VE", parent: "perf" },
  { key: "kb", group: "data", actions: "VCED" },
  { key: "kbBoard", group: "data", actions: "V", parent: "kb" },
  { key: "users", group: "master", actions: "VCEDX" },
  { key: "roles", group: "master", actions: "VCED" },
  { key: "rolesPolicy", group: "master", actions: "VE", parent: "roles" },
  { key: "branches", group: "master", actions: "VCEDX" },
  { key: "tax", group: "master", actions: "V" },
  { key: "taxUnits", group: "master", actions: "VCED", parent: "tax" },
  { key: "taxTree", group: "master", actions: "VCED", parent: "tax" },
  { key: "integ", group: "master", actions: "V" },
  { key: "integChat", group: "master", actions: "V", parent: "integ" },
  { key: "integPlaces", group: "master", actions: "V", parent: "integ" },
  { key: "integGbp", group: "master", actions: "V", parent: "integ" },
] as const;

export type ModuleKey = (typeof MODULES)[number]["key"];
export type Permissions = Partial<Record<ModuleKey, string>>;

/** The menu a card belongs to, or null for a menu itself. */
export const parentOf = (key: string): ModuleKey | null => {
  const m = MODULES.find((x) => x.key === key);
  return m && "parent" in m ? m.parent : null;
};

/** True when at least one card of the menu may be seen. */
export const hasCards = (perms: Permissions | Record<string, string>, menu: ModuleKey) => MODULES.some((m) => parentOf(m.key) === menu && can(perms, m.key, "V"));

export function can(perms: Permissions | Record<string, string>, mod: ModuleKey, action: Action) {
  const p = perms as Record<string, string>;
  const parent = parentOf(mod);
  if (parent && !(p[parent] ?? "").includes("V")) return false;
  return (p[mod] ?? "").includes(action);
}

/** Who may start a Google Reviews sync by hand: the people who enter reviews and the ones who manage the connection. */
export const canSyncReviews = (perms: Permissions | Record<string, string>) => can(perms, "reviews", "C") || can(perms, "integGbp", "V");

/** Drops unknown modules, actions a module does not offer, and cards that cannot be seen. */
export function sanitizePermissions(input: Record<string, string>): Permissions {
  const out: Permissions = {};
  for (const m of MODULES) {
    const granted = [...(input[m.key] ?? "")].filter((a) => m.actions.includes(a));
    const parent = parentOf(m.key);
    if (parent && !(granted.includes("V") && (input[parent] ?? "").includes("V"))) continue;
    if (granted.length) out[m.key] = [...new Set(granted)].join("");
  }
  return out;
}

export type RoleSeed = {
  key: string;
  name: string;
  scope: Scope;
  autoJoin: boolean;
  isSystem?: boolean;
  seesAllOpen?: boolean;
  dataView?: DataView;
  permissions: Permissions;
};

/** Menus whose list of complaints can be narrowed to the user's own cases. */
export const DATA_VIEW_MODULES = ["dash", "mine", "case"] as const;
export type DataViewModule = (typeof DATA_VIEW_MODULES)[number];
export type DataView = Partial<Record<DataViewModule, "all" | "own">>;

export function sanitizeDataView(input: Record<string, string>): DataView {
  const out: DataView = {};
  for (const m of DATA_VIEW_MODULES) if (input[m] === "own" || input[m] === "all") out[m] = input[m];
  return out;
}

/** Actions of a card that used to be granted on another menu than the card's own. */
const CARD_SOURCE: Partial<Record<ModuleKey, Partial<Record<Action, ModuleKey>>>> = { insSop: { E: "perf" } };

/**
 * Access per menu → access per card: every card of a menu that can be opened is visible, with the
 * same create / edit / delete / export rights the menu had. Used for the built-in roles
 * (migration 0012 did the same for roles already in the database).
 */
export function expandCards(menus: Record<string, string>): Permissions {
  const out: Record<string, string> = { ...menus };
  for (const m of MODULES) {
    const parent = parentOf(m.key);
    if (!parent || !(menus[parent] ?? "").includes("V")) continue;
    out[m.key] = [...m.actions].filter((a) => a === "V" || (menus[CARD_SOURCE[m.key]?.[a as Action] ?? parent] ?? "").includes(a)).join("");
  }
  return sanitizePermissions(out);
}

const MASTER_ALL = { users: "VCEDX", roles: "VCED", branches: "VCEDX", tax: "VCED", integ: "V" } as const;

/** Rights per menu; the cards follow from them. */
const BASE_ROLES: (Omit<RoleSeed, "permissions"> & { permissions: Record<string, string> })[] = [
  { key: "it", name: "IT Admin", scope: "all", autoJoin: false, isSystem: true, seesAllOpen: true, permissions: { dash: "V", mine: "V", case: "V", ...MASTER_ALL, tax: "V", survey: "V", reviews: "V", history: "V", kb: "VCED" } },
  { key: "head", name: "Head of Patrel", scope: "all", autoJoin: true, seesAllOpen: true, permissions: { dash: "VX", mine: "V", log: "C", case: "VEA", users: "V", roles: "V", branches: "V", tax: "VCED", survey: "VCEX", reviews: "VCEX", history: "VX", raport: "VEX", insights: "VX", perf: "VEX", kb: "VCED" } },
  { key: "spvp", name: "SPV Patrel", scope: "all", autoJoin: true, seesAllOpen: true, permissions: { dash: "VX", mine: "V", log: "C", case: "VEA", users: "V", roles: "V", branches: "V", tax: "VCED", survey: "VCEX", reviews: "VCEX", history: "VX", raport: "VEX", insights: "VX", perf: "VEX", kb: "VCED" } },
  { key: "asman", name: "Asisten Manajer", scope: "all", autoJoin: true, permissions: { dash: "VX", mine: "V", log: "C", case: "VE", branches: "V", survey: "V", reviews: "V", history: "VX", raport: "VEX", insights: "VX", perf: "VEX", kb: "VC" } },
  { key: "patrel", name: "Patrel", scope: "all", autoJoin: true, permissions: { dash: "V", mine: "V", log: "C", case: "VEA", branches: "V", tax: "VCED", survey: "VCE", reviews: "VCE", history: "VX", raport: "V", insights: "V", kb: "VCE" } },
  { key: "pic", name: "PIC Patrel", scope: "branch", autoJoin: true, permissions: { dash: "V", mine: "V", log: "C", case: "VEA", branches: "V", tax: "V", survey: "VE", reviews: "VE", history: "V", raport: "V", kb: "V" } },
  { key: "spv", name: "SPV", scope: "branch", autoJoin: false, permissions: { dash: "V", mine: "V", log: "C", case: "VE", branches: "V", survey: "V", reviews: "VE", history: "V", raport: "V", kb: "V" } },
  { key: "am", name: "Area Manager", scope: "area", autoJoin: false, permissions: { dash: "VX", mine: "V", log: "C", case: "VE", branches: "V", survey: "V", reviews: "V", history: "VX", raport: "V", insights: "V", kb: "V" } },
  { key: "mgmt", name: "Management", scope: "all", autoJoin: false, permissions: { dash: "VX", mine: "V", case: "V", branches: "V", survey: "V", reviews: "V", history: "VX", raport: "VX", insights: "VX", perf: "V", kb: "V" } },
  { key: "clinic", name: "Clinic head", scope: "branch", autoJoin: false, dataView: { mine: "own", case: "own" }, permissions: { mine: "V", log: "C", case: "VE", reviews: "V", kb: "V" } },
  { key: "rcp", name: "Reception", scope: "own", autoJoin: false, dataView: { mine: "own" }, permissions: { mine: "V", log: "C", reviews: "VE", kb: "V" } },
  { key: "fin", name: "Finance", scope: "all", autoJoin: false, permissions: { mine: "V", case: "VE", kb: "V" } },
  { key: "mkt", name: "Marketing", scope: "all", autoJoin: false, permissions: { mine: "V", case: "VE", reviews: "V", insights: "V", kb: "V" } },
];

export const DEFAULT_ROLES: RoleSeed[] = BASE_ROLES.map((r) => ({ ...r, permissions: expandCards(r.permissions) }));

/** Role keys that act in the compensation flow. */
export const COMP_APPROVER_ROLE = { area: "am", patrel: "head", ceo: "mgmt" } as const;
export const COMP_HANDLER_ROLE = { refund: "fin", voucher: "mkt" } as const;
/** Lowest level that may approve this total: ≤ Rp 1 jt Area Manager · ≤ Rp 5 jt Head of Patrel · above Management. */
export function approverFor(total: number): keyof typeof COMP_APPROVER_ROLE {
  return total <= 1_000_000 ? "area" : total <= 5_000_000 ? "patrel" : "ceo";
}
/** True when the role holds the level this total needs, or a higher one. */
export function mayApprove(roleKey: string, total: number) {
  const ladder: string[] = [COMP_APPROVER_ROLE.area, COMP_APPROVER_ROLE.patrel, COMP_APPROVER_ROLE.ceo];
  return ladder.indexOf(roleKey) >= ladder.indexOf(COMP_APPROVER_ROLE[approverFor(total)]);
}

/** Only this role may correct a handling score by hand. */
export const SCORE_EDITOR_ROLE = "head";

/**
 * Only these roles see their reply times between branch and management on My cases. A role made in the
 * app gets a key of its own (see saveRoleAction), so new roles do not see them.
 */
export const canSeeReplyFlows = (roleKey: string) => ["it", "patrel", "asman", "head", "spvp"].includes(roleKey);

/** Only this role may delete a complaint. */
export const COMPLAINT_DELETE_ROLE = "it";
