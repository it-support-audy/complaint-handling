import "./env";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { db, schema } from "./index";
import { DEFAULT_ROLES } from "../lib/rbac";
import { createComplaintRecord } from "../server/complaint-service";
import type { Category, Priority, Severity, Source } from "../lib/domain";

const { areas, roles, users, branches, userBranches, taxonomyUnits, taxonomyNodes, complaints, complaintPosts, complaintMembers, stageLog, compensations, notifications } = schema;

const demo = process.argv.includes("--demo");

const AREAS = ["Jakarta", "Bodetabek", "Jawa Barat", "Jawa Tengah & Timur"];
const BRANCHES: [string, string, string, string][] = [
  ["BKS", "Bekasi", "Bekasi", "Bodetabek"],
  ["BSD", "BSD", "Tangerang Selatan", "Bodetabek"],
  ["BDG", "Bandung Gatsu", "Bandung", "Jawa Barat"],
  ["CKR", "Cikarang", "Bekasi", "Bodetabek"],
  ["CNR", "Cinere", "Depok", "Bodetabek"],
  ["DPK", "Depok", "Depok", "Bodetabek"],
  ["GJM", "Gajah Mada", "Jakarta Pusat", "Jakarta"],
  ["KRW", "Karawaci", "Tangerang", "Bodetabek"],
  ["KRG", "Karawang", "Karawang", "Jawa Barat"],
  ["KBS", "Kebon Sirih", "Jakarta Pusat", "Jakarta"],
  ["KMG", "Kemang", "Jakarta Selatan", "Jakarta"],
  ["SMG", "Semarang", "Semarang", "Jawa Tengah & Timur"],
  ["SBY", "Surabaya", "Surabaya", "Jawa Tengah & Timur"],
  ["TMI", "Taman Mini", "Jakarta Timur", "Jakarta"],
  ["TPL", "Taman Palem", "Jakarta Barat", "Jakarta"],
  ["TGC", "Tangerang City", "Tangerang", "Bodetabek"],
  ["TBT", "Tebet", "Jakarta Selatan", "Jakarta"],
];
const UNITS = [
  "Dokter Gigi", "Resepsionis (RCP)", "Perawat Gigi (PG)", "Facility Care (FC)", "Security",
  "Dental Acquisition Team (DAT)", "Marketing", "General Support (GS)", "Patient Relation", "Management",
  "Supervisor Cabang (SPV)", "Eksternal",
];
type Tree = [string, Tree[]?];
const TREATMENTS: Tree[] = [
  ["Scaling", [["sakit/perdarahan"], ["kurang bersih"]]],
  ["Penambalan Permanen", [["sakit/ngilu/bengkak"], ["lepas"], ["bentuk/warna"], ["kasar/tajam/ganjal"]]],
  ["Penambalan Sementara", [["sakit/ngilu/bengkak"], ["lepas"]]],
  ["PSA", [["sakit/bengkak"], ["lepas"]]],
  ["Pencabutan (termasuk OD)"],
  ["Audy Kids"],
  ["Braces", [["progress perawatan"], ["bracket lepas"], ["kawat menusuk"]]],
  ["Implant", [["failed implant"], ["sakit/ngilu/bengkak"]]],
  ["Prosto & Estetik"],
  ["Surgery and Sophisticated Treatment"],
];
const TAXONOMY: Tree[] = [
  ["Clinical", [["Quality of Care"], ["Treatment Result", TREATMENTS]]],
  ["Management", [
    ["Bureaucracy"], ["Environment and Facilities"], ["Safety and Security"], ["Finance and Billing"],
    ["Staffing and Resources"], ["Access and Appointment"], ["Waiting Time"],
  ]],
  ["Relationship", [["Information"], ["Staff Attitudes"], ["Patient Rights Violation"]]],
];

async function insertTree(nodes: Tree[], parentId: string | null, level: number) {
  for (let i = 0; i < nodes.length; i++) {
    const [label, kids] = nodes[i];
    const [row] = await db.insert(taxonomyNodes).values({ parentId, level, label, position: i }).returning({ id: taxonomyNodes.id });
    if (kids) await insertTree(kids, row.id, level + 1);
  }
}

