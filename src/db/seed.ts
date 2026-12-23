import "./env";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { db, schema } from "./index";
import { DEFAULT_ROLES } from "../lib/rbac";
import { createComplaintRecord } from "../server/complaint-service";
import { SOLUTION_DAYS, addDays, handlingScore, jakartaDay, type Category, type Priority, type Severity, type Source } from "../lib/domain";
import { monthKey, shiftMonth } from "../lib/period";
import { SURVEY_UNITS } from "../lib/survey";

const {
  areas,
  roles,
  users,
  branches,
  userBranches,
  taxonomyUnits,
  taxonomyNodes,
  complaints,
  complaintPosts,
  complaintMembers,
  stageLog,
  compensations,
  notifications,
  completions,
  surveyBatches,
  surveyResponses,
  googleReviews,
  kbArticles,
  sopViolations,
  surveySamples,
  userLeaves,
  appSettings,
} = schema;

const demo = process.argv.includes("--demo");
// Demo users all share SEED_PASSWORD: never create them in a real (Neon) database by accident.
if (demo && process.env.DATABASE_URL && process.env.ALLOW_DEMO_SEED !== "1") {
  console.error("Refusing --demo on DATABASE_URL (demo users share one password). Set ALLOW_DEMO_SEED=1 for a staging database.");
  process.exit(1);
}

