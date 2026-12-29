// ─── COMMON SIGN-OFF BLOCK (PDF) ─────────────────────────────────────────
// ONE renderer used by every report module except Metro, so the sign-off
// section looks IDENTICAL in every final report: a separator line, the bold
// "Sign-Off" heading, then equal bordered boxes — Inspected By / Reviewed
// By / Approved By — each showing (top → bottom): the role label, an
// optional report-specific subline (e.g. the signatory company), the
// uploaded signature scan centred above a signature baseline strip, the
// name (bold), the designation and "Date: …".
//
// Report-specific sign-off information is preserved: pass extra roles (a
// report with only two signatories renders two identical boxes) and put
// report-specific lines (companies, certificate numbers) into `subline`.
// No sign-off data is removed or overwritten — the callers keep reading
// exactly the same stored fields they always did.

import type PDFDocument from "pdfkit";
import { imageSize, fitInside } from "./pipeline-report";

type Doc = PDFDocument.PDFDocument;

export interface SignOffRole {
  /** Box label — "Inspected By" / "Reviewed By" / "Approved By". */
  label: string;
  name: string;
  designation: string;
  /** Pre-formatted date string ("—" when unknown). */
  date: string;
  /** Uploaded signature scan (already loaded) — omitted → empty strip. */
  signature?: Buffer | null;
  /** Report-specific line under the label (company, unit, …). */
  subline?: string;
}

export interface CommonSignOffOptions {
  /** Left edge of the block (the report's page margin). */
  marginX: number;
  /** FULL page width — boxes are laid out across it symmetrically. */
  pageW: number;
  /** Y of the "Sign-Off" heading (the separator sits 6 pt above it). */
  y: number;
  roles: SignOffRole[];
  fontRegular: string;
  fontBold: string;
  fontSize: number;
  /** Body text colour (default "#2b2b2b" — the shared content colour). */
  contentText?: string;
  /** Box border colour (default "#999999"). */
  borderColor?: string;
  /** Draw the separator line above the heading (default true). */
  separator?: boolean;
}

/** Box geometry — identical for every report. */
export const SIGNOFF_GAP = 4;
const SIGNATURE_STRIP_H = 26;

/** Height of the sign-off box row for the given roles (callers use it to
    reserve space above the page bottom BEFORE drawing). */
export function commonSignOffHeight(roles: SignOffRole[]): number {
  const anyScan = roles.some((r) => !!r.signature);
  const subline = roles.some((r) => r.subline);
  const boxH = (subline ? 15 : 0) + (anyScan ? 44 : 20) + 46;
  return 20 + boxH + 8; // heading band + boxes + breathing room
}

/**
 * Draw the common sign-off block. Returns the Y BELOW the boxes so callers
 * can continue their flow (most callers anchor the block to the page
 * bottom and stop afterwards).
 */
export function drawCommonSignOff(doc: Doc, opts: CommonSignOffOptions): number {
  const {
    marginX,
    pageW,
    y,
    roles,
    fontRegular,
    fontBold,
    fontSize,
    contentText = "#2b2b2b",
    borderColor = "#999999",
    separator = true,
  } = opts;

  const usableW = pageW - 2 * marginX;
  const gap = SIGNOFF_GAP;
  const boxW = (usableW - (roles.length - 1) * gap) / roles.length;
  const anyScan = roles.some((r) => !!r.signature);
  const hasSubline = roles.some((r) => r.subline);
  const boxH = (hasSubline ? 15 : 0) + (anyScan ? 44 : 20) + 46;

  if (separator) {
    doc.save();
    doc.moveTo(marginX, y - 6).lineTo(pageW - marginX, y - 6).stroke("#ccc");
    doc.restore();
  }
  doc.font(fontBold).fontSize(fontSize).fillColor("#000");
  doc.text("Sign-Off", marginX, y, { lineBreak: false });
  const boxY = y + 20;

  roles.forEach((role, i) => {
    const x = marginX + i * (boxW + gap);
    const scan = role.signature ?? null;

    doc.font(fontRegular).fontSize(fontSize).fillColor(contentText);
    doc.rect(x, boxY, boxW, boxH).stroke(borderColor);
    doc.text(role.label, x + 4, boxY + 4, { width: boxW - 8 });
    doc.fillColor("#000");

    let cursorY = boxY + 18;
    if (hasSubline) {
      if (role.subline) {
        doc.font(fontRegular).fontSize(fontSize - 1).fillColor(contentText);
        doc.text(role.subline, x + 4, cursorY, { width: boxW - 8 });
        doc.fillColor("#000");
      }
      cursorY += 15;
    }

    if (scan) {
      try {
        const dims = imageSize(scan, doc);
        if (dims.w > 0 && dims.h > 0) {
          const fit = fitInside(dims.w, dims.h, boxW - 12, SIGNATURE_STRIP_H);
          doc.image(scan, x + (boxW - fit.w) / 2, cursorY + (SIGNATURE_STRIP_H - fit.h) / 2, {
            width: fit.w,
            height: fit.h,
          });
        } else {
          doc.image(scan, x + 6, cursorY, { fit: [boxW - 12, SIGNATURE_STRIP_H], align: "center", valign: "center" });
        }
      } catch {
        // An unreadable scan never breaks the sign-off block.
      }
      cursorY += 24;
    }

    doc.font(fontBold).fontSize(fontSize);
    doc.text(role.name || "—", x + 4, cursorY, { width: boxW - 8 });
    doc.font(fontRegular).fontSize(fontSize).fillColor(contentText);
    doc.text(role.designation || "—", x + 4, cursorY + 16, { width: boxW - 8 });
    doc.text(`Date: ${role.date?.trim() || "—"}`, x + 4, cursorY + 30, { width: boxW - 8 });
    doc.fillColor("#000");
  });

  return boxY + boxH;
}
