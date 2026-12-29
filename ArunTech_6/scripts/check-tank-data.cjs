const { PrismaClient } = require("@prisma/client");
const p = new PrismaClient({ datasources: { db: { url: "file:" + process.cwd() + "/db/custom.db" } } });
(async () => {
  const reports = await p.pipelineInspection.findMany({
    where: { reportType: { in: ["TANK_RLA", "RLE"] } },
    select: { id: true, reportNumber: true, reportType: true, tankRlaData: true, rleSiteObservation: true, updatedAt: true },
    orderBy: { updatedAt: "desc" },
  });
  for (const r of reports) {
    console.log("=== " + r.reportType + " | " + r.reportNumber + " | updated " + r.updatedAt);
    if (r.reportType === "TANK_RLA" && r.tankRlaData) {
      const b = JSON.parse(r.tankRlaData);
      console.log("tech.shellThicknesses:", JSON.stringify(b.tech?.shellThicknesses?.map(s => ({ label: s.label, thk: s.thickness }))));
      console.log("utShells:", b.utShells?.map(s => ({ label: s.label, indH: s.individualHeightM, sd: s.allowableStressSd, nom: s.nominalThicknessMm })));
      console.log("tech.dia:", b.tech?.tankOuterDiameter, "G:", b.tech?.specificGravity, "JE:", b.tech?.jointEfficiency, "JEcustom:", b.tech?.jointEfficiencyCustom, "designLevel:", b.tech?.designLiquidLevel, "maxLevel:", b.tech?.maxLiquidLevel);
      console.log("certification date:", b.certification?.dateOfCertification, "| infoFields:", b.certification?.infoFields?.length, "| body len:", (b.certification?.body||"").length);
      console.log("status rows:", b.status?.rows?.length, "| statement len:", (b.status?.statement||"").length);
      console.log("signature:", JSON.stringify({n: b.signature?.inspectorName, d: b.signature?.designation, c: b.signature?.certificateNumber, sig: !!b.signature?.signaturePath, stamp: !!b.signature?.stampPath}));
    }
    if (r.reportType === "RLE") {
      console.log("rleSiteObservation keys:", r.rleSiteObservation ? Object.keys(JSON.parse(r.rleSiteObservation)) : null);
    }
  }
  await p.$disconnect();
})().catch(e => { console.error(e); process.exit(1); });
