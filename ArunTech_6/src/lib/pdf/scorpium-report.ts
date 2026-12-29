// ─── Scorpium Report PDF generator ───
// Independent module. Follows the SAME design standards as the report
// family (identical font family and sizes, heading hierarchy, light-blue
// table headers, borders, margins and the shared page header with the
// ArunTech logo | company name + title | client logo and the "Page N"
// footer), with the SCORPIUM calculation tables from the client's
// calculation workbook:
//   1  Shell Details
//   2  Minimum Required Thickness (Tank Design Details)
//   3  Corrosion Rate Calculation (CR) & Remaining Life Assessment (RLA)
//   4  Safe Filling Height Calculation
//   5  Nozzles
//   6  Roof Plates
//   7  Inspection Photographs        (user uploads)
//   8  Calibration Certificates      (user uploads)
//   ── Sign-Off (Prepared / Reviewed / Approved — the family layout) ──
// Tables keep their heading with their first rows (heading + table start
// move to a fresh page together) and repeat their header row after a page
// break, so no table is ever split from its heading or left unreadable.
import PDFDocument from "pdfkit";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { db } from "@/lib/db";
import {
  MARGIN,
  FONT_BOLD,
  FONT_REGULAR,
  loadEmbeddableImage,
  findServiceLogo,
  imageSize,
  fitInside,
} from "./pipeline-report";
import { drawCommonSignOff, commonSignOffHeight, type SignOffRole } from "./signoff";
import { CLIENT_LOGO_DIR, resolveClientLogo } from "@/lib/client-logo-mapping";
import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "../reviewed-by";
import {
  REPORT_COMPANY_NAME,
  REPORT_COMPANY_BLUE,
  REPORT_COMPANY_FONT_PT,
  REPORT_TITLE_FONT_PT,
  FRONT_LOGO_BOX_PORTRAIT,
  fmtReportDateDMY,
} from "@/lib/report-frontpage";
import {
  normalizeScorpiumFormState,
  num,
  fixed,
  pct,
  totalShellHeight,
  shellHeightFromBottom,
  designHeight,
  shellWallLoss,
  minRequiredThickness,
  requiredThickness,
  corrosionRate,
  remainingLife,
  safeFillRow,
  nozzleMinThk,
  nozzleWallLoss,
  roofMinThk,
  roofWallLoss,
  SCORPIUM_REPORT_TITLE,
  type ScorpiumFormState,
  type ScorpiumShell,
} from "@/lib/scorpium-form";

type Doc = PDFDocument.PDFDocument;

// ── Page geometry — A4 portrait, the same margins as the family ──
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const USABLE_W = PAGE_W - 2 * MARGIN;
const CONTENT_BOTTOM = PAGE_H - 34;

// ── Font sizes — the family hierarchy (main 16 / sub 14 / body 12) ──
const FONT_SIZE_MAIN = 16;
const FONT_SIZE_SUB = 14;
const FONT_SIZE_BODY = 12;
const FONT_SIZE_TABLE = 9;

const TABLE_HEAD_GAP = 30;
const HEAD_FILL = "#f1f4f9";
const HEAD_STROKE = "#999999";

function registerFonts(doc: Doc) {
  const cdir = join(process.env.WORKSPACE_ROOT || process.cwd(), "assets", "fonts");
  if (existsSync(join(cdir, "Carlito-Regular.ttf"))) doc.registerFont("Calibri", join(cdir, "Carlito-Regular.ttf"));
  if (existsSync(join(cdir, "Carlito-Bold.ttf"))) doc.registerFont("Calibri-Bold", join(cdir, "Carlito-Bold.ttf"));
  if (existsSync(join(cdir, "Carlito-Italic.ttf"))) doc.registerFont("Calibri-Italic", join(cdir, "Carlito-Italic.ttf"));
  if (existsSync(join(cdir, "Carlito-BoldItalic.ttf"))) doc.registerFont("Calibri-BoldItalic", join(cdir, "Carlito-BoldItalic.ttf"));
}

function safeParse(json: string | null | undefined): unknown {
  if (!json) return {};
  try {
    return JSON.parse(json);
  } catch {
    return {};
  }
}

function dash(v: string | null | undefined): string {
  const s = String(v ?? "").trim();
  return s !== "" ? s : "-";
}

