import {
  pgTable,
  pgEnum,
  uuid,
  text,
  boolean,
  timestamp,
  integer,
  smallint,
  real,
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
export const sourceEnum = pgEnum("complaint_source", ["pr", "gr", "ots", "email", "sosmed", "survey", "other", "audy"]);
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
  "report",
  "sla",
  "ping",
]);
export const kbCategoryEnum = pgEnum("kb_category", ["sop", "tpl", "script", "policy", "file"]);
/** Reviews that cannot be matched to a patient: not yet reported / reported / no owner. */
export const unidStatusEnum = pgEnum("review_unid_status", ["not", "rep", "noowner"]);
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
  /** Numeric Google Chat user ID, used to @mention the person when a ping goes to Google Chat. */
  gchatUserId: text("gchat_user_id"),
  roleId: uuid("role_id")
    .notNull()
    .references(() => roles.id),
  team: teamEnum("team").notNull().default("branch"),
  areaId: uuid("area_id").references(() => areas.id),
  active: boolean("active").notNull().default(true),
  /** On leave up to and including this date (day-off warnings). */
  leaveUntil: date("leave_until"),
  /** Weekly days off, 0 = Monday … 6 = Sunday. */
  weeklyOff: jsonb("weekly_off").$type<number[]>().notNull().default([]),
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
  /** Clinic class shown in survey recaps (Luxury, Premiere, New 2025 …). */
  tier: text("tier"),
  /** Monthly target of patients filling the survey link (Raport Clinic). */
  surveyTarget: integer("survey_target").notNull().default(0),
  /** Google Maps link of the branch profile. */
  mapsUrl: text("maps_url"),
  /** Total reviews shown on the Google Business Profile (all time), and when it was last updated. */
  gbpReviewCount: integer("gbp_review_count"),
  gbpRating: real("gbp_rating"),
  gbpUpdatedAt: ts("gbp_updated_at"),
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
    /** Not identified yet (anonymous reviewer / survey respondent); cleared via "Identify patient". */
    unidentified: boolean("unidentified").notNull().default(false),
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
    /** 0 received · 1 acknowledged · 2 investigating · 3 closed (set on completion) */
    stage: smallint("stage").notNull().default(0),
    status: statusEnum("status").notNull().default("open"),
    ownerId: uuid("owner_id").references(() => users.id),
    createdById: uuid("created_by_id")
      .notNull()
      .references(() => users.id),
    resolveDueAt: ts("resolve_due_at").notNull(),
    closedAt: ts("closed_at"),
    /** Older cases: "call back today before 17:00" promised while logging (drives the cbLate reminder). */
    callbackDueAt: ts("callback_due_at"),
    /** Call-back promise to the patient, free text, entered while logging. */
    callbackNote: text("callback_note"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("complaints_status_idx").on(t.status),
    index("complaints_branch_idx").on(t.branchId),
    index("complaints_created_idx").on(t.createdAt),
    index("complaints_patient_idx").on(t.patientId),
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
    /** Formatted body (TipTap JSON, sanitised); `body` keeps the plain text for search, mentions and AI. */
    doc: jsonb("doc"),
    tag: postTagEnum("tag"),
    replyToId: uuid("reply_to_id").references((): AnyPgColumn => complaintPosts.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    /** Last time the author edited the post (each edit is also in the audit log). */
    editedAt: ts("edited_at"),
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
  specialist: text("specialist"),
  /** Value of the complained transaction (Rp). */
  transactionValue: integer("transaction_value"),
  /** Taxonomy (unit, domain, category) checked by Tim Patrel. */
  verifiedById: uuid("verified_by_id").references(() => users.id),
  verifiedAt: ts("verified_at"),
  scoreCompleteness: smallint("score_completeness").notNull(),
  /** Speed of giving the solution to the patient (40). */
  scoreSolution: smallint("score_solution").notNull().default(0),
  scoreResolved: smallint("score_resolved").notNull(),
  scoreFeedback: smallint("score_feedback").notNull(),
  scoreTotal: smallint("score_total").notNull(),
  /** Set when Head of Patrel changed the score by hand. */
  scoreEditedById: uuid("score_edited_by_id").references(() => users.id),
  scoreEditedAt: ts("score_edited_at"),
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
  (t) => [index("audit_created_idx").on(t.createdAt), index("audit_entity_idx").on(t.entityId)],
);

/** Failed sign-ins per key ("email:…" / "ip:…") for login rate limiting. */
export const loginAttempts = pgTable("login_attempts", {
  key: text("key").primaryKey(),
  failures: integer("failures").notNull().default(0),
  windowStart: ts("window_start").notNull().defaultNow(),
  lockedUntil: ts("locked_until"),
});

export type CaseSummary = { overview: string; timeline: string[]; status: string; nextSteps: string[]; risks: string[] };

/** Latest AI summary of a case (patient details are masked before they are sent). */
export const caseSummaries = pgTable("case_summaries", {
  complaintId: uuid("complaint_id")
    .primaryKey()
    .references(() => complaints.id, { onDelete: "cascade" }),
  content: jsonb("content").$type<CaseSummary>().notNull(),
  model: text("model").notNull(),
  postCount: integer("post_count").notNull(),
  generatedById: uuid("generated_by_id").references(() => users.id),
  generatedAt: ts("generated_at").notNull().defaultNow(),
});

/** SLA reminders already sent, so the scheduled job notifies once per case and kind. */
export const slaReminders = pgTable(
  "sla_reminders",
  {
    complaintId: uuid("complaint_id")
      .notNull()
      .references(() => complaints.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    sentAt: ts("sent_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.complaintId, t.kind] })],
);

/**
 * Tickets sent by another system through POST /api/tickets/intake (Audy AI Medical).
 * One row per Idempotency-Key: a retry with the same key gets the same ticket number back,
 * also after the case was deleted (complaint_id then becomes null, ticket_no stays).
 */
export const intakeRequests = pgTable(
  "intake_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    /** Sending system, e.g. "audy-ai-medical". */
    system: text("system").notNull(),
    /** The sender's own ID (Audy: visit ID), used to ask the branch for the patient's details. */
    reference: text("reference").notNull(),
    complaintId: uuid("complaint_id").references(() => complaints.id, { onDelete: "set null" }),
    ticketNo: text("ticket_no").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("intake_complaint_idx").on(t.complaintId), index("intake_reference_idx").on(t.reference)],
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
    /** Reaction emoji; one row per person per emoji. */
    emoji: text("emoji").notNull().default("👍"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.postId, t.userId, t.emoji] })],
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
    /** The file itself; null once it is in Google Drive. Every row has data or a driveId. */
    data: bytea("data"),
    driveId: text("drive_id"),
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
    /** The approver the requester picked; null on requests made before approvers were picked by hand. */
    approverUserId: uuid("approver_user_id").references(() => users.id),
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
  approverUser: one(users, { fields: [compensations.approverUserId], references: [users.id], relationName: "compApprover" }),
}));

