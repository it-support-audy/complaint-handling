import "./env";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";

/**
 * npm run db:admin: creates one Admin IT user, or resets the password of an existing user, on Neon.
 * Asks for everything, so no secret ends up in a file or the shell history. An empty database gets
 * the master data too (same as db:seed). Never falls back to the local database unless --local is given.
 */
const local = process.argv.includes("--local");
const input = process.stdin;
let buffered = "";
let ended = false;
let wake: (() => void) | null = null;

function openInput() {
  input.setEncoding("utf8");
  if (input.isTTY) input.setRawMode(true);
  input.on("data", (d) => {
    buffered += d;
    wake?.();
  });
  input.on("end", () => {
    ended = true;
    wake?.();
  });
}

/** Reads one line; hidden input shows * for each character. */
async function ask(label: string, hidden = false) {
  process.stdout.write(`${label}: `);
  let line = "";
  for (;;) {
    while (!buffered) {
      if (ended) throw new Error("Dibatalkan.");
      await new Promise<void>((r) => (wake = r));
    }
    const ch = buffered[0];
    buffered = buffered.slice(1);
    if (ch === "\u0003") throw new Error("Dibatalkan.");
    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && buffered[0] === "\n") buffered = buffered.slice(1);
      process.stdout.write("\n");
      return line.trim();
    }
    if (ch === "\b" || ch === "\u007f") {
      if (line) process.stdout.write("\b \b");
      line = line.slice(0, -1);
    } else if (ch >= " ") {
      line += ch;
      process.stdout.write(hidden ? "*" : ch);
    }
  }
}

async function askUntil(label: string, hidden: boolean, check: (v: string) => string | null) {
  for (;;) {
    const v = await ask(label, hidden);
    const problem = check(v);
    if (!problem) return v;
    console.log(`  ${problem}`);
  }
}

const findUrl = (v: string) => v.match(/postgres(?:ql)?:\/\/[^\s'"]+/)?.[0] ?? "";

async function main() {
  openInput();
  if (local) {
    delete process.env.DATABASE_URL;
    console.log("Database: lokal (PGlite)");
  } else {
    console.log("Ketik atau tempel jawaban setelah titik dua, lalu Enter. Untuk menempel: klik kanan.\n");
    const raw = await askUntil("1. Connection string Neon (postgresql://...)", true, (v) => {
      const url = findUrl(v);
      if (!url) return "Harus berisi alamat yang diawali postgresql://. Salin dari Neon, tombol Connect.";
      if (url.includes("***")) return "Kata sandinya masih tersamar (***). Klik Show password di Neon, lalu salin lagi.";
      return URL.canParse(url) ? null : "Alamat tidak valid.";
    });
    process.env.DATABASE_URL = findUrl(raw);
    console.log(`   Database: ${new URL(process.env.DATABASE_URL).hostname}`);
  }

  const { db, schema } = await import("./index");
  const { users, roles, auditLog, loginAttempts } = schema;
  const roleRows = await db.select({ id: roles.id, key: roles.key }).from(roles);

  const email = (await askUntil("2. Email admin", false, (v) => (/^[^\s@:]+@[^\s@:]+\.[^\s@:]+$/.test(v) ? null : "Email tidak valid."))).toLowerCase();
  const [existing] = await db.select({ id: users.id, name: users.name }).from(users).where(eq(users.email, email));
  if (existing) {
    const yes = await ask(`   ${existing.name} sudah terdaftar. Reset kata sandinya dan jadikan Admin IT aktif? (y/t)`);
    if (yes.toLowerCase() !== "y") throw new Error("Dibatalkan, tidak ada yang diubah.");
  }
  let password = "";
  for (;;) {
    password = await askUntil("3. Kata sandi (minimal 8 karakter)", true, (v) => (v.length < 8 ? "Minimal 8 karakter." : v.length > 200 ? "Terlalu panjang." : null));
    if ((await ask("4. Ulangi kata sandi", true)) === password) break;
    console.log("  Tidak sama, coba lagi.");
  }

  if (!roleRows.length) {
    process.env.SEED_ADMIN_EMAIL = email;
    process.env.SEED_PASSWORD = password;
    await import("./seed"); // creates the master data and this admin, then exits
    return;
  }
  const role = roleRows.find((r) => r.key === "it");
  if (!role) throw new Error("Role Admin IT tidak ditemukan di database.");

  const passwordHash = await bcrypt.hash(password, 10);
  await db.transaction(async (tx) => {
    const [user] = existing
      ? await tx.update(users).set({ passwordHash, roleId: role.id, active: true }).where(eq(users.id, existing.id)).returning({ id: users.id })
      : await tx.insert(users).values({ name: "Admin IT", email, passwordHash, roleId: role.id, team: "management" }).returning({ id: users.id });
    await tx.delete(loginAttempts).where(eq(loginAttempts.key, `email:${email}`));
    await tx.insert(auditLog).values({ userId: user.id, action: existing ? "reset_password_cli" : "create_admin_cli", entity: "user", entityId: user.id });
  });
  console.log(`\nBerhasil: ${email} ${existing ? "sudah direset" : "dibuat"} sebagai Admin IT. Silakan login.`);
  process.exit(0);
}

main().catch((e) => {
  console.error(`\nGagal: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
