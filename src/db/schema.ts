import {
  pgTable,
  pgEnum,
  uuid,
  text,
  boolean,
  timestamp,
  integer,
  smallint,
  serial,
  date,
  jsonb,
  customType,
  primaryKey,
  index,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";

export const scopeEnum = pgEnum("data_scope", ["own", "branch", "area", "all"]);
export const teamEnum = pgEnum("team", ["patrel", "branch", "management"]);
export const sourceEnum = pgEnum("complaint_source", ["pr", "gr", "ots", "email", "sosmed"]);
export const categoryEnum = pgEnum("complaint_category", ["clinical", "ops"]);
export const severityEnum = pgEnum("complaint_severity", ["mild", "hard", "special"]);
export const priorityEnum = pgEnum("complaint_priority", ["critical", "high", "medium", "low"]);
export const statusEnum = pgEnum("complaint_status", ["open", "closed"]);
export const postKindEnum = pgEnum("post_kind", ["post", "system"]);
export const postTagEnum = pgEnum("post_tag", ["chronology", "solution"]);
export const notifKindEnum = pgEnum("notification_kind", [
  "assigned",
  "callout",
  "handover",
  "mention",
  "closed",
  "merged",
  "approval",
  "decision",
  "ticket",
]);
export const compTypeEnum = pgEnum("compensation_type", ["refund", "voucher"]);
export const compStatusEnum = pgEnum("compensation_status", ["pending", "approved", "rejected", "done"]);
export const approverEnum = pgEnum("approver_level", ["area", "patrel", "ceo"]);

/** Raw file bytes. Uint8Array on PGlite, Buffer on Neon. */
const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({ dataType: () => "bytea" });

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const areas = pgTable("areas", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
});

/** permissions: { [module]: "VCEDXA" subset }. */
export const roles = pgTable("roles", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: text("key").notNull().unique(),
  name: text("name").notNull(),
  scope: scopeEnum("scope").notNull().default("own"),
  permissions: jsonb("permissions").$type<Record<string, string>>().notNull().default({}),
  /** Joins every new complaint inside the role's data scope. */
  autoJoin: boolean("auto_join").notNull().default(false),
  /** Exempt from the "open complaints only visible to the assigned person" policy. */
  seesAllOpen: boolean("sees_all_open").notNull().default(false),
  /** Per menu: "all" = everything in the data scope, "own" = only cases the user created or is in. */
  dataView: jsonb("data_view").$type<Record<string, string>>().notNull().default({}),
  isSystem: boolean("is_system").notNull().default(false),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  phone: text("phone"),
  roleId: uuid("role_id")
    .notNull()
    .references(() => roles.id),
  team: teamEnum("team").notNull().default("branch"),
  areaId: uuid("area_id").references(() => areas.id),
  active: boolean("active").notNull().default(true),
  /** On leave up to and including this date (day-off warnings). */
  leaveUntil: date("leave_until"),
  /** Personal dashboard cards; null = default layout. */
  dashLayout: jsonb("dash_layout"),
  lastLoginAt: ts("last_login_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const branches = pgTable("branches", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  city: text("city"),
  address: text("address"),
  areaId: uuid("area_id").references(() => areas.id),
  picUserId: uuid("pic_user_id").references((): AnyPgColumn => users.id),
  spvUserId: uuid("spv_user_id").references((): AnyPgColumn => users.id),
  amUserId: uuid("am_user_id").references((): AnyPgColumn => users.id),
  active: boolean("active").notNull().default(true),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const userBranches = pgTable(
  "user_branches",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.branchId] })],
);

export const taxonomyUnits = pgTable("taxonomy_units", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  position: integer("position").notNull().default(0),
  active: boolean("active").notNull().default(true),
});

/** level 1 domain · 2 category · 3 treatment · 4 sub-treatment. */
export const taxonomyNodes = pgTable(
  "taxonomy_nodes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    parentId: uuid("parent_id").references((): AnyPgColumn => taxonomyNodes.id, {
      onDelete: "cascade",
    }),
    level: smallint("level").notNull(),
    label: text("label").notNull(),
    position: integer("position").notNull().default(0),
    active: boolean("active").notNull().default(true),
  },
  (t) => [index("taxonomy_parent_idx").on(t.parentId)],
);