const AREAS = [
  "Bandung",
  "Bekasi",
  "Bintaro - Tangsel",
  "Bogor",
  "CKR-KRW - Jawa Bali",
  "Depok - Ps Minggu",
  "Jakarta Barat",
  "Jakarta Pusat",
  "Jakarta Timur",
  "Jaksel - Cinere",
  "PIK - Muara Karang",
  "Serpong BSD - Alsut",
  "Sunter - Gading - HI",
  "Tangerang - Karawaci",
];
/** Code, name, city, area, clinic class. Same list as drizzle/0013_branches_master.sql. */
const BRANCHES: [string, string, string, string, string][] = [
  ["PBB", "Pondok Bambu", "", "Jakarta Timur", "Luxury"],
  ["KMG", "Kemang", "Jakarta Selatan", "Jaksel - Cinere", "Luxury"],
  ["DPK", "Depok", "Depok", "Depok - Ps Minggu", "Luxury"],
  ["CPT", "Cipete", "", "Jaksel - Cinere", "Luxury"],
  ["GRV", "Greenville", "", "Jakarta Barat", "Luxury"],
  ["MOI", "MOI Kelapa Gading", "", "Sunter - Gading - HI", "Premiere"],
  ["BKS", "Bekasi", "Bekasi", "Bekasi", "Luxury"],
  ["PIK", "Pantai Indah Kapuk", "", "PIK - Muara Karang", "Premiere"],
  ["BTR", "Bintaro", "", "Bintaro - Tangsel", "Luxury"],
  ["BGR", "Bogor", "", "Bogor", "Luxury"],
  ["KNG", "Kuningan", "", "Jaksel - Cinere", "Premiere"],
  ["BSD", "BSD", "Tangerang Selatan", "Serpong BSD - Alsut", "Luxury"],
  ["BDG", "Bandung", "Bandung", "Bandung", "Luxury"],
  ["SNT", "Sunter", "", "Sunter - Gading - HI", "Premiere"],
  ["GSP", "Gading Serpong", "", "Serpong BSD - Alsut", "Luxury"],
  ["CBR", "Cibubur", "", "Jakarta Timur", "Luxury"],
  ["BST", "Bandung Setrasari", "", "Bandung", "Premiere"],
  ["HRI", "Harapan Indah", "", "Sunter - Gading - HI", "Premiere"],
  ["CNR", "Cinere", "Depok", "Jaksel - Cinere", "Luxury"],
  ["SBY", "Surabaya", "Surabaya", "CKR-KRW - Jawa Bali", "Premiere"],
  ["KGB", "Kelapa Gading Boulevard", "", "Sunter - Gading - HI", "Premiere"],
  ["CKR", "Cikarang", "Bekasi", "CKR-KRW - Jawa Bali", "Premiere"],
  ["SMG", "Semarang", "Semarang", "CKR-KRW - Jawa Bali", "Premiere"],
  ["GWS", "Grand Wisata", "", "Bekasi", "Premiere"],
  ["BGB", "Bogor Baru", "", "Bogor", "Premiere"],
  ["TGC", "Tangerang City", "Tangerang", "Tangerang - Karawaci", "Premiere"],
  ["RWM", "Rawamangun", "", "Jakarta Timur", "Premiere"],
  ["TPL", "Taman Palem", "Jakarta Barat", "Jakarta Barat", "Premiere"],
  ["KRG", "Karawang", "Karawang", "CKR-KRW - Jawa Bali", "New 2024"],
  ["CPU", "Ciputat", "", "Bintaro - Tangsel", "New 2024"],
  ["SHS", "Shila Sawangan", "", "Depok - Ps Minggu", "Premiere"],
  ["CWG", "Cawang", "", "Jakarta Timur", "New 2024"],
  ["TMI", "Pondok Gede (Taman Mini)", "Jakarta Timur", "Jakarta Timur", "New 2024"],
  ["PPG", "Puri Pesanggrahan", "", "Jakarta Barat", "Premiere"],
  ["CLD", "Ciledug", "", "Bintaro - Tangsel", "New 2024"],
  ["JGK", "Jagakarsa", "", "Jaksel - Cinere", "New 2024"],
  ["BLI", "Bali", "", "CKR-KRW - Jawa Bali", "Premiere"],
  ["GLK", "Green Lake", "", "Jakarta Barat", "New 2024"],
  ["BMK", "Bandung Mekarwangi", "", "Bandung", "New 2024"],
  ["BKT", "Bekasi Timur", "", "Bekasi", "New 2024"],
  ["KRW", "Karawaci", "Tangerang", "Tangerang - Karawaci", "New 2024"],
  ["MRK", "Muara Karang", "", "PIK - Muara Karang", "New 2025"],
  ["TBT", "Tebet", "Jakarta Selatan", "Jaksel - Cinere", "New 2025"],
  ["GDC", "Depok Lama GDC", "", "Depok - Ps Minggu", "New 2025"],
  ["FXS", "FX Sudirman", "", "Jaksel - Cinere", "New 2025"],
  ["JOG", "Jogja Kaliurang", "", "CKR-KRW - Jawa Bali", "New 2025"],
  ["BGT", "Bogor Tajur", "", "Bogor", "New 2025"],
  ["PIK2", "Pantai Indah Kapuk 2", "", "PIK - Muara Karang", "New 2025"],
  ["CBN", "Cibinong", "", "Bogor", "New 2025"],
  ["BT9", "Bintaro Sektor 9", "", "Bintaro - Tangsel", "New 2025"],
  ["SBM", "Surabaya Merr", "", "CKR-KRW - Jawa Bali", "New 2025"],
  ["RWB", "Rawa Buntu", "", "Serpong BSD - Alsut", "New 2025"],
  ["ALS", "Alam Sutera", "", "Serpong BSD - Alsut", "New 2025"],
  ["GNB", "Gunung Batu", "", "Bogor", "New 2025"],
  ["GJM", "Gajah Mada", "Jakarta Pusat", "Jakarta Barat", "New 2025"],
  ["CTG", "Citra Garden", "", "Jakarta Barat", "New 2025"],
  ["CKP", "Citra Raya Cikupa", "", "Tangerang - Karawaci", "New 2025"],
  ["SLO", "Solo", "", "CKR-KRW - Jawa Bali", "New 2025"],
  ["MLG", "Malang", "", "CKR-KRW - Jawa Bali", "New 2025"],
  ["PLM", "Palmerah", "", "Jakarta Barat", "New 2025"],
  ["SMB", "Summarecon Bekasi", "", "Bekasi", "New 2025"],
  ["CRB", "Cirebon", "", "CKR-KRW - Jawa Bali", "New 2025"],
  ["PSM", "Pasar Minggu", "", "Depok - Ps Minggu", "New 2026"],
  ["API", "Arteri Pondok Indah", "", "Jaksel - Cinere", "New 2026"],
  ["KBS", "The Grove Kebon Sirih", "Jakarta Pusat", "Jakarta Pusat", "New 2026"],
  ["KTW", "Kota Wisata", "", "Bekasi", "New 2026"],
  ["AGR", "Agora Mall", "", "Jakarta Pusat", "New 2026"],
  ["KBP", "Bandung KBP", "", "Bandung", "New 2026"],
  ["SPM", "Sawangan Pancoran Mas", "", "Depok - Ps Minggu", "New 2026"],
  ["BKB", "Bekasi Kota Bintang", "", "Bekasi", "New 2026"],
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
    .values(BRANCHES.map(([code, name, city, area, tier]) => ({ code, name, city: city || null, areaId: areaId(area), tier })))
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
    ["Septi Rahayu", "septi", "am", "management", [], "Bekasi"],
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
    ["Refund deposit terlambat", "Nadia K.", "Bekasi", "sosmed", "ops", "hard", "high", 1, 2, "dewi", ["rudi"]],
    ["Antre 2 jam tanpa info", "Nadia F.", "Gajah Mada", "ots", "ops", "hard", "high", 7, 2, "theola", []],
    ["Aligner tertukar antar pasien", "Rudi H.", "Depok", "ots", "clinical", "special", "critical", 6, 2, "annisa", ["septi"]],
    ["Review bintang 1: dokter terlambat", "Doni A.", "The Grove Kebon Sirih", "gr", "ops", "hard", "medium", 4, 1, "annisa", []],
    ["Implant goyang 2 bulan pasca-pasang", "Linda W.", "Semarang", "pr", "clinical", "special", "critical", 4, 2, "annisa", []],
    ["Nyeri setelah tambal gigi", "Gilang R.", "BSD", "pr", "clinical", "hard", "high", 12, 2, "theola", ["septi"]],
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
      await db.update(complaints).set({ stage, updatedAt: at(stage) }).where(eq(complaints.id, id));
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

  await seedPhase2(u, ids, branchId);
  console.log(`Seeded ${DEMO_USERS.length} demo users and ${CASES.length} demo complaints.`);
  process.exit(0);
}

