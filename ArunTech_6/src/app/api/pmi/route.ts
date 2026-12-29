// GET  /api/pmi  - list PMI reports for the reports history (filters: q,
//                  clientId, status; employees see only their own)
// POST /api/pmi  - create a new PMI report from the form's first save
// Mirrors /api/borescope and /api/hardness — the detail route lives at
// /api/pmi/[id]. Only the PMI module is touched; no other family changes.

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { normalizePmiFormState, defaultPmiFormState, PMI_REPORT_TYPE } from "@/lib/pmi-form";

export async function GET(req: NextRequest) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const clientId = searchParams.get("clientId") ?? "";
  const status = searchParams.get("status") ?? "";
  const q = (searchParams.get("q") ?? "").trim();

  const where: Record<string, unknown> = { reportType: PMI_REPORT_TYPE };
  if (clientId) where.clientId = clientId;
  if (status) where.status = status;
  if (q) where.reportNumber = { contains: q };

  const isAdmin = session.dashboardRole === "ADMIN";
  if (!isAdmin) where.inspectorId = session.id;

  const items = await db.pmiInspection.findMany({
    where,
    include: {
      client: { select: { id: true, name: true } },
      plant: { select: { id: true, name: true, location: true } },
      inspector: { select: { id: true, name: true } },
    },
    orderBy: { updatedAt: "desc" },
    take: 500,
  });

  return NextResponse.json({ items });
}

export async function POST(req: NextRequest) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "Invalid body" }, { status: 400 });

  const reportNumber = (body.reportNumber ?? "").toString().trim();
  const clientId = (body.clientId ?? "").toString().trim();
  const plantId = (body.plantId ?? "").toString().trim() || null;
  const location = (body.location ?? "").toString().trim();
  const inspectorName = (body.inspectorName ?? "").toString().trim();

  if (!clientId) {
    return NextResponse.json({ error: "clientId is required" }, { status: 400 });
  }

  // Manual report number — the same policy as the other families: the user
  // types the exact report number to use; nothing is auto-renumbered.
  if (!reportNumber) {
    return NextResponse.json(
      { error: "Report number is required — please enter a report number" },
      { status: 400 },
    );
  }

  const client = await db.client.findUnique({ where: { id: clientId } });
  if (!client) return NextResponse.json({ error: "Client not found" }, { status: 400 });

  const dupe = await db.pmiInspection.findUnique({
    where: { clientId_reportNumber: { clientId, reportNumber } },
  });
  if (dupe) {
    return NextResponse.json(
      { error: `Report number '${reportNumber}' already exists for this client` },
      { status: 409 },
    );
  }

  const created = await db.pmiInspection.create({
    data: {
      reportNumber,
      reportType: PMI_REPORT_TYPE,
      clientId,
      plantId,
      location,
      inspectionDate: body.inspectionDate ? new Date(body.inspectionDate) : new Date(),
      inspectorId: session.id,
      inspectorName,
      status: "Draft",
      revisionNumber: 1,
      // Persist the form data the editor already collected at CREATION time
      // (same policy as /api/borescope and /api/hardness — storing defaults
      // here would wipe everything the user typed).
      formState: JSON.stringify(
        normalizePmiFormState(body.formState ?? defaultPmiFormState()),
      ),
    },
  });

  await recordAudit({
    userId: session.id,
    userName: session.name,
    action: "CREATE",
    entity: "PmiInspection",
    entityId: created.id,
    details: `Created PMI report ${created.reportNumber}`,
  });

  const full = await db.pmiInspection.findUnique({
    where: { id: created.id },
    include: {
      client: true,
      plant: true,
      inspector: { select: { id: true, name: true } },
      approvedBy: { select: { id: true, name: true } },
    },
  });
  return NextResponse.json(full, { status: 201 });
}
