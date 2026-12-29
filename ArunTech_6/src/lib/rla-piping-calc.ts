// ─── RLA Piping — pipe reference lookup + Remaining Life Calculation engine ───
//
// Pure module (no server imports) so the editor, the PDF renderer and the
// Word renderer all use the SAME code.
//
// SOURCES (strict):
//   • Pipe sizes / schedules / nominal wall thicknesses / outside diameters
//     come from the application's controlled pipe chart (lib/domain/
//     pipe-standards.ts — ASME B36.10M carbon steel + ASME B36.19M stainless
//     steel), the same single source of truth the UT modules use. The
//     client's calculation workbook ("LNG Line_UT Reading.xlsx") agrees with
//     this chart (10"-Sch.20 → 6.35 mm, 10" OD 273 mm). Nothing here invents
//     values: a combination the reference does not tabulate returns null and
//     the field stays blank for manual entry.
//   • Formulas come from the client's calculation workbook (sheet
//     "10 Inch"), API 570 (2024) clauses 7.1.2 / 7.2 and ASME B31.3:
//       t   = P·D / (2·(S·E·W) + P·Y)         — pressure design thickness
//       tm  = t + CA                          — minimum required thickness
//       CR (LT) = (t initial − t actual) / interval
//       CR (ST) = (t previous − t actual) / interval
//       CR (governing) = max(CR LT, CR ST)
//       Remaining life = (t actual − tm) / CR (governing)
//       ½ remaining life = remaining life / 2
//     Every input is required for its dependent result — a missing input
//     leaves the dependent result blank (null). Full precision is kept
//     internally; display rounding happens only at print time.
import { PIPE_CHART_SEED, pipeODmm } from "./domain/pipe-standards";

// ── Normalisation helpers ────────────────────────────────────────────────

/** Strip trailing inch marks / whitespace: '8"' → "8", '10 ″' → "10". */
export function normalizePipeSizeKey(sizeInch: string): string {
  return String(sizeInch ?? "")
    .trim()
    .replace(/["\u2033\u02dd\uff02\s]+$/u, "")
    .trim();
}

/** Map any schedule spelling the workbook / editors use onto the chart's
    canonical labels: "Sch.30" → "SCH 30", "Schedule 40" → "SCH 40",
    "SCH30" → "SCH 30", "sch xs" / "XS" → "XS", "Sch. XS" → "XS",
    "5S" → "SCH 5S". */
export function normalizePipeScheduleKey(schedule: string): string {
  let s = String(schedule ?? "").trim().toUpperCase();
  if (!s) return "";
  s = s.replace(/^SCHEDULE\b/, "SCH").replace(/^SCH[.\s]*/, "");
  s = s.trim();
  if (!s) return "";
  if (s === "STD" || s === "XS" || s === "XXS") return s;
  if (/^\d+$/.test(s)) return `SCH ${s}`; // "30" → "SCH 30"
  if (/^\d+S$/.test(s)) return `SCH ${s}`; // "5S" → "SCH 5S"
  return s; // unknown spellings pass through (lookup then simply misses)
}

/** Nominal wall thickness (mm) for a size + schedule combination from the
    reference chart, or null when the chart does not tabulate it (the field
    then stays blank for manual entry — never an invented value). */
export function lookupPipeWallMm(sizeInch: string, schedule: string): number | null {
  const sizeKey = normalizePipeSizeKey(sizeInch);
  const schedKey = normalizePipeScheduleKey(schedule);
  if (!sizeKey || !schedKey) return null;
  const row = PIPE_CHART_SEED.find(
    (r) =>
      normalizePipeSizeKey(r.nominalSizeInch) === sizeKey &&
      normalizePipeScheduleKey(r.schedule) === schedKey,
  );
  return row ? row.wallThicknessMm : null;
}

/** Outside diameter (mm) for a nominal size from the reference chart
    (carbon steel first, then stainless), or null when unknown. */
export function lookupPipeOdMm(sizeInch: string): number | null {
  const sizeKey = normalizePipeSizeKey(sizeInch);
  if (!sizeKey) return null;
  const od = pipeODmm(sizeKey);
  if (od !== null) return od;
  const ss = PIPE_CHART_SEED.find(
    (r) => r.standard === "ASME B36.19M" && normalizePipeSizeKey(r.nominalSizeInch) === sizeKey,
  );
  return ss ? ss.nominalSizeMm : null;
}

/** The chart's schedule options in chart order (carbon steel columns —
    the schedules the calculation workbook uses; stainless S-schedules stay
    reachable through manual entry). */
export const PIPING_SCHEDULE_OPTIONS = [
  "SCH 10", "SCH 20", "SCH 30", "STD", "SCH 40", "SCH 60", "XS",
  "SCH 80", "SCH 100", "SCH 120", "SCH 140", "SCH 160", "XXS",
] as const;

/** Chart NPS list (fractional format preserved) in chart order. */
export const PIPING_SIZE_OPTIONS: string[] = (() => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of PIPE_CHART_SEED) {
    if (r.standard !== "ASME B36.10M") continue;
    if (!seen.has(r.nominalSizeInch)) {
      seen.add(r.nominalSizeInch);
      out.push(r.nominalSizeInch);
    }
  }
  return out;
})();