export const patients = pgTable(
  "patients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    phone: text("phone"),
    mrNumber: text("mr_number"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("patients_name_idx").on(t.name)],
);

export const complaints = pgTable(
  "complaints",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seq: serial("seq").notNull(),
    code: text("code").unique(),
    source: sourceEnum("source").notNull(),
    category: categoryEnum("category").notNull(),
    severity: severityEnum("severity").notNull(),
    priority: priorityEnum("priority").notNull(),
    summary: text("summary").notNull(),
    /** TipTap document (JSON). Rendered by a whitelist renderer, never as raw HTML. */
    chronology: jsonb("chronology"),
    chronologyText: text("chronology_text").notNull().default(""),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    treatmentDate: date("treatment_date"),
    /** 0 received · 1 acknowledged · 2 investigating · 3 solution sent · 4 waiting to close */
    stage: smallint("stage").notNull().default(0),
    status: statusEnum("status").notNull().default("open"),
    ownerId: uuid("owner_id").references(() => users.id),
    createdById: uuid("created_by_id")
      .notNull()
      .references(() => users.id),
    solutionDueAt: ts("solution_due_at").notNull(),
    resolveDueAt: ts("resolve_due_at").notNull(),
    solutionSentAt: ts("solution_sent_at"),
    closedAt: ts("closed_at"),
    /** "Call back today before 17:00" promised to the patient while logging. */
    callbackDueAt: ts("callback_due_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("complaints_status_idx").on(t.status),
    index("complaints_branch_idx").on(t.branchId),
    index("complaints_created_idx").on(t.createdAt),
  ],
);

export const complaintMembers = pgTable(
  "complaint_members",
  {
    complaintId: uuid("complaint_id")
      .notNull()
      .references(() => complaints.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    auto: boolean("auto").notNull().default(false),
    /** Called out but has not joined yet. */
    pending: boolean("pending").notNull().default(false),
    /** Came in through a call out (for the "Called out to me" tab). */
    calledOut: boolean("called_out").notNull().default(false),
    note: text("note"),
    addedById: uuid("added_by_id").references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.complaintId, t.userId] }),
    index("complaint_members_user_idx").on(t.userId),
  ],
);

export const complaintPosts = pgTable(
  "complaint_posts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    complaintId: uuid("complaint_id")
      .notNull()
      .references(() => complaints.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id),
    kind: postKindEnum("kind").notNull().default("post"),
    body: text("body").notNull(),
    tag: postTagEnum("tag"),
    replyToId: uuid("reply_to_id").references((): AnyPgColumn => complaintPosts.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("complaint_posts_complaint_idx").on(t.complaintId, t.createdAt)],
);

export const stageLog = pgTable(
  "complaint_stage_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    complaintId: uuid("complaint_id")
      .notNull()
      .references(() => complaints.id, { onDelete: "cascade" }),
    stage: smallint("stage").notNull(),
    byUserId: uuid("by_user_id").references(() => users.id),
    /** Who contacted the patient at this step. */
    contactedById: uuid("contacted_by_id").references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("stage_log_complaint_idx").on(t.complaintId)],
);

