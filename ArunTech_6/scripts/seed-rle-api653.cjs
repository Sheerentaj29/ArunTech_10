const { PrismaClient } = require("@prisma/client");
const p = new PrismaClient({ datasources: { db: { url: "file:" + process.cwd() + "/db/custom.db" } } });
const id = process.argv[2];
(async () => {
  const r = await p.pipelineInspection.findUnique({ where: { id }, select: { id: true, rleSiteObservation: true } });
  let blob = {};
  try { blob = JSON.parse(r.rleSiteObservation || "{}") || {}; } catch {}
  blob.api653 = {
    certification: {
      dateOfCertification: "2026-12-24",
      infoFields: [
        { id: "cf-l1", label: "Asset Number", value: "VSL-2024-001", locked: true },
        { id: "cf-l2", label: "Asset Description", value: "Horizontal Pressure Vessel", locked: true },
        { id: "cf-l3", label: "Location", value: "KFIP Plant", locked: true },
        { id: "cf-u1", label: "Inspection Lot", value: "LOT-77" },
      ],
      body: "RT1:" + JSON.stringify({ segs: [
        { t: "This is to certify that the equipment listed above has been examined in accordance with API 510 and found suitable for continued service until the next inspection date. " },
        { t: "Remaining life assessment was carried out on the shell and head components.", j: true },
      ] }),
    },
    status: {
      statement: "The present inspection status of the vessel is Active for one year from the date of certification.",
      rows: [
        { id: "sr-l1", particulars: "Present Inspection Status", details: "Active for one year", locked: true },
        { id: "sr-l2", particulars: "Next Inspection Interval", details: "12 months", locked: true },
        { id: "sr-l3", particulars: "One Year Follow-up UT Inspection", details: "Yes", locked: true },
        { id: "sr-l4", particulars: "Remaining Life of Vessel (Minimum)", details: "15.2 years", locked: true },
      ],
    },
    signature: {
      inspectorName: "Priya Admin",
      designation: "API 510 Inspector",
      certificateNumber: "API-510-4471",
      signaturePath: null,
      stampPath: null,
      sigScale: 1,
      stampScale: 1,
    },
  };
  await p.pipelineInspection.update({ where: { id }, data: { rleSiteObservation: JSON.stringify(blob) } });
  console.log("seeded api653 into", id);
  await p.$disconnect();
})().catch(e => { console.error(e); process.exit(1); });
