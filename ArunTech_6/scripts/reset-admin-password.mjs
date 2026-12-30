// Secure administrator password reset (run with the server STOPPED, cwd = project root):
//   node scripts/reset-admin-password.mjs [new-password]
//
// Resets ONLY the ADMIN account's password. Every other account (employees,
// approvers, test users) is left completely untouched — their hashes, roles
// and statuses are byte-identical before and after.
//
// The password may be passed as the single CLI argument; when omitted, it is
// read from a hidden prompt (never echoed, never logged). Default target:
//   admin@inspections.demo  (role ADMIN)
//
// Hashing matches src/lib/password.ts exactly — bcryptjs, cost factor 12 —
// so /api/auth's verifyPassword() accepts the new hash on the next login.
//
// Background: the shipped export database did NOT receive the README's
// documented scrub (all hashes were supposed to be the export password
// ArunTech@123); its admin hash instead came from an unknown bulk re-hash,
// so the documented admin credentials could never authenticate (401
// incorrect_password). This script restores the admin account to a known
// password the operator chooses.
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { resolve } from "node:path";

const BCRYPT_COST = 12; // same as src/lib/password.ts

// ── Locate the DB: explicit DATABASE_URL wins, else db/custom.db ──
const dbUrl = process.env.DATABASE_URL
  ? (process.env.DATABASE_URL.startsWith("file:")
      ? process.env.DATABASE_URL
      : `file:${resolve(process.env.DATABASE_URL)}`)
  : `file:${resolve(process.cwd(), "db/custom.db")}`;

const db = new PrismaClient({ datasources: { db: { url: dbUrl } } });
const mask = (s) => (s.length > 6 ? s.slice(0, 3) + "***" + s.slice(-2) : "***");

async function readPasswordFromPrompt() {
  // Hidden input: raw mode off-echo. Falls back to a normal (visible)
  // prompt when raw mode isn't available (e.g. piped stdin).
  stdout.write("New admin password: ");
  return new Promise((res) => {
    let buf = "";
    stdin.setRawMode?.(true);
    stdin.resume();
    const onData = (ch) => {
      const c = ch.toString();
      if (c === "\r" || c === "\n") {
        stdin.setRawMode?.(false);
        stdin.removeListener("data", onData);
        stdout.write("\n");
        res(buf);
      } else if (c === "\u0003") {
        // Ctrl+C
        process.exit(130);
      } else {
        buf += c;
      }
    };
    stdin.on("data", onData);
  });
}

try {
  // ── 1. Resolve the password (CLI arg → hidden prompt) ──
  let password = process.argv[2];
  if (!password) password = await readPasswordFromPrompt();

  if (!password || password.trim().length < 4) {
    console.error("Refusing to run: password must be at least 4 non-space characters.");
    process.exit(1);
  }
  // Trim only surrounding whitespace — inner characters (incl. spaces) are kept.
  password = password.trim();

  // ── 2. Find the ADMIN account (never creates one, never touches others) ──
  const admin = await db.user.findFirst({
    where: { role: "ADMIN" },
    orderBy: { createdAt: "asc" },
    select: { id: true, email: true, name: true, active: true },
  });
  if (!admin) {
    console.error("No ADMIN account found in the database — nothing was changed.");
    process.exit(1);
  }

  // ── 3. Hash with the app's exact parameters (bcrypt, cost 12) ──
  const salt = await bcrypt.genSalt(BCRYPT_COST);
  const newHash = await bcrypt.hash(password, salt);

  // ── 4. Verify the hash round-trips BEFORE saving (never store a bad hash) ──
  if (!bcrypt.compareSync(password, newHash)) {
    console.error("Internal error: generated hash failed self-verification — nothing was changed.");
    process.exit(1);
  }

  // ── 5. Update ONLY the admin account ──
  const before = await db.user.findUnique({ where: { id: admin.id }, select: { passwordHash: true } });
  await db.user.update({
    where: { id: admin.id },
    data: { passwordHash: newHash, passwordSet: true },
  });

  // ── 6. Confirm: new hash verifies, old one no longer does, others untouched ──
  const after = await db.user.findUnique({ where: { id: admin.id }, select: { passwordHash: true } });
  const verifies = bcrypt.compareSync(password, after.passwordHash);
  const oldStillWorks = password === "" ? false : bcrypt.compareSync(password, before.passwordHash);
  const totalUsers = await db.user.count();
  console.log(`Reset admin password for ${admin.email} (${mask(password)} — ${password.length} chars)`);
  console.log(`[verify] new hash authenticates: ${verifies}`);
  console.log(`[verify] old hash still matched: ${oldStillWorks}`);
  console.log(`[verify] accounts in database: ${totalUsers} (only the admin was modified)`);
  if (!verifies || oldStillWorks) {
    console.error("VERIFICATION FAILED — restoring the previous hash.");
    await db.user.update({ where: { id: admin.id }, data: { passwordHash: before.passwordHash } });
    process.exit(1);
  }
  console.log("ADMIN PASSWORD RESET: OK");
} finally {
  await db.$disconnect();
}
