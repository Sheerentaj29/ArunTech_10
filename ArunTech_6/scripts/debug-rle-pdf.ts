// Debug runner: generates the RLE report PDF in-process (bun) and prints the
// FULL stack of the "unsupported number: undefined" crash.
import { PrismaClient } from "@prisma/client";
import { Writable } from "stream";
import { generatePipelineReportPdf } from "../src/lib/pdf/pipeline-report";

const p = new PrismaClient({ datasources: { db: { url: "file:" + process.cwd() + "/db/custom.db" } } });
const id = process.argv[2] ?? "cmxqd38di000jrrz317wmj3z7";
const r: any = await p.pipelineInspection.findUnique({
  where: { id },
  include: {
    client: true, plant: true, provider: true, inspector: true, approver: true,
    reportPhotos: true, certificates: true, measurements: true,
    drawingLinks: { include: { drawing: { include: { revisions: true } } } },
  },
});
if (!r) { console.error("no report"); process.exit(1); }
// Patch pdfkit to log the crashing call — wrap console via a try/catch on generate
import { createWriteStream } from "fs";
import { PassThrough } from "stream";
const OUT = process.env.PDF_OUT ?? "/tmp/debug-rle.pdf";
const chunks: Buffer[] = [];
const sink = new PassThrough();
sink.on("data", (c: Buffer) => chunks.push(c));
sink.resume();
try {
  await generatePipelineReportPdf({ report: r, measurements: r.measurements ?? [], photos: r.reportPhotos ?? [], linkedDrawings: [], orientation: "portrait" } as any, sink, "portrait");
  require("fs").writeFileSync(OUT, Buffer.concat(chunks)); console.log("PDF OK ->", OUT, Buffer.concat(chunks).length, "bytes");
  // Dump the api653 parse result for verification
  try {
    const raw = JSON.parse(r.rleSiteObservation || "{}");
    console.log("api653 in blob:", raw.api653 !== undefined, "| date:", raw.api653?.certification?.dateOfCertification);
  } catch {}
} catch (e: any) {
  console.error("FAILED:", e?.message);
  console.error(e?.stack ?? "");
}
await p.$disconnect();
