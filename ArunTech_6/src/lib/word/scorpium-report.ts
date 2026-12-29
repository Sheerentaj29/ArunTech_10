// ─── Scorpium Report — WORD (.docx) generator ───
// The Word counterpart of generateScorpiumReportPdf (src/lib/pdf/scorpium-report.ts).
// Same section order, same page furniture (logo band header, "Page N"
// footer), same table geometry and same sign-off. Built through the SHARED
// docx toolkit (word/docx-kit.ts) — the IR block model, the
// validation-and-correction pass and the materialiser — so the .docx never
// ships an unvalidated layout. Only the Scorpium module is touched.
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  ImageRun,
  LineRuleType,
  Packer,
  PageNumber,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from "docx";
import { existsSync } from "fs";
import { join } from "path";
import { db } from "@/lib/db";
import {
  loadEmbeddableImage,
  findServiceLogo,
  imageSize,
} from "@/lib/pdf/pipeline-report";
import { CLIENT_LOGO_DIR, resolveClientLogo } from "@/lib/client-logo-mapping";
import {
  REPORT_COMPANY_NAME,
  REPORT_COMPANY_BLUE,
  REPORT_COMPANY_FONT_PT,
  REPORT_TITLE_FONT_PT,
} from "@/lib/report-frontpage";
// The SHARED layout definition (page geometry, type scale, table mechanics)
// — the same source every other Word generator reads.
import { PAGE, HEADER, FONTS, HEADING, TABLE, fitBox, ptToTwip, ptToPx, DOCX } from "@/lib/hardness-layout";
// The SHARED docx toolkit — IR block model, validation/correction pass and
// the docx materialiser (used by every report's Word generator).
import {
  materialise,
  par,
  spacer,
  sectionHeading,
  keepWhole,
  textParCell,
  commonSignOffWordBlocks,
  validateAndCorrectBlocks,
  FONT_FAMILY,
  NO_BORDER,
  noBorders,
  safeParse,
  imageFormat,
  type Block,
  type ParBlock,
  type CellSpec,
  type RowSpec,
  type TableBlock,
  type WordSignOffRole,
  type DocImage,
} from "../word/docx-kit";
import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "../reviewed-by";
import {
  normalizeScorpiumFormState,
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

const REPORT_TITLE = SCORPIUM_REPORT_TITLE.toUpperCase();

function fmtDMY(d: Date | string | null | undefined): string {
  if (!d) return "";
  try {
    const dt = typeof d === "string" ? new Date(d) : d;
    if (Number.isNaN(dt.getTime())) return String(d);
    const dd = String(dt.getDate()).padStart(2, "0");
    const mm = String(dt.getMonth() + 1).padStart(2, "0");
    return `${dd}/${mm}/${dt.getFullYear()}`;
  } catch {
    return String(d);
  }
}

function dash(v: string | null | undefined): string {
  const s = String(v ?? "").trim();
  return s !== "" ? s : "-";
}

export async function generateScorpiumReportDocx(reportId: string): Promise<Buffer> {
  const report = await db.scorpiumInspection.findUnique({
    where: { id: reportId },
    include: {
      client: { select: { id: true, name: true, logoPath: true } },
      plant: { select: { id: true, name: true, location: true } },
      photos: { orderBy: [{ category: "asc" }, { sortOrder: "asc" }] },
    },
  });
  if (!report) throw new Error(`Scorpion report not found: ${reportId}`);
  const state: ScorpiumFormState = normalizeScorpiumFormState(safeParse(report.formState));
  const hidden = new Set(state.hiddenSections ?? []);
  const show = (key: string) => !hidden.has(key);

  const loadDocImage = async (filePath: string): Promise<DocImage | null> => {
    const buf = await loadEmbeddableImage(filePath);
    if (!buf) return null;
    const fmt = imageFormat(buf);
    if (!fmt) return null;
    const dims = imageSize(buf, null as never);
    if (!dims || dims.w <= 0 || dims.h <= 0) return null;
    return { buf, fmt, w: dims.w, h: dims.h };
  };
  const loadPhotoById = async (id: string): Promise<DocImage | null> => {
    const rec = report.photos.find((p) => p.id === id);
    if (!rec) return null;
    try { return await loadDocImage(rec.filePath); } catch { return null; }
  };
  const photosIn = (category: string) =>
    report.photos.filter((p) => p.category === category).sort((a, b) => a.sortOrder - b.sortOrder);

  const serviceLogo = await (async (): Promise<DocImage | null> => {
    const p = findServiceLogo();
    return p ? loadDocImage(p) : null;
  })();
  let clientLogoPath = report.client.logoPath ?? null;
  if (!clientLogoPath || !existsSync(clientLogoPath)) {
    const mapped = resolveClientLogo(report.client.name);
    clientLogoPath = mapped ? join(CLIENT_LOGO_DIR, mapped) : null;
    if (clientLogoPath && !existsSync(clientLogoPath)) clientLogoPath = null;
  }
  const clientLogo = clientLogoPath ? await loadDocImage(clientLogoPath) : null;

  // ── SHARED geometry ──
  const usableWPt = PAGE.w - 2 * PAGE.margin;
  const headerTop = HEADER.contentTop;
  const logoBoxWPt = HEADER.logoBoxW;
  const logoBoxHPt = HEADER.logoBoxH;
  const logoBoxWPx = ptToPx(logoBoxWPt) - 8;
  const logoBoxHPx = ptToPx(logoBoxHPt) - 8;

  // ═══ PAGE HEADER — logo | company + title | logo, NO borders ═══
  const logoPar = (img: DocImage | null, fallback: string): Paragraph => {
    if (!img) {
      return new Paragraph({
        children: [new TextRun({ text: fallback, font: FONT_FAMILY, size: 14, color: "999999" })],
        alignment: AlignmentType.CENTER, spacing: { after: 0, line: 240, lineRule: LineRuleType.AT_LEAST },
      });
    }
    const fit = fitBox(img.w, img.h, logoBoxWPx, logoBoxHPx);
    return new Paragraph({
      children: [new ImageRun({ data: img.buf, type: img.fmt, transformation: { width: Math.round(fit.w), height: Math.round(fit.h) } })],
      alignment: AlignmentType.CENTER, spacing: { after: 0, line: 240, lineRule: LineRuleType.AT_LEAST },
    });
  };
  const logoBand = new Table({
    width: { size: DOCX.contentWTwip, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: [ptToTwip(logoBoxWPt), DOCX.contentWTwip - 2 * ptToTwip(logoBoxWPt), ptToTwip(logoBoxWPt)],
    borders: {
      top: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER,
      insideHorizontal: NO_BORDER, insideVertical: NO_BORDER,
    },
    rows: [new TableRow({
      height: { value: ptToTwip(logoBoxHPt), rule: "exact" as never },
      cantSplit: true,
      children: [
        new TableCell({
          children: [logoPar(serviceLogo, "ARUNTECH\nLogo")],
          verticalAlign: VerticalAlign.CENTER,
          width: { size: ptToTwip(logoBoxWPt), type: WidthType.DXA },
          borders: serviceLogo ? noBorders : { top: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" }, bottom: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" }, left: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" }, right: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" } },
          margins: { top: 20, bottom: 20, left: 40, right: 40 },
        }),
        new TableCell({
          children: [
            new Paragraph({
              children: [new TextRun({ text: REPORT_COMPANY_NAME, font: FONT_FAMILY, size: Math.round(REPORT_COMPANY_FONT_PT * 2), bold: true, color: REPORT_COMPANY_BLUE.replace("#", "").toUpperCase() })],
              alignment: AlignmentType.CENTER,
              spacing: { after: ptToTwip(4), line: ptToTwip(REPORT_COMPANY_FONT_PT + 2), lineRule: LineRuleType.EXACT },
            }),
            new Paragraph({
              children: [new TextRun({ text: REPORT_TITLE, font: FONT_FAMILY, size: Math.round(REPORT_TITLE_FONT_PT * 2), bold: true })],
              alignment: AlignmentType.CENTER,
              spacing: { after: 0, line: ptToTwip(REPORT_TITLE_FONT_PT + 2), lineRule: LineRuleType.EXACT },
            }),
          ],
          verticalAlign: VerticalAlign.CENTER,
          width: { size: DOCX.contentWTwip - 2 * ptToTwip(logoBoxWPt), type: WidthType.DXA },
          borders: noBorders,
          margins: { top: 20, bottom: 20, left: 40, right: 40 },
        }),
        new TableCell({
          children: [logoPar(clientLogo, `${report.client.name.slice(0, 24)}\nClient Logo`)],
          verticalAlign: VerticalAlign.CENTER,
          width: { size: ptToTwip(logoBoxWPt), type: WidthType.DXA },
          borders: clientLogo ? noBorders : { top: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" }, bottom: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" }, left: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" }, right: { style: BorderStyle.SINGLE, size: 4, color: "DDDDDD" } },
          margins: { top: 20, bottom: 20, left: 40, right: 40 },
        }),
      ],
    })],
  });
  const pageHeader = new Header({ children: [logoBand] });
  const pageFooter = new Footer({
    children: [new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 0, line: ptToTwip(PAGE.footerFontSize + 2), lineRule: LineRuleType.EXACT },
      children: [
        new TextRun({ text: "Page ", font: FONT_FAMILY, size: Math.round(PAGE.footerFontSize * 2), color: "333333" }),
        new TextRun({ children: [PageNumber.CURRENT], font: FONT_FAMILY, size: Math.round(PAGE.footerFontSize * 2), color: "333333" }),
      ],
    })],
  });

  // ═══ BODY — block list, then validate & correct, then materialise ═══
  const body: Block[] = [];
  const afterTableGap = HEADING.advance - FONTS.sub;

  // ── identification block ──
  {
    const plantLocation = [report.plant?.name, report.plant?.location]
      .map((s) => (s ?? "").trim())
      .filter(Boolean)
      .join(" · ");
    const rows: Array<[string, string]> = [
      ["Report No.", dash(report.reportNumber)],
      ["Date", report.inspectionDate ? fmtDMY(report.inspectionDate) : "-"],
      ["Client", dash(report.client?.name)],
      ["Plant Location", dash(plantLocation || report.location)],
      ["Inspector Name", dash(report.inspectorName)],
    ];
    const labelW = 150;
    const rowsSpec: RowSpec[] = rows.map(([l, v]) => ({
      exactHeightTwip: ptToTwip(24),
      cantSplit: true,
      cells: [
        textParCell(l, { wTwip: ptToTwip(labelW), fill: "F1F4F9", bold: true }),
        textParCell(v, { wTwip: DOCX.contentWTwip - ptToTwip(labelW) }),
      ],
    }));
    body.push({
      kind: "table",
      colWidths: [ptToTwip(labelW), DOCX.contentWTwip - ptToTwip(labelW)],
      rows: keepWhole(rowsSpec),
      borders: "grid",
    } as TableBlock);
    body.push(spacer(10));
  }

  // ── shared calculation values ──
  const total = totalShellHeight(state.shells);
  const assetLine = state.assetNumber.trim();
  const assetBlock = () => {
    if (!assetLine) return;
    body.push(par(
      [{ text: `Asset No. ${assetLine}`, bold: true, sizeHalfPt: Math.round(FONTS.body * 2) }],
      { align: "center", afterTwip: ptToTwip(4), keepNext: true },
    ));
  };

  let sectionNo = 0;
  const nextSection = () => `${++sectionNo}.`;

  // ── generic data table (light-blue header row) ──
  const dataTable = (
    headers: string[],
    widthsPt: number[],
    rowsData: Array<{ cells: string[]; bold?: boolean }>,
    opts: { align?: ("left" | "center")[]; firstColLeft?: boolean } = {},
  ): TableBlock => {
    const widths = widthsPt.map(ptToTwip);
    widths[widths.length - 1] += DOCX.contentWTwip - widths.reduce((a, b) => a + b, 0);
    const headLines = headers.map((h, c) => Math.max(1, Math.ceil((h.length * FONTS.matrixHead * 0.62) / Math.max(10, widthsPt[c] - 2 * TABLE.cellPad))));
    const headH = Math.max(TABLE.minRowH, Math.max(...headLines) * FONTS.matrixHeadLineH + 2 * TABLE.cellPad);
    const rows: RowSpec[] = [{
      header: true,
      exactHeightTwip: ptToTwip(headH),
      cells: headers.map((h, c) => textParCell(h, {
        wTwip: widths[c], fill: "F1F4F9", bold: true, align: opts.align?.[c] ?? "center",
        sizeHalfPt: Math.round(FONTS.matrixHead * 2),
      })),
    }];
    for (const r of rowsData) {
      const lines = Math.max(...r.cells.map((cell, c) => Math.max(1, Math.ceil((String(cell ?? "").length * FONTS.table * 0.55) / Math.max(10, widthsPt[c] - 2 * TABLE.cellPad)))));
      const h = Math.max(TABLE.minRowH, lines * FONTS.cellLineH + 2 * TABLE.cellPad);
      rows.push({
        exactHeightTwip: ptToTwip(h),
        cantSplit: true,
        cells: r.cells.map((cell, c) => textParCell(cell, {
          wTwip: widths[c],
          align: opts.align?.[c] ?? "center",
          bold: r.bold && c > (opts.firstColLeft ? 1 : 0) ? true : r.bold && c === 0 ? true : undefined,
        })),
      });
    }
    return { kind: "table", colWidths: widths, rows: keepWhole(rows), borders: "grid" } as TableBlock;
  };

  // ═══ 1. SHELL DETAILS ═══
  if (show("shellDetails") && state.shells.length > 0) {
    body.push(sectionHeading(`${nextSection()} Shell Details`));
    assetBlock();
    body.push(dataTable(
      ["Shell", "Shell Dia. (m)", "Total Shell Height (m)", "Individual Shell Height (m)", "Shell Bottom Level from Bottom Base Plate (m)", "Shell Height from Bottom Ht (m)", "Nominal Thickness (mm)", "Observed Min. Thk. (mm)", "% of Wall Loss"],
      [48, 46, 52, 54, 56, 56, 50, 54, 45],
      state.shells.map((s, i) => ({
        cells: [
          `Shell-${i + 1}`,
          dash(s.diaM),
          i === 0 ? fixed(total, 1) || "-" : "",
          dash(s.individualHeightM),
          dash(s.bottomLevelM),
          fixed(shellHeightFromBottom(s), 1) || "-",
          dash(s.nominalThkMm),
          dash(s.observedMinThkMm),
          pct(shellWallLoss(s), 2) || "-",
        ],
      })),
      { align: ["center", "center", "center", "center", "center", "center", "center", "center", "center"] },
    ));
    body.push(spacer(8));
  }

  // ═══ 2. MINIMUM REQUIRED THICKNESS ═══
  if (show("minRequired") && state.shells.length > 0) {
    body.push(sectionHeading(`${nextSection()} Minimum Required Thickness (Tank Design Details)`));
    assetBlock();
    const shells = state.shells.slice(0, 6);
    const per = (fn: (s: ScorpiumShell) => string): string[] => shells.map(fn);
    const rowsData = [
      { cells: ["Diameter", "D", ...per((s) => dash(s.diaM))] },
      { cells: ["Height (From Total Height to Particular Shell Bottom Level)", "H", ...per((s) => fixed(designHeight(s, total), 1) || "-")] },
      { cells: ["SP.Gravity", "G", ...per((s) => dash(s.g))] },
      { cells: ["Allowable Stress for Design Condition (API 650, Table 5.2a) in SI Units", "Sd", ...per((s) => dash(s.sdMpa))] },
      { cells: ["Corrosion Allowance", "CA", ...per((s) => dash(s.caMm))] },
      { cells: ["Minimum required thickness", "td", ...per((s) => fixed(minRequiredThickness(s, total), 2) || "-")], bold: true },
      { cells: [state.tminLimitMm.trim() ? `tmin not less than ${state.tminLimitMm.trim()} mm` : "tmin not less than 2.5 mm", "", ...per(() => dash(state.tminLimitMm))] },
      { cells: ["Design Thickness (Nominal Thickness given in Drg.)", "", ...per((s) => (String(s.nominalThkMm).trim() !== "" ? fixed(Number(s.nominalThkMm), 2) : "-"))], bold: true },
    ];
    const labelW = 170;
    const unitW = 34;
    const shellW = Math.max(42, (usableWPt - labelW - unitW) / shells.length);
    body.push(dataTable(
      ["Tank Design Details", "", ...shells.map((_, i) => `Shell-${i + 1}`)],
      [labelW, unitW, ...shells.map(() => shellW)],
      rowsData,
      { align: ["left", "center", ...shells.map(() => "center" as const)] },
    ));
    body.push(spacer(8));
  }

  // ═══ 3. CR & RLA ═══
  if (show("crRla") && state.shells.length > 0) {
    body.push(sectionHeading(`${nextSection()} Corrosion Rate Calculation (CR) & Remaining Life Assessment (RLA)`));
    assetBlock();
    const shells = state.shells.slice(0, 6);
    const per = (fn: (s: ScorpiumShell) => string): string[] => shells.map(fn);
    const rowsData = [
      { cells: ["Diameter", "D", ...per((s) => dash(s.diaM))] },
      { cells: ["Shell Height from Bottom Ht (m)", "H", ...per((s) => fixed(designHeight(s, total), 1) || "-")] },
      { cells: ["Initial Thickness (tinitial)", "(tinitial)", ...per((s) => dash(s.nominalThkMm))] },
      { cells: ["Actual Thickness (tactual)", "(tactual)", ...per((s) => dash(s.observedMinThkMm))] },
      { cells: ["Minimum required Thickness (treq)", "(treq)", ...per((s) => fixed(requiredThickness(s, state, total), 2) || "-")], bold: true },
      { cells: ["Time Between Years (tinitial and tactual)", "Years", ...per((s) => dash(s.yearsBetween))] },
      { cells: ["Corrosion Rate (LT)", "CR (LT)", ...per((s) => `${fixed(corrosionRate(s), 2) || "-"} mm/ year`)], bold: true },
      { cells: ["Remaining Life (Years)", "RLA (Years)", ...per((s) => `${fixed(remainingLife(s, state, total), 2) || "-"} Years`)], bold: true },
    ];
    const labelW = 170;
    const unitW = 52;
    const shellW = Math.max(42, (usableWPt - labelW - unitW) / shells.length);
    body.push(dataTable(
      ["Corrosion Rate Calculation (CR) & Remaining Life Assesment (RLA)", "", ...shells.map((_, i) => `Shell-${i + 1}`)],
      [labelW, unitW, ...shells.map(() => shellW)],
      rowsData,
      { align: ["left", "center", ...shells.map(() => "center" as const)] },
    ));
    body.push(spacer(8));
  }

  // ═══ 4. SAFE FILLING HEIGHT ═══
  if (show("safeFill") && state.shells.length > 0) {
    body.push(sectionHeading(`${nextSection()} Safe Filling Height Calculation`));
    assetBlock();
    body.push(dataTable(
      ["Shell Course", "Dia. D (m)", "Nominal Thickness (mm)", "Min. Thickness \"t\" (mm)", "Bottom Elevation (m)", "Allowable Stress S (MPa)", "Specific Gravity G", "Joint Efficiency E", "Course Height H (m) = (S*E*t)/(4.9*D*G)+0.3", "Allowable Liquid Level from Tank Bottom (m)", `Design Level (${fixed(total, 1) || "-"}m)`],
      [50, 40, 44, 44, 44, 44, 36, 36, 52, 52, 49],
      state.shells.map((s, i) => {
        const sf = safeFillRow(s, total);
        return {
          cells: [
            `Shell-${i + 1}`,
            dash(s.diaM),
            dash(s.nominalThkMm),
            dash(s.observedMinThkMm),
            dash(s.bottomLevelM),
            dash(s.sdMpa),
            dash(s.g),
            dash(s.jointEff),
            fixed(sf.courseHeight, 2) || "-",
            fixed(sf.allowableLevel, 2) || "-",
            sf.result || "-",
          ],
        };
      }),
    ));
    body.push(spacer(8));
  }

  // ═══ 5. NOZZLES ═══
  if (show("nozzles") && state.nozzles.length > 0) {
    body.push(sectionHeading(`${nextSection()} Nozzles`));
    assetBlock();
    body.push(dataTable(
      ["Nozzle", "Nozzle Description", "Pipe Size (inch)", "Schedule", "Nom. Thk. (mm)", "12' o Clock", "3' o Clock", "6' o Clock", "9' o Clock", "Min Thk (mm)", "% of Wall Loss"],
      [40, 92, 36, 42, 42, 42, 42, 42, 42, 42, 39],
      state.nozzles.map((n) => ({
        cells: [
          dash(n.nozzleId),
          dash(n.description),
          dash(n.pipeSize),
          dash(n.schedule),
          dash(n.nominalThkMm),
          dash(n.at12),
          dash(n.at3),
          dash(n.at6),
          dash(n.at9),
          fixed(nozzleMinThk(n), 2) || "-",
          nozzleWallLoss(n) !== null ? `${nozzleWallLoss(n)}%` : "-",
        ],
      })),
      { align: ["center", "left", "center", "center", "center", "center", "center", "center", "center", "center", "center"] },
    ));
    body.push(spacer(8));
  }

  // ═══ 6. ROOF PLATES ═══
  if (show("roofPlates") && state.roofPlates.length > 0) {
    body.push(sectionHeading(`${nextSection()} Roof Plates`));
    assetBlock();
    body.push(dataTable(
      ["Component", "Description", "Nom. Thk. (mm)", "0° / 12' o Clock", "90° / 3' o Clock", "180° / 6' o Clock", "270° / 9' o Clock", "Min.Thk (mm)", "% of Wall Loss"],
      [56, 70, 48, 58, 58, 58, 58, 48, 53],
      state.roofPlates.map((r) => ({
        cells: [
          dash(r.component),
          dash(r.description),
          dash(r.nominalThkMm),
          dash(r.at0),
          dash(r.at90),
          dash(r.at180),
          dash(r.at270),
          fixed(roofMinThk(r), 2) || "-",
          pct(roofWallLoss(r), 2) || "-",
        ],
      })),
      { align: ["left", "left", "center", "center", "center", "center", "center", "center", "center"] },
    ));
    body.push(spacer(8));
  }

  // ═══ DOCUMENTARY SECTIONS — Scope of Work, Equipment Used, Reference
  //     Documents, Personnel Qualification & Certification (the RLA Tank /
  //     Vessel family's report structure). Empty sections print nothing. ═══
  const docSections: Array<[string, string]> = [
    ["Scope of Work", state.scopeOfWork],
    ["Equipment Used", state.equipmentUsed],
    ["Reference Documents", state.referenceDocuments],
    ["Personnel Qualification & Certification", state.personnelQualification],
  ];
  for (const [head, sectionBody] of docSections) {
    const text = String(sectionBody ?? "").trim();
    if (!text) continue;
    body.push(sectionHeading(`${nextSection()} ${head}`));
    for (const rawLine of text.split("\n")) {
      body.push(par([{ text: rawLine, sizeHalfPt: Math.round(FONTS.body * 2) }], { afterTwip: ptToTwip(2) }));
    }
    body.push(par([{ text: "" }], { afterTwip: ptToTwip(4) }));
  }

  // ═══ 8. INSPECTION PHOTOGRAPHS ═══
  const inspectionPhotos = photosIn("PHOTO");
  if (inspectionPhotos.length > 0) {
    body.push(sectionHeading(`${nextSection()} Inspection Photographs`));
    const cols = 2;
    const gapTwip = ptToTwip(10);
    const cellWTwip = Math.floor((DOCX.contentWTwip - (cols - 1) * gapTwip) / cols);
    const cellWPt = cellWTwip / DOCX.ptToTwip;
    const imgHPt = 150;
    for (let i = 0; i < inspectionPhotos.length; i++) {
      const rec = inspectionPhotos[i];
      const img = await loadPhotoById(rec.id);
      const caption = (rec.caption ?? "").trim();
      const kids: (ParBlock | { kind: "image"; img: DocImage; maxWPt: number; maxHPt: number; align: "center"; afterTwip: number })[] = [];
      kids.push(par([{ text: `Photograph ${i + 1}`, bold: true, sizeHalfPt: Math.round((FONTS.body - 1) * 2) }], { align: "center", afterTwip: ptToTwip(2), keepNext: true }));
      if (img) {
        kids.push({ kind: "image", img, maxWPt: cellWPt - 8, maxHPt: imgHPt, align: "center", afterTwip: ptToTwip(2) } as never);
      }
      if (caption) {
        kids.push(par([{ text: caption, sizeHalfPt: 16, color: "333333" }], { align: "center", afterTwip: ptToTwip(2) }));
      }
      const cell: CellSpec = { wTwip: cellWTwip, borderHex: "CBD5E1", children: kids as never };
      const gapCell: CellSpec = { wTwip: gapTwip, children: [par([{ text: "" }], { afterTwip: 0 })] };
      const cells: CellSpec[] = [];
      for (let c = 0; c < cols; c++) {
        if (c > 0) cells.push(gapCell);
        const idx = Math.floor(i / cols) * cols + c;
        if (idx < inspectionPhotos.length) {
          const r2 = inspectionPhotos[idx];
          const img2 = await loadPhotoById(r2.id);
          const cap2 = (r2.caption ?? "").trim();
          const kids2: never[] = [];
          kids2.push(par([{ text: `Photograph ${idx + 1}`, bold: true, sizeHalfPt: Math.round((FONTS.body - 1) * 2) }], { align: "center", afterTwip: ptToTwip(2), keepNext: true }) as never);
          if (img2) kids2.push({ kind: "image", img: img2, maxWPt: cellWPt - 8, maxHPt: imgHPt, align: "center", afterTwip: ptToTwip(2) } as never);
          if (cap2) kids2.push(par([{ text: cap2, sizeHalfPt: 16, color: "333333" }], { align: "center", afterTwip: ptToTwip(2) }) as never);
          cells.push({ wTwip: cellWTwip, borderHex: "CBD5E1", children: kids2 } as CellSpec);
        } else {
          cells.push({ wTwip: cellWTwip, children: [par([{ text: "" }], { afterTwip: 0 })] } as CellSpec);
        }
        void cell;
      }
      body.push({
        kind: "table",
        colWidths: [cellWTwip, gapTwip, cellWTwip],
        borders: "none",
        rows: [{ exactHeightTwip: ptToTwip(imgHPt + 40), cantSplit: true, cells }],
      } as TableBlock);
      body.push(spacer(6));
      i += cols - 1; // the inner loop consumed the whole row of two
    }
  }

  // ═══ 8. CALIBRATION CERTIFICATES ═══
  const certPhotos = photosIn("CERTIFICATE");
  if (certPhotos.length > 0) {
    body.push(sectionHeading(`${nextSection()} Calibration Certificates`));
    for (let i = 0; i < certPhotos.length; i++) {
      const rec = certPhotos[i];
      const img = await loadPhotoById(rec.id);
      const kids: never[] = [];
      kids.push(par([{ text: `Certificate ${i + 1}`, bold: true, sizeHalfPt: Math.round((FONTS.body - 1) * 2) }], { align: "center", afterTwip: ptToTwip(2), keepNext: true }) as never);
      if (img) kids.push({ kind: "image", img, maxWPt: usableWPt - 16, maxHPt: 420, align: "center", afterTwip: ptToTwip(2) } as never);
      body.push({
        kind: "table",
        colWidths: [DOCX.contentWTwip],
        borders: "grid",
        rows: [{ cantSplit: true, cells: [{ wTwip: DOCX.contentWTwip, borderHex: "CBD5E1", children: kids }] }],
      } as TableBlock);
      body.push(spacer(8));
    }
  }

  // ═══ SIGN-OFF — Prepared / Reviewed / Approved (the family layout) ═══
  {
    const signScans = [
      { cat: "SIGN_PREPARED", label: "Prepared By", name: state.signPrepared.name || report.inspectorName || "", designation: state.signPrepared.designation, dateVal: state.signPrepared.date ? fmtDMY(state.signPrepared.date) : "" },
      { cat: "SIGN_REVIEWED", label: "Reviewed By", name: state.signReviewed.name || REVIEWED_BY_NAME, designation: state.signReviewed.designation || REVIEWED_BY_DESIGNATION, dateVal: state.signReviewed.date ? fmtDMY(state.signReviewed.date) : "" },
      { cat: "SIGN_APPROVED", label: "Approved By", name: (state.signApproved.name || report.approvedByName) ?? "", designation: state.signApproved.designation, dateVal: state.signApproved.date ? fmtDMY(state.signApproved.date) : (report.approvedAt ? fmtDMY(report.approvedAt) : "") },
    ];
    const roles: WordSignOffRole[] = [];
    for (const s of signScans) {
      const rec = photosIn(s.cat)[0];
      const img = rec ? await loadDocImage(rec.filePath) : null;
      roles.push({ label: s.label, name: s.name || "-", designation: s.designation || "-", date: s.dateVal || "-", scan: img });
    }
    body.push(spacer(10));
    body.push(...commonSignOffWordBlocks({
      roles,
      contentWTwip: DOCX.contentWTwip,
      sizeHalfPt: Math.round(FONTS.body * 2),
    }));
  }

  // ═══ VALIDATION + CORRECTION — before the document is packed ═══
  const validation = validateAndCorrectBlocks(body);
  if (validation.corrections.length > 0) {
    console.warn("[scorpium-docx] layout corrections applied:", validation.corrections);
  }

  const doc = new Document({
    styles: {
      default: { document: { run: { font: FONT_FAMILY, size: Math.round(FONTS.body * 2) } } },
    },
    sections: [{
      properties: {
        page: {
          size: { width: DOCX.pageWTwip, height: DOCX.pageHTwip },
          margin: {
            top: ptToTwip(headerTop),
            right: DOCX.marginTwip,
            bottom: DOCX.bottomMarginTwip,
            left: DOCX.marginTwip,
            header: ptToTwip(PAGE.margin),
            footer: DOCX.footerTwip,
          },
        },
      },
      headers: { default: pageHeader },
      footers: { default: pageFooter },
      children: materialise(body),
    }],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}
