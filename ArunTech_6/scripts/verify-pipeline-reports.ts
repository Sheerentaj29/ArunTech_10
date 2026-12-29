// Verify the client-correction changes by generating real PDFs / Word docs
// from saved reports (the same code paths the download routes use).
//
//   npx tsx scripts/verify-pipeline-reports.ts <outdir>
//
// For each report id listed below the script:
//   1. loads the full row + relations from SQLite (same as the download
//      routes' include),
//   2. calls generatePipelineReportPdf IN-PROCESS with the same payload the
//      PDF route builds (the routes generate in-process on Node.js — the
//      old external gen-worker spawn was removed) → writes
//      <outdir>/<type>.pdf,
//   3. calls generatePipelineReportWord in-process for the Piping types →
//      writes <outdir>/<type>.docx.
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { Writable } from "stream";

class BufferWritable extends Writable {
  private chunks: Buffer[] = [];
  _write(chunk: Buffer, _enc: BufferEncoding, cb: (err?: Error | null) => void) {
    this.chunks.push(chunk);
    cb();
  }
  toBuffer(): Buffer {
    return Buffer.concat(this.chunks);
  }
}

const OUT = process.argv[2] ?? "/tmp/render/verify";
mkdirSync(OUT, { recursive: true });

async function main() {
  const { db } = await import("../src/lib/db");
  const { generatePipelineReportPdf } = await import("../src/lib/pdf/pipeline-report");
  const { generatePipelineReportWord } = await import("../src/lib/word/pipeline-report");

  const pdfTargets: Array<[string, string]> = [
    ["cmxogworx00ldp6khbztqt9j0", "PIPELINE_WELD_SCAN"],
    ["cmxogwlwe00kpp6kh14tjip0e", "PIPELINE_MPT"],
    ["cmxr5ag3w002fqameewtpbj7a", "PIPELINE_DPT"],
    ["cmxpphqoh003vmqz0izlin07w", "VESSEL_DPT"],
    ["cmx009kh20023sdjlgg0x89er", "VESSEL_MPT"],
    ["cmx5tfc1h00sxm2ghcaygmhn9", "VESSEL_WELD_SCAN"],
    ["cmxstqbqu00c7m2xnpanwx4r0", "TANK_DPT"],
    ["cmx009isu001dsdjlu1kcn6wk", "TANK_MPT"],
    ["cmxsss9e3000jm22qyk1j9mfm", "TANK_WELD_SCAN"],
  ];
  const wordTargets: Array<[string, string]> = [
    ["cmxogwn4b00kzp6kh799kyv0p", "PIPELINE_DPT"],
    ["cmxogwlwe00kpp6kh14tjip0e", "PIPELINE_MPT"],
    ["cmxogworx00ldp6khbztqt9j0", "PIPELINE_WELD_SCAN"],
  ];

  for (const [id, label] of pdfTargets) {
    const report = await db.pipelineInspection.findUnique({
      where: { id },
      include: {
        client: true, plant: true, provider: true, inspector: true, approver: true,
        reportPhotos: { orderBy: { sortOrder: "asc" } },
        certificates: true,
        drawingLinks: { include: { drawing: { include: { revisions: true, client: true, plant: true } } } },
        measurements: { orderBy: { sortOrder: "asc" } },
        dptObservations: { orderBy: { sortOrder: "asc" } },
        visualObservations: true,
      },
    });
    if (!report) { console.log(`SKIP ${label}: report not found`); continue; }
    const buf = await new Promise<Buffer>((resolve, reject) => {
      const sink = new BufferWritable();
      sink.on("finish", () => resolve(sink.toBuffer()));
      sink.on("error", reject);
      generatePipelineReportPdf(
        {
          report,
          measurements: (report.measurements ?? []) as never,
          photos: (report.reportPhotos ?? []) as never,
          linkedDrawings: [],
        },
        sink,
        "portrait",
      ).catch(reject);
    });
    const out = join(OUT, `${label}.pdf`);
    writeFileSync(out, buf);
    console.log(`PDF OK  ${label}: ${buf.length} bytes → ${out}`);
  }

  for (const [id, label] of wordTargets) {
    try {
      const docx = await generatePipelineReportWord(id);
      const out = join(OUT, `${label}.docx`);
      writeFileSync(out, docx);
      console.log(`WORD OK ${label}: ${docx.length} bytes → ${out}`);
    } catch (e) {
      console.log(`WORD FAIL ${label}: ${(e as Error).message}`);
    }
  }

  await db.$disconnect();
}

main().catch((e) => { console.error("VERIFY FAILED:", e); process.exit(1); });
