// ─── Scorpium Report — form-state model + calculation engine ───
//
// The SCORPIUM REPORT is its own independent inspection module (own storage
// table ScorpiumInspection, own API at /api/scorpium, own editor + preview).
// Its UI / workflow replicate the RLA Tank report family (header details →
// inspection findings → RLA calculation → findings & photos, with the same
// sign-off and approval workflow), but the CALCULATIONS are the ones from
// the client's workbook "02_332B-05D001_RLA Calculation.xlsx" (worksheets
// "CR, Safe fill, Min req" and "Roof and Nozzle") — NOT the RLA Tank calc.
// No other module's code, data or layout is touched.
//
// Calculation reference (formulas verified against the workbook samples):
//   • % of Wall Loss (shell)            = (Nominal − Observed Min) / Nominal × 100
//   • Shell Height from Bottom Ht       = Shell Bottom Level + Individual Shell Height
//   • Total Shell Height                = the tank's overall shell height
//                                          (the deepest shell's top elevation)
//   • Height H (design / CR-RLA)        = Total Shell Height − Shell Bottom Level
//                                          ("From Total Height to Particular
//                                          Shell Bottom Level")
//   • Minimum required thickness        td = (4.9 × D × (H − 0.3) × G) / Sd + CA
//   • Required thickness (used later)   treq = max(td, tmin limit) — the workbook
//                                          shows "tmin not less than 2.5 mm"
//   • Corrosion Rate  CR (LT)           = (tinitial − tactual) / Time Between Years
//   • Remaining Life  RLA (Years)       = (tactual − treq) / CR   (exact CR, the
//                                          workbook's 67.37 for Shell-2 proves the
//                                          unrounded rate is used)
//   • Safe fill Course Height  H        = (S × E × t) / (4.9 × D × G) + 0.3
//     (t = the OBSERVED minimum thickness of the course, S = the course's
//      allowable stress, E = joint efficiency)
//   • Allowable Liquid Level            = Bottom Elevation + Course Height
//   • Design Level result               = "Pass" when Allowable ≥ Design Level
//                                          (the tank's total shell height), "Fail" otherwise
//   • Nozzle Min Thk                    = the smallest numeric reading of the four
//                                          clock positions (blank readings ignored)
//   • Nozzle % of Wall Loss             = (Nom − Min) / Nom × 100, rounded to a
//                                          whole percent; "–" when negative or
//                                          not computable (N/A rows)
//   • Roof Min Thk / % of Wall Loss     = same minimum rule; % shown with two
//                                          decimals ("1.88%"), "–" when negative

import { REVIEWED_BY_NAME, REVIEWED_BY_DESIGNATION } from "./reviewed-by";

export const SCORPIUM_REPORT_TYPE = "SCORPIUM" as const;
export type ScorpiumReportType = typeof SCORPIUM_REPORT_TYPE;
export const SCORPIUM_REPORT_TITLE = "Scorpion Report";

// ─── Row shapes ───

export interface ScorpiumShell {
  id: string;
  /** Shell Dia. (m) — shared value shown on every row of the workbook. */
  diaM: string;
  /** Individual Shell Height (m). */
  individualHeightM: string;
  /** Shell Bottom Level from Bottom Base Plate (m). */
  bottomLevelM: string;
  /** Nominal Thickness (mm). */
  nominalThkMm: string;
  /** Observed Min. Thk. (mm). */
  observedMinThkMm: string;
  /** SP.Gravity G (Tank Design Details + Safe Fill). */
  g: string;
  /** Allowable Stress for Design Condition Sd (MPa) — per shell (the
      workbook sample carries 163 / 163 / 179.4). */
  sdMpa: string;
  /** Corrosion Allowance CA (mm). */
  caMm: string;
  /** Joint Efficiency E (Safe Filling Height) — workbook sample 0.8. */
  jointEff: string;
  /** Time Between Years (initial and actual) — CR / RLA. */
  yearsBetween: string;
}

export interface ScorpiumNozzle {
  id: string;
  /** Nozzle ID (N1, N2 …) — typed freely, never hardcoded. */
  nozzleId: string;
  /** Nozzle Description (Brine Inlet, Drain …). */
  description: string;
  /** Pipe size, e.g. 6", 24". */
  pipeSize: string;
  /** Schedule, e.g. Sch.40 (may be "–"). */
  schedule: string;
  /** Nom. Thk. (mm). */
  nominalThkMm: string;
  /** UT thickness readings at the four clock positions (mm). */
  at12: string;
  at3: string;
  at6: string;
  at9: string;
}

