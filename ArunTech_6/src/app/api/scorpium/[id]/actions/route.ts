// ─── Scorpium report status transitions ───
// Submit / Approve / Return / Revise — the shared workflow factory
// (same approval flow as the Hardness / ECT / RFET modules).
import { createReportActionsHandler } from "@/lib/report-actions";
import { generateScorpiumReportPdf } from "@/lib/pdf/scorpium-report";

const handlers = createReportActionsHandler({
  delegate: "scorpiumInspection",
  entity: "ScorpiumInspection",
  label: "Scorpion",
  generatePdf: generateScorpiumReportPdf,
  pdfFilePrefix: "scorpium",
});

export const POST = handlers.POST;