/** Parse a schedule identification such as `10"-Sch.20`, `8-Sch.20`,
    `10″ SCH 20`, `10-SCH30`, `4" Schedule 80` into its size and schedule
    parts (null when the text does not carry both). Used to auto-fill the
    Design Thickness and Outside Diameter columns from the reference chart. */
export function parseScheduleId(text: string): { size: string; schedule: string } | null {
  const raw = String(text ?? "").trim();
  if (!raw) return null;
  const m = /^(\d+(?:\s+\d+\/\d+)?)\s*["\u2033]?\s*[-\u2013\u2014]?\s*(?:sch\.?|schedule)?\s*([A-Za-z0-9]+)$/i.exec(raw);
  if (!m) return null;
  const size = m[1];
  const schedRaw = m[2].toUpperCase();
  const sched = /^\d+$/.test(schedRaw) ? `SCH ${schedRaw}` : schedRaw === "STD" || schedRaw === "XS" || schedRaw === "XXS" ? schedRaw : /^\d+S$/.test(schedRaw) ? `SCH ${schedRaw}` : schedRaw;
  return { size, schedule: sched };
}

// ── Calculation engine ───────────────────────────────────────────────────

// ── Transposed Process Piping table: fixed calculation rows on the left,
//    dynamic schedule columns on the right ──
// The left-side rows are FIXED (client-specified names, in this exact
// order); each schedule the user adds becomes one more column carrying its
// own values for every applicable row. The labels live here so the editor,
// the PDF renderer and the Word renderer all print the SAME wording.
export const PIPING_PARAM_ROWS = [
  "Design Thickness (Pipe)",
  "Design Pressure",
  "Outside Diameter",
  "Stress Value \u2013 ASME B31.3, Table A-1",
  "Quality Factor \u2013 ASME B31.3, Table A-1A",
  "Weld Joint Strength Reduction Factor \u2013 ASME B31.3, Table 302.3.4",
  "Co-efficient for Materials \u2013 ASME B31.3, Table 304.1.1",
  "Temperature",
  "Corrosion Allowance",
  "Pressure Design Required Thickness (t)",
  "Minimum Required Thickness (tm)",
] as const;

/** Corrosion-rate / remaining-life rows, printed below the fixed
    calculation rows (API 570 §7.1.2 / §7.2 — the working calculations the
    client asked to preserve). */
export const PIPING_LIFE_ROWS = [
  "t initial (mm)",
  "t previous (mm)",
  "t actual (mm)",
  "Interval (years)",
  "Corrosion Rate (LT) (mm/yr)",
  "Corrosion Rate (ST) (mm/yr)",
  "Governing Corrosion Rate (mm/yr)",
  "Remaining Life (years)",
  "\u00bd Remaining Life (years)",
] as const;

/** Hard cap on schedule columns per calculation table (layout safety — the
    user may enter any number up to this; nothing schedule-specific is
    hardcoded and no schedule value is ever pre-filled). */
export const PIPING_MAX_SCHEDULES = 12;

/** Default number of schedule columns generated for a NEW calculation
    table (client requirement: THREE schedule columns by default — more or
    fewer can be set freely via the per-table "Number of Schedules" field,
    the per-column remove control or the automatic sync from the Pipe Sizes
    table). */
export const PIPING_DEFAULT_SCHEDULES = 3;

/** Positional alphabetical notation: (a) (b) … (l) — a column caption only,
    never stored or imposed. */
export function pipingNotationFor(index: number): string {
  const letters = "abcdefghijkl";
  return `(${letters[index] ?? index + 1})`;
}

/** The stringly-typed entry fields the editor stores (blank = not entered). */
export interface RlaPipingEntryInputs {
  designThickness: string;
  designPressure: string;
  outsideDiameter: string;
  stressValue: string;
  qualityFactor: string;
  weldJointFactor: string;
  coeffY: string;
  designTemperature: string;
  corrosionAllowance: string;
  tInitial: string;
  tPrevious: string;
  tActual: string;
  intervalYears: string;
}

export interface RlaPipingEntryResults {
  /** t = P·D / (2·(S·E·W) + P·Y) — pressure design required thickness. */
  tPressure: number | null;
  /** tm = t + CA — minimum required thickness. */
  tm: number | null;
  /** CR (LT) = (t initial − t actual) / interval. */
  crLt: number | null;
  /** CR (ST) = (t previous − t actual) / interval. */
  crSt: number | null;
  /** Governing corrosion rate = max(CR LT, CR ST) — API 570 §7.1.2. */
  crGoverning: number | null;
  /** Remaining life = (t actual − tm) / CR governing — API 570 §7.2. */
  remainingLife: number | null;
  /** ½ remaining life = remaining life / 2 (next inspection interval). */
  halfLife: number | null;
}

const num = (v: string): number | null => {
  const t = String(v ?? "").trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

/** Compute one schedule entry. Every dependent value stays null until all
    of its inputs are present and numerically valid; a non-positive
    denominator yields null rather than a division artefact. Full precision
    is preserved — callers round only for display. */
export function computePipingEntry(e: RlaPipingEntryInputs): RlaPipingEntryResults {
  const P = num(e.designPressure);
  const D = num(e.outsideDiameter);
  const S = num(e.stressValue);
  const E = num(e.qualityFactor);
  const W = num(e.weldJointFactor);
  const Y = num(e.coeffY);
  const CA = num(e.corrosionAllowance);
  const tInit = num(e.tInitial);
  const tPrev = num(e.tPrevious);
  const tAct = num(e.tActual);
  const interval = num(e.intervalYears);

  let tPressure: number | null = null;
  const denom = P !== null && D !== null && S !== null && E !== null && W !== null && Y !== null
    ? 2 * (S * E * W) + P * Y
    : null;
  if (denom !== null && denom > 0 && P !== null && D !== null) tPressure = (P * D) / denom;

  const tm = tPressure !== null && CA !== null ? tPressure + CA : null;

  let crLt: number | null = null;
  if (tInit !== null && tAct !== null && interval !== null && interval > 0) crLt = (tInit - tAct) / interval;
  let crSt: number | null = null;
  if (tPrev !== null && tAct !== null && interval !== null && interval > 0) crSt = (tPrev - tAct) / interval;
  const rates = [crLt, crSt].filter((r): r is number => r !== null);
  const crGoverning = rates.length ? Math.max(...rates) : null;

  let remainingLife: number | null = null;
  if (tAct !== null && tm !== null && crGoverning !== null && crGoverning > 0) {
    remainingLife = (tAct - tm) / crGoverning;
  }
  const halfLife = remainingLife !== null ? remainingLife / 2 : null;

  return { tPressure, tm, crLt, crSt, crGoverning, remainingLife, halfLife };
}

/** True when an entry carries ANY entered value (an entirely empty entry is
    not printed — the same rule the other report sections follow). */
export function pipingEntryHasValue(e: RlaPipingEntryInputs & { scheduleId?: string; moc?: string }): boolean {
  return [
    e.scheduleId, e.moc, e.designThickness, e.designPressure, e.outsideDiameter,
    e.stressValue, e.qualityFactor, e.weldJointFactor, e.coeffY, e.designTemperature,
    e.corrosionAllowance, e.tInitial, e.tPrevious, e.tActual, e.intervalYears,
  ].some((v) => String(v ?? "").trim() !== "");
}