export interface ScorpiumRoofPlate {
  id: string;
  /** Component label (e.g. "Roof Plate"). */
  component: string;
  /** Description (e.g. "Roof Plate 1"). */
  description: string;
  /** Nom. Thk. (mm). */
  nominalThkMm: string;
  /** UT thickness readings at 0°/12, 90°/3, 180°/6, 270°/9 o'clock. */
  at0: string;
  at90: string;
  at180: string;
  at270: string;
}

export interface ScorpiumSignatory {
  name: string;
  designation: string;
  date: string;
}

export interface ScorpiumFormState {
  // ── Report Details (Step 1 — the RLA Tank header arrangement) ──
  unitName: string;
  equipmentDescription: string;
  identificationNumber: string;
  materialOfConstruction: string;
  applicableStandard: string;
  standardEdition: string;
  fromDate: string;
  toDate: string;

  // ── Calculation global inputs ──
  /** Asset number printed above the calculation tables (typed, never a
      workbook sample). */
  assetNumber: string;
  /** "tmin not less than" limit (mm) — workbook sample 2.5. */
  tminLimitMm: string;

  // ── Documentary sections — the RLA Tank / Vessel family's report
  //    structure (Scope of Work, Equipment Used, Reference Documents and
  //    Personnel Qualification & Certification), printed between the
  //    calculation tables and the photographs. Multiline editable text. ──
  scopeOfWork: string;
  equipmentUsed: string;
  referenceDocuments: string;
  personnelQualification: string;

  shells: ScorpiumShell[];
  nozzles: ScorpiumNozzle[];
  roofPlates: ScorpiumRoofPlate[];

  // ── Sign-off — Prepared / Reviewed / Approved ──
  signPrepared: ScorpiumSignatory;
  signReviewed: ScorpiumSignatory;
  signApproved: ScorpiumSignatory;

  // Removable sections (presentation only — data is kept)
  hiddenSections: string[];
}

export const SCORPIUM_REMOVABLE_SECTIONS: Array<{ key: string; label: string }> = [
  { key: "shellDetails", label: "Shell Details" },
  { key: "minRequired", label: "Minimum Required Thickness (Tank Design Details)" },
  { key: "crRla", label: "Corrosion Rate & Remaining Life Assessment" },
  { key: "safeFill", label: "Safe Filling Height Calculation" },
  { key: "nozzles", label: "Nozzles" },
  { key: "roofPlates", label: "Roof Plates" },
];
const SCORPIUM_REMOVABLE_KEYS = SCORPIUM_REMOVABLE_SECTIONS.map((s) => s.key);

// ─── Row ids — opaque stable strings (indices never used as identity) ───
let rowSeq = 0;
function newRowId(): string {
  rowSeq += 1;
  return `s${Date.now().toString(36)}${rowSeq.toString(36)}`;
}
export function newScorpiumRowId(): string {
  return newRowId();
}

export function blankScorpiumShell(): ScorpiumShell {
  return {
    id: newRowId(),
    diaM: "",
    individualHeightM: "",
    bottomLevelM: "",
    nominalThkMm: "",
    observedMinThkMm: "",
    g: "",
    sdMpa: "",
    caMm: "",
    jointEff: "0.8",
    yearsBetween: "",
  };
}

export function blankScorpiumNozzle(): ScorpiumNozzle {
  return { id: newRowId(), nozzleId: "", description: "", pipeSize: "", schedule: "", nominalThkMm: "", at12: "", at3: "", at6: "", at9: "" };
}

export function blankScorpiumRoofPlate(n: number): ScorpiumRoofPlate {
  return {
    id: newRowId(),
    component: "Roof Plate",
    description: `Roof Plate ${n}`,
    nominalThkMm: "",
    at0: "",
    at90: "",
    at180: "",
    at270: "",
  };
}

function emptySignatory(): ScorpiumSignatory {
  return { name: "", designation: "", date: "" };
}