/** Demo data for survey, Google Reviews, raport, performance, knowledge base and profile. */
async function seedPhase2(u: Record<string, string>, ids: Record<string, string>, branchId: (name: string) => string) {
  // Deterministic pseudo-random numbers so every reseed looks the same.
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
  const now = Date.now();
  const thisMonth = monthKey();
  const lastMonth = shiftMonth(thisMonth, -1);

  const TIERS: Record<string, [string, number]> = {
    Kemang: ["Luxury", 9],
    BSD: ["Luxury", 6],
    Tebet: ["Premiere", 7],
    Bekasi: ["Premiere", 8],
    Surabaya: ["Premiere", 8],
    Depok: ["New 2025", 6],
    Bandung: ["New 2024", 6],
    "The Grove Kebon Sirih": ["Premiere", 8],
  };
  for (const [name, [tier, target]] of Object.entries(TIERS)) {
    await db
      .update(branches)
      .set({ tier, surveyTarget: target, mapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`Audy Dental ${name}`)}` })
      .where(eq(branches.id, branchId(name)));
  }

  // Close three cases with a full completion (history, insight, raport, performance).
  const unitRows = await db.select().from(taxonomyUnits);
  const nodes = await db.select().from(taxonomyNodes);
  const node = (label: string, parentId?: string) => nodes.find((n) => n.label === label && (parentId === undefined || n.parentId === parentId));
  // summary, doctor, specialist, closed by, transaction, root-cause category, root cause, unit, domain › category › treatment
  const CLOSE: [string, string, string, string, number, string, string, string, string[]][] = [
    ["Nyeri setelah tambal gigi", "drg. Arif W.", "GP", "theola", 450_000, "clinical", "Oklusi belum dicek sebelum pasien pulang.", "Dokter Gigi", ["Clinical", "Treatment Result", "Penambalan Permanen"]],
    ["Aligner tertukar antar pasien", "drg. Bima S., Sp.Ort", "Sp.Ort", "annisa", 12_500_000, "process", "Label aligner tidak dicek ulang saat serah terima lab.", "Dokter Gigi", ["Clinical", "Treatment Result", "Braces"]],
    ["Tagihan deposit dobel", "", "", "dewi", 1_500_000, "system", "EDC diulang tanpa cek status transaksi pertama.", "Resepsionis (RCP)", ["Management", "Finance and Billing"]],
  ];
  for (const [summary, doctor, spec, by, trx, cause, root, unitName, path] of CLOSE) {
    const id = ids[summary];
    const unit = unitRows.find((x) => x.name === unitName);
    const domain = node(path[0]);
    const cat = domain ? node(path[1], domain.id) : undefined;
    const treat = cat && path[2] ? node(path[2], cat.id) : undefined;
    const [c] = await db.select().from(complaints).where(eq(complaints.id, id));
    const closedAt = new Date(Math.min(now - 3_600_000, c.createdAt.getTime() + 2 * 86_400_000));
    await db.update(complaints).set({ status: "closed", stage: 3, closedAt }).where(eq(complaints.id, id));
    const sc = handlingScore({
      hasChronology: true,
      hasSolution: true,
      solutionOnTime: new Date(`${jakartaDay(closedAt)}T00:00:00+07:00`).getTime() <= addDays(c.createdAt, SOLUTION_DAYS[c.severity]).getTime(),
      resolvedOnTime: closedAt.getTime() <= c.resolveDueAt.getTime(),
      positiveResponse: !summary.startsWith("Tagihan"),
    });
    await db.insert(completions).values({
      complaintId: id,
      classification: c.severity === "special" ? "Special Case" : c.severity === "hard" ? "Hard" : "Mild",
      paymentMethod: "non_insurance",
      patientType: "old",
      patientResponse: summary.startsWith("Tagihan") ? "neg" : "pos",
      unitId: unit?.id,
      doctorName: doctor || null,
      specialist: spec || null,
      transactionValue: trx,
      domainId: domain?.id,
      categoryId: cat?.id,
      treatmentId: treat?.id,
      hasInformedConsent: true,
      hasInformedOption: true,
      chronologyText: `Kronologi\n${summary}.\nSubjective: pasien mengeluh.\nObjective: dicek tim cabang.\nAssessment: ${root}`,
      solutionType: "apology",
      solutionDate: jakartaDay(closedAt),
      solutionText: "Pasien dihubungi, diberi penjelasan dan tindak lanjut sudah disepakati.",
      rootCauseCategory: cause,
      rootCause: root,
      scoreCompleteness: sc.completeness,
      scoreSolution: sc.solution,
      scoreResolved: sc.resolved,
      scoreFeedback: sc.feedback,
      scoreTotal: sc.total,
      completedById: u[by],
      completedAt: closedAt,
      // One case still waits for SPV Patrel, so the queue is not empty.
      ...(summary.startsWith("Tagihan") ? {} : { verifiedById: u.annisa, verifiedAt: closedAt }),
    });
  }

  // Survey answers for this month and last month.
  const DOCTORS: [string, string][] = [
    ["drg. Arif W.", "GP"],
    ["drg. Bima S., Sp.Ort", "Sp.Ort"],
    ["drg. Laras K., Sp.KGA", "Sp.KGA"],
    ["drg. Nadia Putri", "GP"],
    ["drg. Raka P., Sp.Pros", "Sp.Pros"],
  ];
  const AWARE = ["Instagram", "Google Maps", "Teman / keluarga", "TikTok", "Website"];
  const PRAISE: [string, string, string][] = [
    ["aprDoctor", "Dokternya sabar sekali menjelaskan pilihan perawatan.", "drg. Arif W."],
    ["aprRcp", "Resepsionis ramah dan cepat.", "Salsa (RCP)"],
    ["aprNurse", "Perawat sangat telaten.", "Mita (Perawat)"],
    ["aprClinic", "Klinik bersih dan nyaman.", ""],
  ];
  const INPUT: [string, string][] = [
    ["mskFacility", "Parkir sempit, mohon ditambah."],
    ["mskRcp", "Antrean di registrasi agak lama."],
    ["mskDoctor", "Dokter datang terlambat dari jadwal."],
  ];
  for (const month of [lastMonth, thisMonth]) {
    const [batch] = await db.insert(surveyBatches).values({ month, fileName: `survei-${month}.csv`, rowCount: 0, importedById: u.annisa }).returning();
    const rows: (typeof surveyResponses.$inferInsert)[] = [];
    for (const [name, [tier]] of Object.entries(TIERS)) {
      const n = 4 + Math.floor(rnd() * 6);
      for (let i = 0; i < n; i++) {
        const low = rnd() < 0.12;
        const scores: Record<string, number> = {};
        for (const unitKey of SURVEY_UNITS) {
          if ((unitKey === "appointment" || unitKey === "payment") && tier !== "Luxury") continue;
          scores[unitKey] = low && rnd() < 0.4 ? pick([2, 3]) : pick([4, 5, 5, 5, 5]);
        }
        const [doctor, spec] = pick(DOCTORS);
        const r = rnd();
        const praise = r < 0.25 ? pick(PRAISE) : null;
        const input = !praise && (low || r < 0.4) ? pick(INPUT) : null;
        const day = month === thisMonth ? Math.max(1, Math.min(Number(jakartaDay().slice(8)), 1 + Math.floor(rnd() * 28))) : 1 + Math.floor(rnd() * 28);
        rows.push({
          batchId: batch.id,
          branchId: branchId(name),
          month,
          submittedAt: new Date(`${month}-${String(day).padStart(2, "0")}T${String(9 + Math.floor(rnd() * 9)).padStart(2, "0")}:15:00+07:00`),
          doctorName: doctor,
          specialist: spec,
          scores,
          recommend: low ? pick([3, 5, 6]) : pick([8, 9, 9, 10, 10]),
          awareness: pick(AWARE),
          comment: praise?.[1] ?? input?.[1] ?? null,
          respondentName: `Pasien ${name} ${i + 1}`,
          respondentPhone: `0812-0000-${String(1000 + rows.length).slice(-4)}`,
          tag: praise?.[0] ?? (input && month === lastMonth ? input[0] : null),
          mentionedName: praise?.[2] || null,
        });
      }
    }
    await db.insert(surveyResponses).values(rows);
    await db.update(surveyBatches).set({ rowCount: rows.length }).where(eq(surveyBatches.id, batch.id));
  }

  // Google Reviews.
  const REVIEWS: [string, number, string, string, number, string?][] = [
    ["The Grove Kebon Sirih", 1, "Doni A.", "Dokter datang terlambat 40 menit, tidak ada informasi dari resepsionis.", 2],
    ["Bandung", 2, "Rina S.", "Parkir sempit dan satpam kurang membantu. Perawatannya oke.", 3],
    ["Kemang", 5, "Bagus P.", "Dokter sabar menjelaskan pilihan perawatan behel anak saya. Klinik bersih.", 4, "Terima kasih Bapak Bagus, sampai jumpa di kontrol berikutnya!"],
    ["Tebet", 3, "Maya L.", "Hasil scaling bagus, tapi antrean cukup lama padahal sudah booking.", 4],
    ["BSD", 4, "Fikri H.", "Pelayanan ramah, harga sesuai penjelasan di awal.", 5, "Terima kasih Kak Fikri atas ulasannya!"],
    ["Bekasi", 1, "Ayu K.", "Ditagih dua kali waktu bayar pakai kartu, refund lama.", 6],
    ["Surabaya", 5, "Sarah W.", "Implant saya hasilnya natural, dokternya teliti. Recommended!", 7],
    ["Depok", 2, "Hendra G.", "Jadwal kontrol dipindah tanpa konfirmasi.", 8],
    ["Tebet", 5, "Putri A.", "", 8],
    ["Bekasi", 3, "Wawan S.", "", 9],
    ["Kemang", 5, "Laras M.", "Drg. Arif sangat teliti, anak saya tidak takut lagi ke dokter gigi.", 10],
    ["Kemang", 4, "Yoga P.", "Tempatnya nyaman, resepsionis Salsa ramah.", 11],
    ["BSD", 5, "Ningsih", "Pelayanan cepat.", 12],
    ["Surabaya", 4, "Agus T.", "", 13],
  ];
  for (const [i, [branch, rating, author, text, daysAgo, reply]] of REVIEWS.entries()) {
    const at = new Date(now - daysAgo * 86_400_000);
    await db.insert(googleReviews).values({
      externalId: `demo-${i}`,
      branchId: branchId(branch),
      author,
      rating,
      text,
      reviewedAt: at,
      reply: reply ?? null,
      repliedAt: reply ? new Date(at.getTime() + 3_600_000) : null,
      appreciation: rating === 5 && text.length > 0,
      unidentified: author === "Rina S." || author === "Hendra G." || author === "Wawan S.",
      unidStatus: author === "Wawan S." ? "rep" : "not",
      ackRcp: author === "Fikri H." || author === "Yoga P." ? "Salsa" : null,
      ackMention: author === "Fikri H." ? "drg. Arif W." : author === "Yoga P." ? "Salsa (RCP)" : null,
      ackById: author === "Fikri H." || author === "Yoga P." ? u.dewi : null,
      ackAt: author === "Fikri H." || author === "Yoga P." ? at : null,
      complaintId: author === "Doni A." ? ids["Review bintang 1: dokter terlambat"] : null,
    });
  }

  // Knowledge base.
  const KB: ["sop" | "tpl" | "script" | "policy" | "file", string, string, boolean, string?][] = [
    [
      "sop",
      "Format input data komplain",
      "Setiap komplain wajib berisi:\n1. Sumber dan cabang\n2. Pasien (terdaftar atau baru) dan no. HP\n3. Kronologi format SOAP\n4. Jenis (Klinis / Operasional) dan tingkat kasus\n5. Lampiran bila ada (foto, struk)\n\nUnit, domain, dan kategori diverifikasi Tim Patrel saat kasus ditutup.",
      true,
    ],
    [
      "policy",
      "SLA dan penilaian handling complaint",
      "SLA penyelesaian: Mild 7 hari · Hard 30 hari · Special Case 365 hari\n\nSkor handling: kelengkapan 30 · selesai tepat waktu 60 · feedback pasien 10.",
      false,
    ],
    ["tpl", "Balasan Google Review negatif", "Halo [NAMA], terima kasih atas masukannya dan mohon maaf atas pengalaman Anda di [CABANG]. Tim Patient Relation kami akan menghubungi Anda maks. 1 hari.", false],
    ["script", "Skrip telepon: pasien marah", "1. Biarkan pasien selesai bicara.\n2. Minta maaf atas pengalamannya.\n3. Konfirmasi nama, no. HP, dan cabang.\n4. Sampaikan siapa yang akan menelepon balik dan kapan.\n5. Masih sakit atau bengkak? Tawarkan kunjungan darurat.", false],
    ["policy", "Kebijakan refund deposit", "Tagihan dobel direfund maks. 3 hari kerja setelah disetujui Finance. PR mengonfirmasi ke pasien via WhatsApp setelah transfer selesai.", false],
    ["file", "Rekap PSI", "Indeks kepuasan pasien bulanan per cabang.", false, "https://docs.google.com/spreadsheets/"],
  ];
  for (const [category, title, body, pinned, link] of KB) {
    await db.insert(kbArticles).values({ category, title, body, pinned, link: link ?? null, createdById: u.annisa });
  }

  // Pricing SOP violations, survey samples, leave and emergency contact.
  await db.insert(sopViolations).values([
    { month: thisMonth, branchId: branchId("Kemang"), doctorName: "drg. Bima S., Sp.Ort", kind: 0, amount: 750_000, createdById: u.annisa },
    { month: thisMonth, branchId: branchId("Bekasi"), doctorName: "drg. Nadia Putri", kind: 1, amount: 300_000, createdById: u.annisa },
    { month: lastMonth, branchId: branchId("Kemang"), doctorName: "drg. Bima S., Sp.Ort", kind: 2, amount: 1_200_000, createdById: u.annisa },
    { month: lastMonth, branchId: branchId("BSD"), doctorName: "drg. Arif W.", kind: 0, amount: 400_000, createdById: u.annisa },
  ]);
  const today = jakartaDay();
  const yesterday = jakartaDay(new Date(now - 86_400_000));
  for (const [slug, filled, sent] of [
    ["theola", 41, 380],
    ["dewi", 35, 362],
    ["annisa", 12, 120],
  ] as const) {
    await db.insert(surveySamples).values([
      { userId: u[slug], day: today, filled, sent },
      { userId: u[slug], day: yesterday, filled: filled - 6, sent: sent - 30 },
    ]);
  }
  await db.update(users).set({ weeklyOff: [3] }).where(eq(users.id, u.dio));
  await db.insert(userLeaves).values({ userId: u.hana, fromDate: jakartaDay(new Date(now + 3 * 86_400_000)), toDate: jakartaDay(new Date(now + 4 * 86_400_000)), reason: "annual" });
  await db.insert(appSettings).values({ key: "patrelEmergency", value: { name: "Annisa", wa: "+62 812-0000-0000" } }).onConflictDoNothing();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