/** Date ranges a user is away (leave, sick, public holiday). */
export const userLeaves = pgTable(
  "user_leaves",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    fromDate: date("from_date").notNull(),
    toDate: date("to_date").notNull(),
    reason: text("reason").notNull(),
  },
  (t) => [index("user_leaves_user_idx").on(t.userId)],
);

/** One imported file of monthly patient-survey answers. */
export const surveyBatches = pgTable("survey_batches", {
  id: uuid("id").primaryKey().defaultRandom(),
  month: text("month").notNull(),
  fileName: text("file_name").notNull(),
  rowCount: integer("row_count").notNull(),
  importedById: uuid("imported_by_id")
    .notNull()
    .references(() => users.id),
  importedAt: ts("imported_at").notNull().defaultNow(),
});

export const surveyResponses = pgTable(
  "survey_responses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => surveyBatches.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    /** YYYY-MM the answer counts for. */
    month: text("month").notNull(),
    submittedAt: ts("submitted_at").notNull(),
    doctorName: text("doctor_name"),
    specialist: text("specialist"),
    /** Score 1–5 per survey unit (RCP, Dokter Gigi, …). */
    scores: jsonb("scores").$type<Record<string, number>>().notNull(),
    /** 0–10 "would you recommend the clinic". */
    recommend: smallint("recommend"),
    awareness: text("awareness"),
    comment: text("comment"),
    respondentName: text("respondent_name"),
    respondentPhone: text("respondent_phone"),
    tag: text("tag"),
    /** What the appreciation / input is about (Keramahan, Fasilitas, …). */
    aspect: text("aspect"),
    mentionedName: text("mentioned_name"),
    complaintId: uuid("complaint_id").references(() => complaints.id, { onDelete: "set null" }),
    /** Fingerprint of the source row when synced from Google Sheets, so a re-sync adds only new rows. */
    sourceKey: text("source_key").unique(),
  },
  (t) => [index("survey_responses_month_idx").on(t.month, t.branchId)],
);

