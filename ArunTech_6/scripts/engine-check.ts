// Engine regression check — the client workbook example ("10 Inch" sheet,
// 10"-Sch.20 column) must reproduce exactly: t 0.59 · tm 1.59 · CR 0.139 ·
// RL 25.25 · ½RL 12.62.
import { computePipingEntry } from "../src/lib/rla-piping-calc";

const entry = {
  id: "e1", scheduleId: "10\"-Sch.20", notation: "", moc: "ASTM A106 Gr.B",
  designThickness: "6.35", designPressure: "0.6", outsideDiameter: "273.05",
  stressValue: "138", qualityFactor: "1", weldJointFactor: "1", coeffY: "0.4",
  designTemperature: "45", corrosionAllowance: "1",
  tInitial: "6.35", tPrevious: "6.35", tActual: "5.1", intervalYears: "9", autoKey: "",
};
const r = computePipingEntry(entry as never);
const exp = { tPressure: 0.59, tm: 1.59, crLt: 0.139, crSt: 0.139, crGoverning: 0.139, remainingLife: 25.25, halfLife: 12.62 };
let ok = true;
for (const [k, v] of Object.entries(exp)) {
  const got = (r as Record<string, number | null>)[k];
  const pass = got !== null && Math.abs((got as number) - v) < 0.006;
  if (!pass) ok = false;
  console.log(`${pass ? "✓" : "✗"} ${k}: got=${got} expected≈${v}`);
}
console.log(ok ? "ENGINE OK" : "ENGINE MISMATCH");
process.exit(ok ? 0 : 1);