export const completions = pgTable("complaint_completions", {
  complaintId: uuid("complaint_id")
    .primaryKey()
    .references(() => complaints.id, { onDelete: "cascade" }),
  classification: text("classification").notNull(),
  paymentMethod: text("payment_method").notNull(),
  patientType: text("patient_type").notNull(),
  patientResponse: text("patient_response").notNull(),
  unitId: uuid("unit_id").references(() => taxonomyUnits.id),
  doctorName: text("doctor_name"),
  domainId: uuid("domain_id").references(() => taxonomyNodes.id),
  categoryId: uuid("category_id").references(() => taxonomyNodes.id),
  treatmentId: uuid("treatment_id").references(() => taxonomyNodes.id),
  subTreatmentId: uuid("sub_treatment_id").references(() => taxonomyNodes.id),
  hasInformedConsent: boolean("has_informed_consent").notNull().default(false),
  hasInformedOption: boolean("has_informed_option").notNull().default(false),
  chronologyText: text("chronology_text").notNull(),
  solutionType: text("solution_type").notNull(),
  solutionDate: date("solution_date").notNull(),
  solutionText: text("solution_text").notNull(),
  rootCauseCategory: text("root_cause_category"),
  rootCause: text("root_cause"),
  scoreCompleteness: smallint("score_completeness").notNull(),
  scoreSolution: smallint("score_solution").notNull(),
  scoreResolved: smallint("score_resolved").notNull(),
  scoreFeedback: smallint("score_feedback").notNull(),
  scoreTotal: smallint("score_total").notNull(),
  completedById: uuid("completed_by_id")
    .notNull()
    .references(() => users.id),
  completedAt: ts("completed_at").notNull().defaultNow(),
});

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    complaintId: uuid("complaint_id").references(() => complaints.id, { onDelete: "cascade" }),
    kind: notifKindEnum("kind").notNull(),
    actorId: uuid("actor_id").references(() => users.id),
    note: text("note"),
    readAt: ts("read_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("notifications_user_idx").on(t.userId, t.createdAt)],
);

export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id),
    action: text("action").notNull(),
    entity: text("entity").notNull(),
    entityId: text("entity_id"),
    detail: jsonb("detail"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("audit_created_idx").on(t.createdAt)],
);

/* ---------- relations (for db.query.*) ---------- */

export const usersRelations = relations(users, ({ one, many }) => ({
  role: one(roles, { fields: [users.roleId], references: [roles.id] }),
  area: one(areas, { fields: [users.areaId], references: [areas.id] }),
  branches: many(userBranches),
}));

export const userBranchesRelations = relations(userBranches, ({ one }) => ({
  user: one(users, { fields: [userBranches.userId], references: [users.id] }),
  branch: one(branches, { fields: [userBranches.branchId], references: [branches.id] }),
}));

export const branchesRelations = relations(branches, ({ one }) => ({
  area: one(areas, { fields: [branches.areaId], references: [areas.id] }),
  pic: one(users, { fields: [branches.picUserId], references: [users.id], relationName: "pic" }),
  spv: one(users, { fields: [branches.spvUserId], references: [users.id], relationName: "spv" }),
  am: one(users, { fields: [branches.amUserId], references: [users.id], relationName: "am" }),
}));

export const complaintsRelations = relations(complaints, ({ one, many }) => ({
  patient: one(patients, { fields: [complaints.patientId], references: [patients.id] }),
  branch: one(branches, { fields: [complaints.branchId], references: [branches.id] }),
  owner: one(users, { fields: [complaints.ownerId], references: [users.id], relationName: "owner" }),
  createdBy: one(users, {
    fields: [complaints.createdById],
    references: [users.id],
    relationName: "creator",
  }),
  members: many(complaintMembers),
  posts: many(complaintPosts),
  attachments: many(attachments),
  compensations: many(compensations),
  stageLog: many(stageLog),
  completion: one(completions, {
    fields: [complaints.id],
    references: [completions.complaintId],
  }),
}));

export const complaintMembersRelations = relations(complaintMembers, ({ one }) => ({
  complaint: one(complaints, {
    fields: [complaintMembers.complaintId],
    references: [complaints.id],
  }),
  user: one(users, { fields: [complaintMembers.userId], references: [users.id], relationName: "memberUser" }),
  addedBy: one(users, { fields: [complaintMembers.addedById], references: [users.id], relationName: "memberAddedBy" }),
}));

export const complaintPostsRelations = relations(complaintPosts, ({ one, many }) => ({
  boosts: many(postBoosts),
  attachments: many(attachments),
  complaint: one(complaints, {
    fields: [complaintPosts.complaintId],
    references: [complaints.id],
  }),
  author: one(users, { fields: [complaintPosts.authorId], references: [users.id] }),
}));