export const googleReviews = pgTable(
  "google_reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Review id from the import file, to skip duplicates. */
    externalId: text("external_id").unique(),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    author: text("author").notNull(),
    rating: smallint("rating").notNull(),
    text: text("text").notNull().default(""),
    reviewedAt: ts("reviewed_at").notNull(),
    reply: text("reply"),
    repliedAt: ts("replied_at"),
    /** Who wrote the reply in the app; null = it was read from Google or a CSV file. */
    repliedById: uuid("replied_by_id").references(() => users.id),
    /** Where a reply stands at Google: "sent", "pending" (being reviewed) or "rejected" (not shown). See replyState. */
    replyState: text("reply_state"),
    ackRcp: text("ack_rcp"),
    ackMention: text("ack_mention"),
    /** Who the mentioned name is: clinic staff or a doctor. */
    ackRole: text("ack_role"),
    ackById: uuid("ack_by_id").references(() => users.id),
    ackAt: ts("ack_at"),
    appreciation: boolean("appreciation").notNull().default(false),
    unidentified: boolean("unidentified").notNull().default(false),
    unidStatus: unidStatusEnum("unid_status").notNull().default("not"),
    complaintId: uuid("complaint_id").references(() => complaints.id, { onDelete: "set null" }),
    /** Business Profile location this review was synced from ("locations/123"); null = imported or typed in. */
    gbpLocation: text("gbp_location"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("google_reviews_branch_idx").on(t.branchId, t.reviewedAt)],
);

/** Business Profile locations the connected Google account manages, and the branch each one belongs to. */
export const gbpLocations = pgTable("gbp_locations", {
  /** Google's resource name: "locations/123". */
  name: text("name").primaryKey(),
  /** Account it was listed under ("accounts/456"); the reviews API needs both. */
  account: text("account").notNull(),
  title: text("title").notNull(),
  address: text("address"),
  storeCode: text("store_code"),
  mapsUrl: text("maps_url"),
  /** Unique: one location per branch. Null = not matched yet, so its reviews are not synced. */
  branchId: uuid("branch_id")
    .unique()
    .references(() => branches.id, { onDelete: "set null" }),
  /** Set by an admin (also when set to "no branch"), so automatic matching leaves it alone. */
  manual: boolean("manual").notNull().default(false),
  /** First full read is done; later syncs only re-read recent reviews. */
  backfilledAt: ts("backfilled_at"),
  syncedAt: ts("synced_at"),
  /** A sync is working on this location right now (so two syncs never read the same one). */
  claimedAt: ts("claimed_at"),
  lastError: text("last_error"),
});

export const kbArticles = pgTable("kb_articles", {
  id: uuid("id").primaryKey().defaultRandom(),
  category: kbCategoryEnum("category").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  /** Shared file link (category "file"). */
  link: text("link"),
  /** Shown on the message board at the top of the knowledge base. */
  pinned: boolean("pinned").notNull().default(false),
  createdById: uuid("created_by_id")
    .notNull()
    .references(() => users.id),
  updatedById: uuid("updated_by_id").references(() => users.id),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/** Monthly pricing-SOP violations per doctor (Patrel's Performance → Insight). */
export const sopViolations = pgTable("sop_violations", {
  id: uuid("id").primaryKey().defaultRandom(),
  month: text("month").notNull(),
  branchId: uuid("branch_id")
    .notNull()
    .references(() => branches.id),
  doctorName: text("doctor_name").notNull(),
  kind: smallint("kind").notNull(),
  amount: integer("amount").notNull().default(0),
  createdById: uuid("created_by_id")
    .notNull()
    .references(() => users.id),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Patients who responded per branch and month, typed or imported by Patrel for the Raport Clinic. */
export const raportInputs = pgTable(
  "raport_inputs",
  {
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    month: text("month").notNull(),
    /** Not used any more: positive respondents are now patients − complaints. Kept for the old numbers. */
    positive: integer("positive"),
    /** Patients who responded; null = the survey answers of the month. */
    total: integer("total"),
    updatedById: uuid("updated_by_id").references(() => users.id),
  },
  (t) => [primaryKey({ columns: [t.branchId, t.month] })],
);

/** SPV notes per Patrel member and month. */
export const perfNotes = pgTable(
  "perf_notes",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    month: text("month").notNull(),
    note: text("note").notNull(),
    updatedById: uuid("updated_by_id").references(() => users.id),
  },
  (t) => [primaryKey({ columns: [t.userId, t.month] })],
);

/**
 * Survey samples per Patrel member per day (daily report). `sent` = the sample of that day; the
 * "dikirim" figure is its month-to-date total. `filled` is no longer used (patients who filled the
 * link come from survey_responses).
 */
export const surveySamples = pgTable(
  "survey_samples",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    filled: integer("filled").notNull().default(0),
    sent: integer("sent").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day] })],
);