async function main() {
  const adminEmail = process.env.SEED_ADMIN_EMAIL ?? "admin@complainthub.test";
  const password = process.env.SEED_PASSWORD;
  if (!password) throw new Error("Set SEED_PASSWORD in .env.local before seeding.");
  const hash = await bcrypt.hash(password, 10);

  if ((await db.select({ id: roles.id }).from(roles).limit(1)).length) {
    console.log("Database already seeded — nothing to do.");
    process.exit(0);
  }

  const areaRows = await db.insert(areas).values(AREAS.map((name) => ({ name }))).returning();
  const areaId = (name: string) => areaRows.find((a) => a.name === name)!.id;

  const roleRows = await db.insert(roles).values(DEFAULT_ROLES.map((r) => ({ ...r, isSystem: !!r.isSystem, seesAllOpen: !!r.seesAllOpen, dataView: r.dataView ?? {} }))).returning();
  const roleId = (key: string) => roleRows.find((r) => r.key === key)!.id;

  const branchRows = await db
    .insert(branches)
    .values(BRANCHES.map(([code, name, city, area]) => ({ code, name, city, areaId: areaId(area) })))
    .returning();
  const branchId = (name: string) => branchRows.find((b) => b.name === name)!.id;

  await db.insert(schema.appSettings).values({ key: "openOnlyAssigned", value: true });
  await db.insert(taxonomyUnits).values(UNITS.map((name, position) => ({ name, position })));
  await insertTree(TAXONOMY, null, 1);

  const [admin] = await db
    .insert(users)
    .values({ name: "Admin IT", email: adminEmail, passwordHash: hash, roleId: roleId("it"), team: "management" })
    .returning();
  console.log(`Seeded master data and admin user ${adminEmail}.`);

  if (!demo) process.exit(0);

  // --- demo users and complaints (names from the prototype) ---
  type U = [string, string, string, "patrel" | "branch" | "management", string[], string?];
  const DEMO_USERS: U[] = [
    ["Annisa", "annisa", "spvp", "patrel", []],
    ["Theola Yohanes", "theola", "patrel", "patrel", []],
    ["Dewi Anggraini", "dewi", "patrel", "patrel", []],
    ["Sari Puspita", "sari", "pic", "patrel", ["Bekasi", "Cikarang"]],
    ["Septi Rahayu", "septi", "am", "management", [], "Bodetabek"],
    ["Dio Saputra", "dio", "spv", "branch", ["Kemang"]],
    ["Hana Pratiwi", "hana", "spv", "branch", ["Tebet"]],
    ["drg. Nadia Putri", "nadia", "clinic", "branch", ["Bekasi"]],
    ["Rina Marlina", "rina", "rcp", "branch", ["Bekasi"]],
    ["Rudi Firmansyah", "rudi", "fin", "management", []],
    ["Maya Kusuma", "maya", "mkt", "management", []],
    ["Bayu Pratama", "bayu", "head", "patrel", []],
    ["Hartono", "hartono", "mgmt", "management", []],
  ];
  const u: Record<string, string> = { admin: admin.id };
  for (const [name, slug, role, team, brs, area] of DEMO_USERS) {
    const [row] = await db
      .insert(users)
      .values({ name, email: `${slug}@complainthub.test`, passwordHash: hash, roleId: roleId(role), team, areaId: area ? areaId(area) : null })
      .returning();
    u[slug] = row.id;
    if (brs.length) await db.insert(userBranches).values(brs.map((b) => ({ userId: row.id, branchId: branchId(b) })));
  }
  // Theola is on leave for a few days (day-off warnings).
  await db.update(users).set({ leaveUntil: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10) }).where(eq(users.id, u.theola));
  await db.update(branches).set({ picUserId: u.sari, amUserId: u.septi }).where(eq(branches.id, branchId("Bekasi")));
  await db.update(branches).set({ spvUserId: u.dio }).where(eq(branches.id, branchId("Kemang")));
  await db.update(branches).set({ spvUserId: u.hana }).where(eq(branches.id, branchId("Tebet")));

  type C = [string, string, string, Source, Category, Severity, Priority, number, number, string, string[]];
  // summary, patient, branch, source, category, severity, priority, daysAgo, stage, creator, extra members
  const CASES: C[] = [
    ["Obat pasca-cabut tidak dijelaskan", "Bpk. Hendra W.", "Bekasi", "pr", "clinical", "special", "critical", 8, 2, "rina", ["nadia", "septi"]],
    ["Tagihan deposit dobel", "Ibu R. Sari", "Tebet", "pr", "ops", "hard", "high", 2, 2, "dewi", ["rudi", "hana"]],
    ["Respons kasar di registrasi", "Anisa L.", "Kemang", "email", "ops", "mild", "medium", 1, 1, "theola", ["dio"]],
    ["Menunggu dokter 3 jam", "Andre Putra", "BSD", "sosmed", "ops", "mild", "medium", 0, 0, "theola", []],
    ["Resep belum siap", "Ibu M. Tan", "Taman Palem", "pr", "clinical", "mild", "low", 0, 1, "dewi", []],
    ["Refund deposit terlambat", "Nadia K.", "Bekasi", "sosmed", "ops", "hard", "high", 1, 3, "dewi", ["rudi"]],
    ["Antre 2 jam tanpa info", "Nadia F.", "Gajah Mada", "ots", "ops", "hard", "high", 7, 2, "theola", []],
    ["Aligner tertukar antar pasien", "Rudi H.", "Depok", "ots", "clinical", "special", "critical", 6, 3, "annisa", ["septi"]],
    ["Review bintang 1: dokter terlambat", "Doni A.", "Kebon Sirih", "gr", "ops", "hard", "medium", 4, 1, "annisa", []],
    ["Implant goyang 2 bulan pasca-pasang", "Linda W.", "Semarang", "pr", "clinical", "special", "critical", 4, 2, "annisa", []],
    ["Nyeri setelah tambal gigi", "Gilang R.", "BSD", "pr", "clinical", "hard", "high", 12, 3, "theola", ["septi"]],
    ["Biaya tidak sesuai estimasi", "Putri H.", "Cinere", "ots", "ops", "mild", "low", 3, 0, "theola", []],
  ];
  const now = Date.now();
  const ids: Record<string, string> = {};
  const branchSide = new Set(["dio", "hana", "nadia", "rina"]);
  for (const [summary, patient, branch, source, category, severity, priority, daysAgo, stage, creator, extra] of CASES) {
    const createdAt = new Date(now - daysAgo * 86_400_000 - 3 * 3_600_000);
    const text = `Kronologi\n${summary}. Pasien menghubungi klinik dan meminta tindak lanjut.`;
    const { id } = await createComplaintRecord({
      source, category, severity, priority, summary,
      chronology: null,
      chronologyText: text,
      branchId: branchId(branch),
      treatmentDate: new Date(createdAt.getTime() - 86_400_000).toISOString().slice(0, 10),
      patient: { name: patient, phone: null, mrNumber: null },
      extraMemberIds: extra.map((s) => u[s]),
      createdById: u[creator],
      createdAt,
    });
    ids[summary] = id;
    if (stage > 0) {
      const at = (s: number) => new Date(createdAt.getTime() + s * 2 * 3_600_000);
      await db.update(complaints).set({ stage, solutionSentAt: stage >= 3 ? at(3) : null, updatedAt: at(stage) }).where(eq(complaints.id, id));
      await db.insert(stageLog).values(Array.from({ length: stage }, (_, i) => ({ complaintId: id, stage: i + 1, byUserId: u.annisa, contactedById: u.annisa, createdAt: at(i + 1) })));
      await db.insert(complaintPosts).values({ complaintId: id, authorId: u.annisa, body: "Sudah kami terima, sedang dicek dengan tim cabang.", createdAt: at(1) });
      // Branch-side posts, so First Reply Time has samples in both directions.
      if (branchSide.has(creator)) {
        await db.insert(complaintPosts).values({ complaintId: id, authorId: u[creator], body: "Pasien datang langsung ke cabang, mohon arahan.", createdAt: new Date(createdAt.getTime() + 20 * 60_000) });
      }
      const branchMember = extra.find((x) => branchSide.has(x));
      if (branchMember) {
        await db.insert(complaintPosts).values({ complaintId: id, authorId: u[branchMember], body: "Baik, kami cek rekam medis dan kabari hari ini.", createdAt: new Date(at(1).getTime() + 75 * 60_000) });
      }
    }
  }
  // A refund waiting for the Area Manager (Bekasi → Septi).
  const refundCase = ids["Refund deposit terlambat"];
  await db.insert(compensations).values({
    complaintId: refundCase,
    type: "refund",
    invoiceNo: "INV-BKS-24-0912",
    refundAmount: 750_000,
    depositAmount: 0,
    reason: "Deposit sudah dibayar dua kali, pasien minta dikembalikan.",
    total: 750_000,
    approver: "area",
    requestedById: u.dewi,
  });
  await db.insert(complaintMembers).values({ complaintId: refundCase, userId: u.septi, addedById: u.dewi }).onConflictDoNothing();
  await db.insert(notifications).values({ userId: u.septi, complaintId: refundCase, kind: "approval", actorId: u.dewi, note: "Deposit sudah dibayar dua kali" });
  await db.insert(complaintPosts).values({ complaintId: refundCase, authorId: u.dewi, kind: "system", body: "comp:requested|refund|750000" });

  console.log(`Seeded ${DEMO_USERS.length} demo users and ${CASES.length} demo complaints.`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