export const stageLogRelations = relations(stageLog, ({ one }) => ({
  complaint: one(complaints, { fields: [stageLog.complaintId], references: [complaints.id] }),
  by: one(users, { fields: [stageLog.byUserId], references: [users.id], relationName: "stageBy" }),
  contact: one(users, { fields: [stageLog.contactedById], references: [users.id], relationName: "stageContact" }),
}));

export const completionsRelations = relations(completions, ({ one }) => ({
  complaint: one(complaints, {
    fields: [completions.complaintId],
    references: [complaints.id],
  }),
}));

export const notificationsRelations = relations(notifications, ({ one }) => ({
  complaint: one(complaints, {
    fields: [notifications.complaintId],
    references: [complaints.id],
  }),
  actor: one(users, { fields: [notifications.actorId], references: [users.id] }),
}));

/** "+1" on a post. */
export const postBoosts = pgTable(
  "post_boosts",
  {
    postId: uuid("post_id")
      .notNull()
      .references(() => complaintPosts.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.postId, t.userId] })],
);

/**
 * Uploaded files. Stored in Postgres so the app needs no extra storage service; files are small
 * (max. 4 MB, the Vercel request limit). Uploaded first, then linked to a complaint and/or post.
 */
export const attachments = pgTable(
  "attachments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    complaintId: uuid("complaint_id").references(() => complaints.id, { onDelete: "cascade" }),
    postId: uuid("post_id").references(() => complaintPosts.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    data: bytea("data").notNull(),
    uploadedById: uuid("uploaded_by_id")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("attachments_complaint_idx").on(t.complaintId), index("attachments_post_idx").on(t.postId)],
);

/** Refund / deposit or voucher request: staff → approval → Finance (refund) or Marketing (voucher). */
export const compensations = pgTable(
  "compensations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    complaintId: uuid("complaint_id")
      .notNull()
      .references(() => complaints.id, { onDelete: "cascade" }),
    type: compTypeEnum("type").notNull(),
    invoiceNo: text("invoice_no"),
    refundAmount: integer("refund_amount").notNull().default(0),
    depositAmount: integer("deposit_amount").notNull().default(0),
    voucherType: text("voucher_type"),
    voucherValue: integer("voucher_value").notNull().default(0),
    validUntil: date("valid_until"),
    reason: text("reason").notNull(),
    total: integer("total").notNull(),
    approver: approverEnum("approver").notNull(),
    status: compStatusEnum("status").notNull().default("pending"),
    requestedById: uuid("requested_by_id")
      .notNull()
      .references(() => users.id),
    decidedById: uuid("decided_by_id").references(() => users.id),
    decidedAt: ts("decided_at"),
    decisionNote: text("decision_note"),
    handledById: uuid("handled_by_id").references(() => users.id),
    doneAt: ts("done_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("compensations_complaint_idx").on(t.complaintId), index("compensations_status_idx").on(t.status)],
);

export const postBoostsRelations = relations(postBoosts, ({ one }) => ({
  post: one(complaintPosts, { fields: [postBoosts.postId], references: [complaintPosts.id] }),
  user: one(users, { fields: [postBoosts.userId], references: [users.id] }),
}));

export const attachmentsRelations = relations(attachments, ({ one }) => ({
  complaint: one(complaints, { fields: [attachments.complaintId], references: [complaints.id] }),
  post: one(complaintPosts, { fields: [attachments.postId], references: [complaintPosts.id] }),
}));

export const compensationsRelations = relations(compensations, ({ one }) => ({
  complaint: one(complaints, { fields: [compensations.complaintId], references: [complaints.id] }),
  requestedBy: one(users, { fields: [compensations.requestedById], references: [users.id], relationName: "compRequester" }),
  decidedBy: one(users, { fields: [compensations.decidedById], references: [users.id], relationName: "compDecider" }),
  handledBy: one(users, { fields: [compensations.handledById], references: [users.id], relationName: "compHandler" }),
}));
