// Debug: run the RLE PDF generation in-process with a patched PDFDocument to
// find which call receives `undefined`.
const { execSync } = require("child_process");
// Build a temporary tsx runner via bun
const fs = require("fs");
const report = JSON.parse(execSync(`node -e "
const {PrismaClient}=require('@prisma/client');
const p=new PrismaClient({datasources:{db:{url:'file:'+process.cwd()+'/db/custom.db'}}});
p.pipelineInspection.findUnique({where:{id:'${process.argv[1]||"cmxqd38di000jrrz317wmj3z7"}'},include:{reportPhotos:true,measurements:true,linkDrawingInspectionLinks:{include:{drawing:true}}}}).then(r=>{console.log(JSON.stringify(r));return p.$disconnect()})
"`).toString());
console.log("report loaded:", report.reportNumber, "photos:", report.reportPhotos?.length);
