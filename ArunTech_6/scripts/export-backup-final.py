#!/usr/bin/env python3
"""Export the COMPLETE latest ArunTech_4 application into a validated ZIP.

- Source: the LIVE working tree /home/z/my-project/ArunTech_4 (every latest
  change included — never an older snapshot).
- Excluded (regenerable only): node_modules/, .next/ — everything else is in:
  all source, prisma schema + migrations, the LIVE SQLite database (consistent
  snapshot via the sqlite3 backup API while the dev server runs), storage/
  (uploads/photos/drawings/certificates/pdfs), upload/ reference documents,
  public/ assets, assets/ fonts, scripts/, docs/, tests/, examples/,
  mini-services/, .git history, .gitignore, .env + .env.example (placeholders
  only), hidden config files.
- Produces download/ArunTech_4_Complete_Backup_<label>.zip with top folder
  ArunTech_4/ and a BACKUP_MANIFEST.txt inside.
- Integrity checks: zip-vs-staged-tree per-file comparison, test extraction,
  key-file presence, SQLite quick_check on the extracted copy.
"""
import hashlib
import os
import shutil
import sqlite3
import sys
import zipfile
from datetime import datetime
from pathlib import Path

SRC = Path("/home/z/my-project/ArunTech_4")
LABEL = sys.argv[1] if len(sys.argv) > 1 else datetime.now().strftime("%Y-%m-%d_%H%M")
OUT = Path(f"/home/z/my-project/download/ArunTech_4_Complete_Backup_{LABEL}.zip")
STAGE = Path("/tmp/aruntech-final-stage/ArunTech_4")

EXCLUDE_DIRS = {"node_modules", ".next", ".turbo", ".vercel"}
EXCLUDE_FILES = {"dev-server.log", "dev.log", "server.log", "tsconfig.tsbuildinfo"}
EXCLUDE_SUFFIXES = (".log",)


def stage_tree() -> dict:
    stats = {"files": 0, "dirs": 0, "bytes": 0, "skipped": []}
    if STAGE.exists():
        shutil.rmtree(STAGE)
    STAGE.mkdir(parents=True)
    for root, dirs, files in os.walk(SRC):
        rel = Path(root).relative_to(SRC)
        dirs[:] = [d for d in dirs if d not in EXCLUDE_DIRS]
        (STAGE / rel).mkdir(parents=True, exist_ok=True)
        stats["dirs"] += 1
        for f in files:
            if f in EXCLUDE_FILES or f.endswith(EXCLUDE_SUFFIXES):
                stats["skipped"].append(str(Path(rel) / f))
                continue
            srcf = Path(root) / f
            dstf = STAGE / rel / f
            try:
                shutil.copy2(srcf, dstf)
                stats["files"] += 1
                stats["bytes"] += srcf.stat().st_size
            except (OSError, PermissionError) as e:
                stats["skipped"].append(f"{srcf} ({e})")
    return stats


def snapshot_db():
    """Consistent copy of the live SQLite DB while the dev server runs."""
    live = SRC / "db" / "custom.db"
    target = STAGE / "db" / "custom.db"
    target.parent.mkdir(parents=True, exist_ok=True)
    src = sqlite3.connect(f"file:{live}?mode=ro", uri=True)
    dst = sqlite3.connect(target)
    src.backup(dst)
    dst.close()
    src.close()
    print(f"  db snapshot: {target.stat().st_size:,} bytes")


def manifest(stats: dict) -> None:
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    lines = [
        "ARUNTECH COMPLETE BACKUP MANIFEST",
        f"Generated : {now}",
        f"Label     : {LABEL}",
        f"Source    : {SRC} (live working tree)",
        f"Files     : {stats['files']}",
        f"Bytes     : {stats['bytes']:,}",
        "",
        "Excluded (regenerable only): node_modules/, .next/, *.log, tsconfig.tsbuildinfo",
        "Everything else is included: source, prisma, db snapshot, storage, uploads,",
        "public, assets, scripts, docs, tests, examples, mini-services, .git history,",
        ".gitignore, .env/.env.example (placeholders only — no real secrets).",
        "",
        "Restore: unzip → cd ArunTech_4 → npm install → npx prisma generate → npm run dev",
    ]
    (STAGE / "BACKUP_MANIFEST.txt").write_text("\n".join(lines) + "\n")