export function defaultScorpiumFormState(): ScorpiumFormState {
  return {
    unitName: "",
    equipmentDescription: "",
    identificationNumber: "",
    materialOfConstruction: "",
    applicableStandard: "",
    standardEdition: "",
    fromDate: "",
    toDate: "",
    assetNumber: "",
    tminLimitMm: "2.5",
    scopeOfWork: "",
    equipmentUsed: "",
    referenceDocuments: "",
    personnelQualification: "",
    shells: [blankScorpiumShell()],
    nozzles: [],
    roofPlates: [],
    signPrepared: emptySignatory(),
    signReviewed: {
      name: REVIEWED_BY_NAME,
      designation: REVIEWED_BY_DESIGNATION,
      date: "",
    },
    signApproved: emptySignatory(),
    hiddenSections: [],
  };
}

// ─── Normalization — every stored value becomes a plain trimmed string ───
const MAX_FIELD = 4000;
const MAX_ROWS = 100;

function str(v: unknown, cap = MAX_FIELD): string {
  if (v === null || v === undefined) return "";
  return String(v).slice(0, cap);
}

function strList(v: unknown, keys: readonly string[], cap = 20): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v.slice(0, cap)) {
    const s = String(x ?? "").trim();
    if (keys.includes(s) && !out.includes(s)) out.push(s);
  }
  return out;
}

function shellFrom(v: unknown): ScorpiumShell {
  const o = (v ?? {}) as Record<string, unknown>;
  const base = blankScorpiumShell();
  return {
    id: str(o.id, 60) || newRowId(),
    diaM: str(o.diaM, 100),
    individualHeightM: str(o.individualHeightM, 100),
    bottomLevelM: str(o.bottomLevelM, 100),
    nominalThkMm: str(o.nominalThkMm, 100),
    observedMinThkMm: str(o.observedMinThkMm, 100),
    g: str(o.g, 100),
    sdMpa: str(o.sdMpa, 100),
    caMm: str(o.caMm, 100),
    jointEff: str(o.jointEff, 100) || base.jointEff,
    yearsBetween: str(o.yearsBetween, 100),
  };
}

function nozzleFrom(v: unknown): ScorpiumNozzle {
  const o = (v ?? {}) as Record<string, unknown>;
  return {
    id: str(o.id, 60) || newRowId(),
    nozzleId: str(o.nozzleId, 100),
    description: str(o.description, 300),
    pipeSize: str(o.pipeSize, 100),
    schedule: str(o.schedule, 100),
    nominalThkMm: str(o.nominalThkMm, 100),
    at12: str(o.at12, 100),
    at3: str(o.at3, 100),
    at6: str(o.at6, 100),
    at9: str(o.at9, 100),
  };
}

function roofFrom(v: unknown, idx: number): ScorpiumRoofPlate {
  const o = (v ?? {}) as Record<string, unknown>;
  return {
    id: str(o.id, 60) || newRowId(),
    component: str(o.component, 200) || "Roof Plate",
    description: str(o.description, 200) || `Roof Plate ${idx + 1}`,
    nominalThkMm: str(o.nominalThkMm, 100),
    at0: str(o.at0, 100),
    at90: str(o.at90, 100),
    at180: str(o.at180, 100),
    at270: str(o.at270, 100),
  };
}

function signatoryFrom(v: unknown): ScorpiumSignatory {
  const o = (v ?? {}) as Record<string, unknown>;
  return {
    name: str(o.name, 200),
    designation: str(o.designation, 200),
    date: str(o.date, 10),
  };
}

export function normalizeScorpiumFormState(raw: unknown): ScorpiumFormState {
  const def = defaultScorpiumFormState();
  const o = (raw ?? {}) as Record<string, unknown>;

  const out: ScorpiumFormState = {
    unitName: str(o.unitName, 300),
    equipmentDescription: str(o.equipmentDescription, 500),
    identificationNumber: str(o.identificationNumber, 300),
    materialOfConstruction: str(o.materialOfConstruction, 300),
    applicableStandard: str(o.applicableStandard, 300),
    standardEdition: str(o.standardEdition, 100),
    fromDate: str(o.fromDate, 10),
    toDate: str(o.toDate, 10),
    assetNumber: str(o.assetNumber, 200),
    tminLimitMm: str(o.tminLimitMm, 100) || "2.5",
    scopeOfWork: str(o.scopeOfWork, 8000),
    equipmentUsed: str(o.equipmentUsed, 8000),
    referenceDocuments: str(o.referenceDocuments, 8000),
    personnelQualification: str(o.personnelQualification, 8000),
    shells: [],
    nozzles: [],
    roofPlates: [],
    signPrepared: signatoryFrom(o.signPrepared),
    signReviewed: signatoryFrom(o.signReviewed),
    signApproved: signatoryFrom(o.signApproved),
    hiddenSections: strList(o.hiddenSections, SCORPIUM_REMOVABLE_KEYS),
  };

  if (Array.isArray(o.shells)) {
    for (const s of o.shells.slice(0, MAX_ROWS)) out.shells.push(shellFrom(s));
  }
  if (out.shells.length === 0) out.shells = [blankScorpiumShell()];

  if (Array.isArray(o.nozzles)) {
    for (const n of o.nozzles.slice(0, MAX_ROWS)) out.nozzles.push(nozzleFrom(n));
  }

  if (Array.isArray(o.roofPlates)) {
    o.roofPlates.slice(0, MAX_ROWS).forEach((r, idx) => out.roofPlates.push(roofFrom(r, idx)));
  }

  // The Reviewed signatory keeps the company-standard reviewer when the
  // saved state carries an empty name (same behaviour as the family).
  if (!out.signReviewed.name.trim()) {
    out.signReviewed.name = REVIEWED_BY_NAME;
    if (!out.signReviewed.designation.trim()) out.signReviewed.designation = REVIEWED_BY_DESIGNATION;
  }

  return out;
}