/** Word-wrap a plain string into lines that fit maxW at the given size. */
function wrapCell(doc: Doc, text: string, maxW: number, font: string, size: number): string[] {
  const words = String(text ?? "").split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const candidate = cur ? `${cur} ${w}` : w;
    const width = doc.font(font).fontSize(size).widthOfString(candidate);
    if (width > maxW && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = candidate;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

interface Col {
  w: number;
  head: string[];
  align?: "left" | "center";
}

export async function generateScorpiumReportPdf(
  writable: import("stream").Writable,
  reportId: string,
): Promise<void> {
  const report = await db.scorpiumInspection.findUnique({
    where: { id: reportId },
    include: {
      client: {
        select: {
          id: true, name: true, logoPath: true,
          contactName: true, contactPhone: true, contactEmail: true, address: true,
        },
      },
      plant: { select: { id: true, name: true, location: true } },
      photos: { orderBy: [{ category: "asc" }, { sortOrder: "asc" }] },
    },
  });
  if (!report) throw new Error(`Scorpion report not found: ${reportId}`);

  const state: ScorpiumFormState = normalizeScorpiumFormState(safeParse(report.formState));
  const hidden = new Set(state.hiddenSections ?? []);
  const show = (key: string) => !hidden.has(key);

  const doc = new PDFDocument({ size: [PAGE_W, PAGE_H], margin: MARGIN, info: {
    Title: `${report.reportNumber} — ${SCORPIUM_REPORT_TITLE}`,
    Author: REPORT_COMPANY_NAME,
  } });
  doc.pipe(writable);
  registerFonts(doc);

  // ── Logos — uploaded logoPath first, then the normalized-name map ──
  const serviceLogoPath = findServiceLogo();
  let clientLogoPath = report.client.logoPath ?? null;
  if (!clientLogoPath || !existsSync(clientLogoPath)) {
    const mappedFile = resolveClientLogo(report.client.name);
    clientLogoPath = mappedFile ? join(CLIENT_LOGO_DIR, mappedFile) : null;
    if (clientLogoPath && !existsSync(clientLogoPath)) clientLogoPath = null;
  }
  const logoPrepared = new Map<string, Buffer>();
  for (const lp of [serviceLogoPath, clientLogoPath]) {
    if (!lp || logoPrepared.has(lp)) continue;
    const prepared = await loadEmbeddableImage(lp);
    if (prepared) logoPrepared.set(lp, prepared);
  }
  const logoImageCache = new Map<string, { buf: Buffer; dims: { w: number; h: number } }>();

  const logoH = FRONT_LOGO_BOX_PORTRAIT.h;
  const logoW = FRONT_LOGO_BOX_PORTRAIT.w;

  const drawLogoInBox = (logoPath: string | null, boxX: number, boxY: number, boxW: number, boxH: number, fallbackText: string) => {
    const hasLogo = Boolean(logoPath && existsSync(logoPath));
    if (!hasLogo) doc.rect(boxX, boxY, boxW, boxH).stroke("#ddd");
    if (logoPath && hasLogo) {
      try {
        let cached = logoImageCache.get(logoPath);
        if (!cached) {
          const prepared = logoPrepared.get(logoPath);
          const buf = prepared ?? readFileSync(logoPath);
          cached = { buf, dims: imageSize(buf, doc) };
          logoImageCache.set(logoPath, cached);
        }
        const dims = cached.dims;
        if (dims.w > 0 && dims.h > 0) {
          const availW = boxW * 0.92;
          const availH = boxH * 0.88;
          const ratio = Math.min(availW / dims.w, availH / dims.h);
          const drawW = dims.w * ratio;
          const drawH = dims.h * ratio;
          doc.image(cached.buf, boxX + (boxW - drawW) / 2, boxY + (boxH - drawH) / 2, {
            width: drawW, height: drawH,
          });
        }
      } catch {
        doc.fontSize(7).fillColor("#999").font(FONT_REGULAR);
        doc.text(fallbackText, boxX, boxY + (boxH - 14) / 2, { width: boxW, align: "center" });
      }
    } else {
      doc.fontSize(7).fillColor("#999").font(FONT_REGULAR);
      doc.text(fallbackText, boxX, boxY + (boxH - 14) / 2, { width: boxW, align: "center" });
    }
    doc.fillColor("#000");
  };

  // ── The shared page header — the SAME arrangement as the family ──
  const drawPageHeader = (topY: number): number => {
    const hPad = 5;
    const centerX = MARGIN + logoW + hPad;
    const centerW = USABLE_W - 2 * (logoW + hPad);
    doc.font(FONT_BOLD).fontSize(REPORT_COMPANY_FONT_PT).fillColor(REPORT_COMPANY_BLUE);
    doc.text(REPORT_COMPANY_NAME, centerX, topY + 21, { width: centerW, align: "center" });
    doc.fillColor("#000");
    doc.font(FONT_BOLD).fontSize(REPORT_TITLE_FONT_PT).fillColor("#000");
    doc.text(SCORPIUM_REPORT_TITLE.toUpperCase(), centerX, topY + 40, { width: centerW, align: "center" });
    doc.fillColor("#000");
    drawLogoInBox(serviceLogoPath, MARGIN, topY, logoW, logoH, "ARUNTECH\nLogo");
    const clientShort = report.client.name.length > 28
      ? report.client.name.slice(0, 28)
      : report.client.name;
    drawLogoInBox(clientLogoPath, PAGE_W - MARGIN - logoW, topY, logoW, logoH, `${clientShort}\nClient Logo`);
    return topY + logoH + 14;
  };

  function drawPageFooter(pageNo: number): void {
    const pg: any = doc.page as any;
    const margins = pg.margin ?? pg.margins;
    const prevBottom = margins.bottom;
    margins.bottom = 14;
    doc.font(FONT_REGULAR).fontSize(9).fillColor("#333");
    doc.text(`Page ${pageNo}`, MARGIN, PAGE_H - 30, { width: USABLE_W, align: "center", lineBreak: false });
    margins.bottom = prevBottom;
    doc.fillColor("#000");
  }

  const photoBuf = new Map<string, Buffer | null>();
  const loadPhoto = async (id: string): Promise<Buffer | null> => {
    if (photoBuf.has(id)) return photoBuf.get(id)!;
    const rec = report.photos.find((p) => p.id === id);
    let buf: Buffer | null = null;
    if (rec) {
      try { buf = await loadEmbeddableImage(rec.filePath); } catch { buf = null; }
    }
    photoBuf.set(id, buf);
    return buf;
  };
  const photosIn = (category: string) =>
    report.photos
      .filter((p) => p.category === category)
      .sort((a, b) => a.sortOrder - b.sortOrder);

  // ── PAGE 1 ──
  let pageNo = 1;
  let y = drawPageHeader(MARGIN);
  drawPageFooter(pageNo);

  const addPage = (): void => {
    doc.addPage();
    pageNo += 1;
    y = drawPageHeader(MARGIN);
    drawPageFooter(pageNo);
  };

  const ensureSpace = (minSpace: number): void => {
    if (y + minSpace > CONTENT_BOTTOM) addPage();
  };

  const sectionHeading = (numLabel: string, title: string): void => {
    ensureSpace(60);
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_SUB).fillColor("#000");
    doc.text(`${numLabel}. ${title}`, MARGIN, y, { width: USABLE_W, lineBreak: false });
    y += 24;
    doc.fillColor("#000");
  };

  // ── Generic bordered table renderer ──
  // headRows: rows of header cells (each cell = string[] wrapped lines).
  // Draws a light-blue header band; body rows keep together per row and
  // repeat the header after a page break. Returns nothing; advances y.
  interface RowCell { text: string; align?: "left" | "center"; bold?: boolean }
  interface BodyRow { cells: RowCell[]; keepWithNext?: boolean }

  function drawTable(cols: Col[], headRows: string[][], bodyRows: BodyRow[]) {
    const drawHeader = () => {
      const headHs = headRows.map((cells) =>
        Math.max(...cells.map((c, ci) => wrapCell(doc, c, cols[Math.min(ci, cols.length - 1)].w - 6, FONT_BOLD, FONT_SIZE_TABLE).length)) * (FONT_SIZE_TABLE + 3) + 8,
      );
      let hy = y;
      headRows.forEach((cells, ri) => {
        const rowH = headHs[ri];
        let x = MARGIN;
        cells.forEach((c, ci) => {
          const col = cols[Math.min(ci, cols.length - 1)];
          doc.rect(x, hy, col.w, rowH).fillAndStroke(HEAD_FILL, HEAD_STROKE);
          doc.fillColor("#000");
          const lines = wrapCell(doc, c, col.w - 6, FONT_BOLD, FONT_SIZE_TABLE);
          doc.font(FONT_BOLD).fontSize(FONT_SIZE_TABLE);
          let ly = hy + 4;
          for (const line of lines) {
            doc.text(line, x + 3, ly, { width: col.w - 6, align: col.align === "left" ? "left" : "center", lineBreak: false });
            ly += FONT_SIZE_TABLE + 3;
          }
          x += col.w;
        });
        hy += rowH;
      });
      y = hy;
    };
    drawHeader();

    for (const row of bodyRows) {
      const cellLines = row.cells.map((c, ci) =>
        wrapCell(doc, c.text, cols[Math.min(ci, cols.length - 1)].w - 6, c.bold ? FONT_BOLD : FONT_REGULAR, FONT_SIZE_TABLE),
      );
      const rowH = Math.max(
        ...cellLines.map((ls) => ls.length),
        1,
      ) * (FONT_SIZE_TABLE + 3) + 6;
      if (y + rowH > CONTENT_BOTTOM) {
        addPage();
        drawHeader();
      }
      let x = MARGIN;
      row.cells.forEach((c, ci) => {
        const col = cols[Math.min(ci, cols.length - 1)];
        doc.rect(x, y, col.w, rowH).stroke(HEAD_STROKE);
        doc.font(c.bold ? FONT_BOLD : FONT_REGULAR).fontSize(FONT_SIZE_TABLE).fillColor("#000");
        const lines = cellLines[ci];
        let ly = y + 3;
        for (const line of lines) {
          doc.text(line, x + 3, ly, { width: col.w - 6, align: c.align === "left" ? "left" : "center", lineBreak: false });
          ly += FONT_SIZE_TABLE + 3;
        }
        doc.fillColor("#000");
        x += col.w;
      });
      y += rowH;
    }
  }

  // ═══ Identification block ═══
  {
    const plantLocation = [report.plant?.name, report.plant?.location]
      .map((s) => (s ?? "").trim())
      .filter(Boolean)
      .join(" · ");
    const labelW = 150;
    const valueW = USABLE_W - labelW;
    const infoRows: Array<[string, string]> = [
      ["Report No.", dash(report.reportNumber)],
      ["Date", report.inspectionDate ? fmtReportDateDMY(report.inspectionDate) : "-"],
      ["Client", dash(report.client?.name)],
      ["Plant Location", dash(plantLocation || report.location)],
      ["Inspector Name", dash(report.inspectorName)],
    ];
    for (const [label, value] of infoRows) {
      const rowH = 24;
      doc.rect(MARGIN, y, labelW, rowH).fillAndStroke(HEAD_FILL, HEAD_STROKE);
      doc.rect(MARGIN + labelW, y, valueW, rowH).stroke(HEAD_STROKE);
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_TABLE + 1).fillColor("#000");
      doc.text(label, MARGIN + 6, y + (rowH - FONT_SIZE_TABLE) / 2 + 1, { width: labelW - 12, lineBreak: false });
      doc.font(FONT_REGULAR).fontSize(FONT_SIZE_TABLE + 1).fillColor("#000");
      doc.text(value, MARGIN + labelW + 6, y + (rowH - FONT_SIZE_TABLE) / 2 + 1, { width: valueW - 12, lineBreak: false });
      doc.fillColor("#000");
      y += rowH;
    }
    y += 14;
  }

  // Shared calculation values
  const total = totalShellHeight(state.shells);
  const assetLine = state.assetNumber.trim();

  const assetBand = () => {
    if (!assetLine) return;
    ensureSpace(26);
    doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY).fillColor("#000");
    doc.text(`Asset No. ${assetLine}`, MARGIN, y, { width: USABLE_W, align: "center", lineBreak: false });
    y += 18;
    doc.fillColor("#000");
  };

  let sectionNo = 0;
  const nextSection = () => String(++sectionNo);

  // ═══ 1. SHELL DETAILS ═══
  if (show("shellDetails") && state.shells.length > 0) {
    sectionHeading(nextSection(), "Shell Details");
    assetBand();
    const cols: Col[] = [
      { w: 48, head: ["Shell"], align: "center" },
      { w: 46, head: ["Shell Dia. (m)"], align: "center" },
      { w: 52, head: ["Total Shell Height (m)"], align: "center" },
      { w: 54, head: ["Individual Shell Height (m)"], align: "center" },
      { w: 56, head: ["Shell Bottom Level from Bottom Base Plate (m)"], align: "center" },
      { w: 56, head: ["Shell Height from Bottom Ht (m)"], align: "center" },
      { w: 50, head: ["Nominal Thickness (mm)"], align: "center" },
      { w: 54, head: ["Observed Min. Thk. (mm)"], align: "center" },
      { w: 45, head: ["% of Wall Loss"], align: "center" },
    ];
    const bodyRows: BodyRow[] = state.shells.map((s, i) => ({
      cells: [
        { text: `Shell-${i + 1}`, align: "center" },
        { text: dash(s.diaM), align: "center" },
        { text: i === 0 ? fixed(total, 1) || "-" : "", align: "center" },
        { text: dash(s.individualHeightM), align: "center" },
        { text: dash(s.bottomLevelM), align: "center" },
        { text: fixed(shellHeightFromBottom(s), 1) || "-", align: "center" },
        { text: dash(s.nominalThkMm), align: "center" },
        { text: dash(s.observedMinThkMm), align: "center" },
        { text: pct(shellWallLoss(s), 2) || "-", align: "center" },
      ],
    }));
    drawTable(cols, [["Shell", "Shell Dia. (m)", "Total Shell Height (m)", "Individual Shell Height (m)", "Shell Bottom Level from Bottom Base Plate (m)", "Shell Height from Bottom Ht (m)", "Nominal Thickness (mm)", "Observed Min. Thk. (mm)", "% of Wall Loss"]], bodyRows);
    y += 16;
  }

  // ═══ 2. MINIMUM REQUIRED THICKNESS (Tank Design Details) ═══
  if (show("minRequired") && state.shells.length > 0) {
    sectionHeading(nextSection(), "Minimum Required Thickness (Tank Design Details)");
    assetBand();
    const shellCount = Math.min(state.shells.length, 6);
    const labelW = 170;
    const unitW = 34;
    const shellW = Math.max(42, (USABLE_W - labelW - unitW) / shellCount);
    const cols: Col[] = [
      { w: labelW, head: ["Tank Design Details"], align: "left" },
      { w: unitW, head: [""], align: "center" },
      ...state.shells.slice(0, 6).map((_, i) => ({ w: shellW, head: [`Shell-${i + 1}`], align: "center" as const })),
    ];
    const designRow = (label: string, unit: string, values: string[], bold = false): BodyRow => ({
      cells: [
        { text: label, align: "left", bold },
        { text: unit, align: "center" },
        ...values.map((v) => ({ text: v || "-", align: "center" as const, bold })),
      ],
    });
    const per = (fn: (s: ScorpiumShell) => string): string[] =>
      state.shells.slice(0, 6).map(fn);
    const bodyRows: BodyRow[] = [
      designRow("Diameter", "D", per((s) => dash(s.diaM))),
      designRow("Height (From Total Height to Particular Shell Bottom Level)", "H", per((s) => fixed(designHeight(s, total), 1) || "-")),
      designRow("SP.Gravity", "G", per((s) => dash(s.g))),
      designRow("Allowable Stress for Design Condition (API 650, Table 5.2a) in SI Units", "Sd", per((s) => dash(s.sdMpa))),
      designRow("Corrosion Allowance", "CA", per((s) => dash(s.caMm))),
      designRow("Minimum required thickness", "td", per((s) => fixed(minRequiredThickness(s, total), 2) || "-"), true),
      designRow(state.tminLimitMm.trim() ? `tmin not less than ${state.tminLimitMm.trim()} mm` : "tmin not less than 2.5 mm", "", per(() => dash(state.tminLimitMm))),
      designRow("Design Thickness (Nominal Thickness given in Drg.)", "", per((s) => num(s.nominalThkMm) !== null ? fixed(num(s.nominalThkMm), 2) : "-"), true),
    ];
    drawTable(cols, [cols.map((c) => c.head[0])], bodyRows);
    y += 16;
  }

  // ═══ 3. CORROSION RATE (CR) & REMAINING LIFE ASSESSMENT (RLA) ═══
  if (show("crRla") && state.shells.length > 0) {
    sectionHeading(nextSection(), "Corrosion Rate Calculation (CR) & Remaining Life Assessment (RLA)");
    assetBand();
    const shellCount = Math.min(state.shells.length, 6);
    const labelW = 170;
    const unitW = 52;
    const shellW = Math.max(42, (USABLE_W - labelW - unitW) / shellCount);
    const cols: Col[] = [
      { w: labelW, head: ["Corrosion Rate Calculation (CR) & Remaining Life Assesment (RLA)"], align: "left" },
      { w: unitW, head: [""], align: "center" },
      ...state.shells.slice(0, 6).map((_, i) => ({ w: shellW, head: [`Shell-${i + 1}`], align: "center" as const })),
    ];
    const row = (label: string, unit: string, values: string[], bold = false): BodyRow => ({
      cells: [
        { text: label, align: "left", bold },
        { text: unit, align: "center" },
        ...values.map((v) => ({ text: v || "-", align: "center" as const, bold })),
      ],
    });
    const per = (fn: (s: ScorpiumShell) => string): string[] =>
      state.shells.slice(0, 6).map(fn);
    const bodyRows: BodyRow[] = [
      row("Diameter", "D", per((s) => dash(s.diaM))),
      row("Shell Height from Bottom Ht (m)", "H", per((s) => fixed(designHeight(s, total), 1) || "-")),
      row("Initial Thickness (tinitial)", "(tinitial)", per((s) => dash(s.nominalThkMm))),
      row("Actual Thickness (tactual)", "(tactual)", per((s) => dash(s.observedMinThkMm))),
      row("Minimum required Thickness (treq)", "(treq)", per((s) => fixed(requiredThickness(s, state, total), 2) || "-"), true),
      row("Time Between Years (tinitial and tactual)", "Years", per((s) => dash(s.yearsBetween))),
      row("Corrosion Rate (LT)", "CR (LT)", per((s) => `${fixed(corrosionRate(s), 2) || "-"} mm/ year`), true),
      row("Remaining Life (Years)", "RLA (Years)", per((s) => `${fixed(remainingLife(s, state, total), 2) || "-"} Years`), true),
    ];
    drawTable(cols, [cols.map((c) => c.head[0])], bodyRows);
    y += 16;
  }

  // ═══ 4. SAFE FILLING HEIGHT CALCULATION ═══
  if (show("safeFill") && state.shells.length > 0) {
    sectionHeading(nextSection(), "Safe Filling Height Calculation");
    assetBand();
    const cols: Col[] = [
      { w: 50, head: ["Shell Course"], align: "center" },
      { w: 40, head: ["Dia. D (m)"], align: "center" },
      { w: 44, head: ["Nominal Thickness (mm)"], align: "center" },
      { w: 44, head: ["Min. Thickness \"t\" (mm)"], align: "center" },
      { w: 44, head: ["Bottom Elevation (m)"], align: "center" },
      { w: 44, head: ["Allowable Stress S (MPa)"], align: "center" },
      { w: 36, head: ["Specific Gravity G"], align: "center" },
      { w: 36, head: ["Joint Efficiency E"], align: "center" },
      { w: 52, head: ["Course Height H (m) = (S*E*t)/(4.9*D*G)+0.3"], align: "center" },
      { w: 52, head: ["Allowable Liquid Level from Tank Bottom (m)"], align: "center" },
      { w: 49, head: [`Design Level (${fixed(total, 1) || "-"}m)`], align: "center" },
    ];
    const bodyRows: BodyRow[] = state.shells.map((s, i) => {
      const sf = safeFillRow(s, total);
      return {
        cells: [
          { text: `Shell-${i + 1}`, align: "center" },
          { text: dash(s.diaM), align: "center" },
          { text: dash(s.nominalThkMm), align: "center" },
          { text: dash(s.observedMinThkMm), align: "center" },
          { text: dash(s.bottomLevelM), align: "center" },
          { text: dash(s.sdMpa), align: "center" },
          { text: dash(s.g), align: "center" },
          { text: dash(s.jointEff), align: "center" },
          { text: fixed(sf.courseHeight, 2) || "-", align: "center" },
          { text: fixed(sf.allowableLevel, 2) || "-", align: "center" },
          { text: sf.result || "-", align: "center" },
        ],
      };
    });
    drawTable(cols, [cols.map((c) => c.head[0])], bodyRows);
    y += 16;
  }

  // ═══ 5. NOZZLES ═══
  if (show("nozzles") && state.nozzles.length > 0) {
    sectionHeading(nextSection(), "Nozzles");
    assetBand();
    const cols: Col[] = [
      { w: 40, head: ["Nozzle"], align: "center" },
      { w: 92, head: ["Nozzle Description"], align: "left" },
      { w: 36, head: ["Pipe Size (inch)"], align: "center" },
      { w: 42, head: ["Schedule"], align: "center" },
      { w: 42, head: ["Nom. Thk. (mm)"], align: "center" },
      { w: 42, head: ["12' o Clock"], align: "center" },
      { w: 42, head: ["3' o Clock"], align: "center" },
      { w: 42, head: ["6' o Clock"], align: "center" },
      { w: 42, head: ["9' o Clock"], align: "center" },
      { w: 42, head: ["Min Thk (mm)"], align: "center" },
      { w: 39, head: ["% of Wall Loss"], align: "center" },
    ];
    const bodyRows: BodyRow[] = state.nozzles.map((n) => ({
      cells: [
        { text: dash(n.nozzleId), align: "center" },
        { text: dash(n.description), align: "left" },
        { text: dash(n.pipeSize), align: "center" },
        { text: dash(n.schedule), align: "center" },
        { text: dash(n.nominalThkMm), align: "center" },
        { text: dash(n.at12), align: "center" },
        { text: dash(n.at3), align: "center" },
        { text: dash(n.at6), align: "center" },
        { text: dash(n.at9), align: "center" },
        { text: fixed(nozzleMinThk(n), 2) || "-", align: "center" },
        { text: nozzleWallLoss(n) !== null ? `${nozzleWallLoss(n)}%` : "-", align: "center" },
      ],
    }));
    drawTable(cols, [["Nozzle", "Nozzle Description", "Pipe Size (inch)", "Schedule", "Nom. Thk. (mm)", "12' o Clock", "3' o Clock", "6' o Clock", "9' o Clock", "Min Thk (mm)", "% of Wall Loss"]], bodyRows);
    y += 16;
  }

  // ═══ 6. ROOF PLATES ═══
  if (show("roofPlates") && state.roofPlates.length > 0) {
    sectionHeading(nextSection(), "Roof Plates");
    assetBand();
    const cols: Col[] = [
      { w: 56, head: ["Component"], align: "left" },
      { w: 70, head: ["Description"], align: "left" },
      { w: 48, head: ["Nom. Thk. (mm)"], align: "center" },
      { w: 58, head: ["0° / 12' o Clock"], align: "center" },
      { w: 58, head: ["90° / 3' o Clock"], align: "center" },
      { w: 58, head: ["180° / 6' o Clock"], align: "center" },
      { w: 58, head: ["270° / 9' o Clock"], align: "center" },
      { w: 48, head: ["Min.Thk (mm)"], align: "center" },
      { w: 53, head: ["% of Wall Loss"], align: "center" },
    ];
    const bodyRows: BodyRow[] = state.roofPlates.map((r) => ({
      cells: [
        { text: dash(r.component), align: "left" },
        { text: dash(r.description), align: "left" },
        { text: dash(r.nominalThkMm), align: "center" },
        { text: dash(r.at0), align: "center" },
        { text: dash(r.at90), align: "center" },
        { text: dash(r.at180), align: "center" },
        { text: dash(r.at270), align: "center" },
        { text: fixed(roofMinThk(r), 2) || "-", align: "center" },
        { text: pct(roofWallLoss(r), 2) || "-", align: "center" },
      ],
    }));
    drawTable(cols, [["Component", "Description", "Nom. Thk. (mm)", "0° / 12' o Clock", "90° / 3' o Clock", "180° / 6' o Clock", "270° / 9' o Clock", "Min.Thk (mm)", "% of Wall Loss"]], bodyRows);
    y += 16;
  }

  // ═══ DOCUMENTARY SECTIONS — Scope of Work, Equipment Used, Reference
  //     Documents, Personnel Qualification & Certification (the RLA Tank /
  //     Vessel family's report structure). A section left empty prints
  //     nothing — no heading, no blank space. ═══
  const docSections: Array<[string, string]> = [
    ["Scope of Work", state.scopeOfWork],
    ["Equipment Used", state.equipmentUsed],
    ["Reference Documents", state.referenceDocuments],
    ["Personnel Qualification & Certification", state.personnelQualification],
  ];
  for (const [head, body] of docSections) {
    const text = String(body ?? "").trim();
    if (!text) continue;
    sectionHeading(nextSection(), head);
    doc.font(FONT_REGULAR).fontSize(FONT_SIZE_BODY).fillColor("#000");
    for (const rawLine of text.split("\n")) {
      for (const line of wrapCell(doc, rawLine, USABLE_W - 4, FONT_REGULAR, FONT_SIZE_BODY)) {
        if (y + FONT_SIZE_BODY * 1.4 > CONTENT_BOTTOM) { doc.addPage(); y = MARGIN; }
        doc.text(line, MARGIN, y, { width: USABLE_W - 4, lineBreak: false });
        y += FONT_SIZE_BODY * 1.4;
      }
    }
    y += 8;
  }

  // ═══ 8. INSPECTION PHOTOGRAPHS ═══
  const inspectionPhotos = photosIn("PHOTO");
  if (inspectionPhotos.length > 0) {
    sectionHeading(nextSection(), "Inspection Photographs");
    const cols = 2;
    const gap = 10;
    const cellW = (USABLE_W - (cols - 1) * gap) / cols;
    const cellH = 175;
    for (let i = 0; i < inspectionPhotos.length; i++) {
      const col = i % cols;
      if (col === 0) ensureSpace(cellH + 20);
      const x = MARGIN + col * (cellW + gap);
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY - 1).fillColor("#000");
      doc.text(`Photograph ${i + 1}`, x, y, { width: cellW, align: "center", lineBreak: false });
      doc.fillColor("#000");
      const imgY = y + 16;
      doc.rect(x, imgY, cellW, cellH - 16).stroke("#cbd5e1");
      const buf = await loadPhoto(inspectionPhotos[i].id);
      if (buf) {
        try {
          const dims = imageSize(buf, doc);
          if (dims.w > 0 && dims.h > 0) {
            const fit = fitInside(dims.w, dims.h, cellW - 8, cellH - 24);
            doc.image(buf, x + (cellW - fit.w) / 2, imgY + 4 + Math.max(0, (cellH - 24 - fit.h) / 2), { width: fit.w, height: fit.h });
          }
        } catch { /* unreadable photo → frame stays */ }
      }
      const caption = (inspectionPhotos[i].caption ?? "").trim();
      if (caption) {
        doc.font(FONT_REGULAR).fontSize(8).fillColor("#333");
        doc.text(caption, x, imgY + cellH - 16 + 2, { width: cellW, align: "center", lineBreak: false });
        doc.fillColor("#000");
      }
      if (col === cols - 1 || i === inspectionPhotos.length - 1) y += cellH + 14;
    }
    y += 4;
  }

  // ═══ 8. CALIBRATION CERTIFICATES ═══
  const certPhotos = photosIn("CERTIFICATE");
  if (certPhotos.length > 0) {
    for (let i = 0; i < certPhotos.length; i++) {
      ensureSpace(330);
      sectionHeading(nextSection(), i === 0 ? "Calibration Certificates" : `Calibration Certificates (${i + 1})`);
      const slotH = 300;
      doc.font(FONT_BOLD).fontSize(FONT_SIZE_BODY - 1).fillColor("#000");
      doc.text(`Certificate ${i + 1}`, MARGIN, y, { width: USABLE_W, align: "center", lineBreak: false });
      doc.fillColor("#000");
      const imgY = y + 16;
      doc.rect(MARGIN, imgY, USABLE_W, slotH - 16).stroke("#cbd5e1");
      const buf = await loadPhoto(certPhotos[i].id);
      if (buf) {
        try {
          const dims = imageSize(buf, doc);
          if (dims.w > 0 && dims.h > 0) {
            const fit = fitInside(dims.w, dims.h, USABLE_W - 16, slotH - 24);
            doc.image(buf, MARGIN + (USABLE_W - fit.w) / 2, imgY + 4 + Math.max(0, (slotH - 24 - fit.h) / 2), { width: fit.w, height: fit.h });
          }
        } catch { /* unreadable → frame stays */ }
      }
      y = imgY + slotH - 16 + 12;
    }
  }

  // ═══ SIGN-OFF — Prepared / Reviewed / Approved (the family layout) ═══
  const signScans: Array<{ cat: string; label: string; name: string; designation: string; date: string }> = [
    {
      cat: "SIGN_PREPARED", label: "Prepared By",
      name: state.signPrepared.name || report.inspectorName || "",
      designation: state.signPrepared.designation,
      date: state.signPrepared.date ? fmtReportDateDMY(state.signPrepared.date) : "",
    },
    {
      cat: "SIGN_REVIEWED", label: "Reviewed By",
      name: state.signReviewed.name || REVIEWED_BY_NAME,
      designation: state.signReviewed.designation || REVIEWED_BY_DESIGNATION,
      date: state.signReviewed.date ? fmtReportDateDMY(state.signReviewed.date) : "",
    },
    {
      cat: "SIGN_APPROVED", label: "Approved By",
      name: state.signApproved.name || report.approvedByName || "",
      designation: state.signApproved.designation,
      date: state.signApproved.date
        ? fmtReportDateDMY(state.signApproved.date)
        : (report.approvedAt ? fmtReportDateDMY(report.approvedAt) : ""),
    },
  ];
  const roles: SignOffRole[] = [];
  for (const s of signScans) {
    const rec = photosIn(s.cat)[0];
    const sig = rec ? await loadPhoto(rec.id) : null;
    roles.push({ label: s.label, name: s.name || "-", designation: s.designation || "-", date: s.date || "-", signature: sig });
  }
  const signH = commonSignOffHeight(roles);
  if (y + signH > CONTENT_BOTTOM) addPage();
  drawCommonSignOff(doc, {
    marginX: MARGIN,
    pageW: PAGE_W,
    y,
    roles,
    fontRegular: FONT_REGULAR,
    fontBold: FONT_BOLD,
    fontSize: FONT_SIZE_BODY - 2,
  });

  doc.end();
  await new Promise<void>((resolve) => doc.on("end", () => resolve()));
}