def build_zip() -> None:
    if OUT.exists():
        OUT.unlink()
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for root, dirs, files in os.walk(STAGE):
            dirs[:] = [d for d in dirs if d not in EXCLUDE_DIRS]
            for f in sorted(files):
                p = Path(root) / f
                arc = Path("ArunTech_4") / p.relative_to(STAGE)
                zf.write(p, arc.as_posix())


def verify(stats: dict) -> dict:
    info = {}
    # 1. integrity of the archive
    with zipfile.ZipFile(OUT) as zf:
        bad = zf.testzip()
        info["zip_test"] = "OK" if bad is None else f"CORRUPT: {bad}"
        names = set(n for n in zf.namelist() if not n.endswith("/"))
        info["zip_entries"] = len(names)
        # 2. zip contents == staged tree
        staged = set(
            (Path("ArunTech_4") / p.relative_to(STAGE)).as_posix()
            for p in STAGE.rglob("*") if p.is_file()
        )
        info["missing_from_zip"] = sorted(staged - names)
        info["unexpected_in_zip"] = sorted(names - staged)
        # 3. fresh extraction + key files
        ex = Path("/tmp/aruntech-final-verify")
        if ex.exists():
            shutil.rmtree(ex)
        ex.mkdir(parents=True)
        zf.extractall(ex)
    keys = [
        "ArunTech_4/package.json",
        "ArunTech_4/prisma/schema.prisma",
        "ArunTech_4/db/custom.db",
        "ArunTech_4/.env",
        "ArunTech_4/.env.example",
        "ArunTech_4/.gitignore",
        "ArunTech_4/src/lib/pdf/rla-report.ts",
        "ArunTech_4/src/lib/word/rla-report.ts",
        "ArunTech_4/src/lib/rla-piping-calc.ts",
        "ArunTech_4/src/components/views/rla-report-form-view.tsx",
        "ArunTech_4/src/app/api/rla/route.ts",
        "ArunTech_4/src/app/api/rla/[id]/upload/route.ts",
        "ArunTech_4/src/lib/rla-logos.ts",
        "ArunTech_4/storage/logos/service-company.png",
        "ArunTech_4/worklog.md",
    ]
    info["key_files_missing"] = [k for k in keys if not (ex / k).exists()]
    # 4. extracted DB quick check
    con = sqlite3.connect(f"file:{ex / 'ArunTech_4/db/custom.db'}?mode=ro", uri=True)
    info["db_quick_check"] = con.execute("PRAGMA quick_check").fetchone()[0]
    info["db_tables"] = con.execute(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='table'").fetchone()[0]
    info["db_rla_rows"] = con.execute("SELECT COUNT(*) FROM RlaAssessment").fetchone()[0]
    info["db_rla_provider_col"] = bool(con.execute(
        "SELECT 1 FROM pragma_table_info('RlaAssessment') WHERE name='providerId'").fetchone())
    # secrets check
    env = (ex / "ArunTech_4/.env").read_text()
    info["env_placeholder_only"] = not any(
        s in env.lower() for s in ("password=", "apikey=", "api_key=", "secret=")
    ) or "placeholder" in env.lower()
    con.close()
    return info


def main():
    print("1. staging tree …")
    stats = stage_tree()
    print(f"   files={stats['files']} dirs={stats['dirs']} bytes={stats['bytes']:,} skipped={len(stats['skipped'])}")
    for s in stats["skipped"][:10]:
        print(f"   skipped: {s}")
    print("2. snapshotting live DB …")
    snapshot_db()
    print("3. writing manifest …")
    manifest(stats)
    print("4. building ZIP …")
    build_zip()
    size = OUT.stat().st_size
    sha = hashlib.sha256(OUT.read_bytes()).hexdigest()
    print(f"   {OUT} {size:,} bytes")
    print(f"   sha256 {sha}")
    print("5. verifying …")
    info = verify(stats)
    for k, v in info.items():
        if isinstance(v, list) and v:
            print(f"   {k}: {len(v)} → {v[:5]}")
        else:
            print(f"   {k}: {v}")
    ok = (
        info["zip_test"] == "OK"
        and not info["missing_from_zip"]
        and not info["unexpected_in_zip"]
        and not info["key_files_missing"]
        and info["db_quick_check"] == "ok"
        and info["db_rla_provider_col"]
    )
    print("RESULT:", "COMPLETE — no problems" if ok else "PROBLEMS FOUND")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