// ═══════════════════════════════════════════════════════════════════════════
// CALCULATION ENGINE — the workbook formulas, shared verbatim by the editor,
// the PDF and the Word export so the three always agree.
// ═══════════════════════════════════════════════════════════════════════════

/** Safe numeric parse — blank / non-numeric text → null (never 0). */
export function num(v: string | null | undefined): number | null {
  const s = String(v ?? "").trim();
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Fixed-decimal display ("0.70", "41.11"); null when the value is missing. */
export function fixed(n: number | null, dp: number): string {
  if (n === null || !Number.isFinite(n)) return "";
  return n.toFixed(dp);
}

/** Percent display with a suffix ("5.00%"). */
export function pct(n: number | null, dp: number): string {
  const s = fixed(n, dp);
  return s === "" ? "" : `${s}%`;
}

/** The deepest shell-top elevation = Total Shell Height (m). */
export function totalShellHeight(shells: ScorpiumShell[]): number | null {
  let max: number | null = null;
  for (const s of shells) {
    const bottom = num(s.bottomLevelM);
    const indiv = num(s.individualHeightM);
    if (bottom === null || indiv === null) continue;
    const top = bottom + indiv;
    if (max === null || top > max) max = top;
  }
  return max;
}

/** Shell Height from Bottom Ht (m) = Bottom Level + Individual Height. */
export function shellHeightFromBottom(s: ScorpiumShell): number | null {
  const bottom = num(s.bottomLevelM);
  const indiv = num(s.individualHeightM);
  if (bottom === null || indiv === null) return null;
  return bottom + indiv;
}

/** Height H "From Total Height to Particular Shell Bottom Level" (m). */
export function designHeight(s: ScorpiumShell, total: number | null): number | null {
  const bottom = num(s.bottomLevelM);
  if (bottom === null || total === null) return null;
  return total - bottom;
}

/** % of Wall Loss for a shell course — (Nominal − Observed) / Nominal × 100. */
export function shellWallLoss(s: ScorpiumShell): number | null {
  const nom = num(s.nominalThkMm);
  const obs = num(s.observedMinThkMm);
  if (nom === null || obs === null || nom === 0) return null;
  return ((nom - obs) / nom) * 100;
}

/** Minimum required thickness td = (4.9 × D × (H − 0.3) × G) / Sd + CA (mm). */
export function minRequiredThickness(s: ScorpiumShell, total: number | null): number | null {
  const d = num(s.diaM);
  const h = designHeight(s, total);
  const g = num(s.g);
  const sd = num(s.sdMpa);
  const ca = num(s.caMm) ?? 0;
  if (d === null || h === null || g === null || sd === null || sd === 0) return null;
  return (4.9 * d * (h - 0.3) * g) / sd + ca;
}

/** tmin limit — the workbook's "tmin not less than 2.5 mm" (editable). */
export function tminLimit(state: ScorpiumFormState): number | null {
  return num(state.tminLimitMm);
}

/** Required thickness for the later tables = max(td, tmin limit). */
export function requiredThickness(s: ScorpiumShell, state: ScorpiumFormState, total: number | null): number | null {
  const td = minRequiredThickness(s, total);
  const lim = tminLimit(state);
  if (td === null && lim === null) return null;
  if (td === null) return lim;
  if (lim === null) return td;
  return Math.max(td, lim);
}

/** Corrosion Rate CR (LT) = (tinitial − tactual) / Time Between Years.
    tinitial = Nominal Thickness, tactual = Observed Min. Thk. */
export function corrosionRate(s: ScorpiumShell): number | null {
  const tinit = num(s.nominalThkMm);
  const tact = num(s.observedMinThkMm);
  const years = num(s.yearsBetween);
  if (tinit === null || tact === null || years === null || years === 0) return null;
  return (tinit - tact) / years;
}

/** Remaining Life RLA (Years) = (tactual − treq) / CR (exact CR — the
    workbook's Shell-2 sample 67.37 proves the unrounded rate). */
export function remainingLife(s: ScorpiumShell, state: ScorpiumFormState, total: number | null): number | null {
  const tact = num(s.observedMinThkMm);
  const treq = requiredThickness(s, state, total);
  const cr = corrosionRate(s);
  if (tact === null || treq === null || cr === null || cr <= 0) return null;
  return (tact - treq) / cr;
}

/** Safe Filling Height row — Course Height H = (S × E × t) / (4.9 × D × G) + 0.3
    with t = the course's OBSERVED minimum thickness, S = its allowable
    stress, plus the Allowable Liquid Level and the Pass/Fail design check. */
export interface SafeFillResult {
  courseHeight: number | null;
  allowableLevel: number | null;
  designLevel: number | null;
  result: "Pass" | "Fail" | "";
}

export function safeFillRow(s: ScorpiumShell, total: number | null): SafeFillResult {
  const d = num(s.diaM);
  const g = num(s.g);
  const sd = num(s.sdMpa);
  const je = num(s.jointEff);
  const t = num(s.observedMinThkMm);
  const bottom = num(s.bottomLevelM);
  const courseHeight =
    d !== null && g !== null && sd !== null && je !== null && t !== null && d !== 0 && g !== 0
      ? (sd * je * t) / (4.9 * d * g) + 0.3
      : null;
  const allowableLevel =
    courseHeight !== null && bottom !== null ? bottom + courseHeight : null;
  const designLevel = total;
  let result: "Pass" | "Fail" | "" = "";
  if (allowableLevel !== null && designLevel !== null) {
    result = allowableLevel >= designLevel ? "Pass" : "Fail";
  }
  return { courseHeight, allowableLevel, designLevel, result };
}

/** The smallest numeric reading of a four-clock group (blank/N/A ignored). */
function minReading(...vals: string[]): number | null {
  let min: number | null = null;
  for (const v of vals) {
    const n = num(v);
    if (n === null) continue;
    if (min === null || n < min) min = n;
  }
  return min;
}

export function nozzleMinThk(n: ScorpiumNozzle): number | null {
  return minReading(n.at12, n.at3, n.at6, n.at9);
}

/** Nozzle % of Wall Loss — whole percent, "null" when not computable and
    NEGATIVE loss (reading above nominal) also yields null → the workbook's
    "-" presentation. */
export function nozzleWallLoss(n: ScorpiumNozzle): number | null {
  const nom = num(n.nominalThkMm);
  const min = nozzleMinThk(n);
  if (nom === null || min === null || nom === 0) return null;
  const loss = ((nom - min) / nom) * 100;
  if (loss < 0) return null;
  return Math.round(loss);
}

export function roofMinThk(r: ScorpiumRoofPlate): number | null {
  return minReading(r.at0, r.at90, r.at180, r.at270);
}

/** Roof % of Wall Loss — two decimals, null when negative / not computable. */
export function roofWallLoss(r: ScorpiumRoofPlate): number | null {
  const nom = num(r.nominalThkMm);
  const min = roofMinThk(r);
  if (nom === null || min === null || nom === 0) return null;
  const loss = ((nom - min) / nom) * 100;
  if (loss < 0) return null;
  return loss;
}

/** True when a shell has ANY entered value (drives auto-row management). */
export function shellHasData(s: ScorpiumShell): boolean {
  return (
    s.diaM.trim() !== "" ||
    s.individualHeightM.trim() !== "" ||
    s.bottomLevelM.trim() !== "" ||
    s.nominalThkMm.trim() !== "" ||
    s.observedMinThkMm.trim() !== "" ||
    s.g.trim() !== "" ||
    s.sdMpa.trim() !== "" ||
    s.caMm.trim() !== "" ||
    s.jointEff.trim() !== "" ||
    s.yearsBetween.trim() !== ""
  );
}
