const { PrismaClient } = require("@prisma/client");
const p = new PrismaClient({ datasources: { db: { url: "file:" + process.cwd() + "/db/custom.db" } } });
(async () => {
  const r = await p.pipelineInspection.findFirst({
    where: { reportNumber: "768" },
    select: { id: true, tankRlaData: true, hiddenSections: true },
  });
  const b = JSON.parse(r.tankRlaData);
  console.log("hiddenSections:", r.hiddenSections);
  console.log("tech shells:", JSON.stringify(b.tech.shellThicknesses));
  console.log("utShells (nom + indH + rows count):", JSON.stringify(b.utShells.map(s => ({ label: s.label, nom: s.nominalThickness, indH: s.individualHeightM, rows: s.rows?.length, locations: s.locations?.length }))));
  // Roof UT state
  console.log("roofUt:", JSON.stringify(b.roofUt, null, 1).slice(0, 800));
  // nozzle descriptions used
  console.log("nozzles:", JSON.stringify(b.nozzles?.map(n => ({ no: n.nozzleNo, desc: n.description, descC: n.descriptionCustom, size: n.size, sched: n.schedule }))));
  console.log("nozzleUt:", JSON.stringify(b.nozzleUt?.map(n => ({ no: n.nozzleNo, desc: n.description, size: n.size, sched: n.schedule, mat: n.material, nom: n.nominalThicknessMm }))));
  await p.$disconnect();
})().catch(e => { console.error(e); process.exit(1); });
