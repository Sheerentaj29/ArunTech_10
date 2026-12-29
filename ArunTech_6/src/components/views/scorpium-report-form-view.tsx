"use client";

// ─── Scorpium Report — editor ───
// Independent module (own storage at /api/scorpium; no other module touched).
// The workflow replicates the RLA Tank report family: the same orange
// circular step indicator, FOUR grouped steps and the standard bottom
// action bar on the final step:
//   Step 1 — Report Details (header + equipment details + sign-off)
//   Step 2 — Inspection Findings (Shell Details, Nozzles, Roof Plates —
//            all measurement tables, dynamic rows)
//   Step 3 — RLA Calculation (Minimum Required Thickness, Corrosion Rate
//            & Remaining Life, Safe Filling Height — LIVE calculated
//            tables driven by the Step-2 inputs; the calculation engine
//            is src/lib/scorpium-form.ts, implementing the client's
//            calculation workbook — NOT the RLA Tank formulas)
//   Step 4 — Findings & Photos (inspection photographs + calibration
//            certificates) → the standard bottom action bar.
// Every calculation recomputes automatically when a source value changes,
// and adding / deleting a shell, nozzle or roof plate updates every
// dependent table (shell references renumber automatically).
import { ClickableSteps } from "@/components/step-indicator";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Loader2,
  Plus,
  Trash2,
  Upload,
  Camera,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useAutosave, readAutosaveBackup } from "@/hooks/use-autosave";
import { AutosaveStatus } from "@/components/autosave-status";
import { ReportBottomActions } from "@/components/report-bottom-actions";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { MocSelect } from "@/components/moc-select";
import { extractUploadableFiles, pasteZoneHandlers, BrowseFilesButton } from "@/components/paste-upload";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AuthImage } from "@/components/auth-image";
import { useAppStore } from "@/lib/store";
import { apiFetch } from "@/lib/api-client";
import { resolveClientLogo } from "@/lib/client-logo-mapping";
import {
  defaultScorpiumFormState,
  normalizeScorpiumFormState,
  newScorpiumRowId,
  blankScorpiumShell,
  blankScorpiumNozzle,
  blankScorpiumRoofPlate,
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
  SCORPIUM_REMOVABLE_SECTIONS,
  type ScorpiumFormState,
  type ScorpiumShell,
  type ScorpiumNozzle,
  type ScorpiumRoofPlate,
} from "@/lib/scorpium-form";

interface ScorpiumPhotoRow {
  id: string;
  fileName: string;
  category: string;
  caption: string;
  fileSize?: number;
}

interface ScorpiumReportRecord {
  id: string;
  reportNumber: string;
  clientId: string;
  plantId: string | null;
  location: string | null;
  inspectionDate: string;
  status: string;
  revisionNumber: number;
  inspectorName: string;
  formState: string | null;
  approvedAt?: string | null;
  approvedByName?: string | null;
  client?: { id: string; name: string };
  plant?: { id: string; name: string; location: string | null } | null;
  photos?: ScorpiumPhotoRow[];
}

interface ClientOption {
  id: string;
  name: string;
  logoPath?: string | null;
  metro?: boolean;
  plants: Array<{ id: string; name: string; location: string | null }>;
}

// ─── Navigation — maximum FOUR steps, grouped like the RLA Tank family ───
const SCORPIUM_STEPS = [
  "Report Details",
  "Inspection Findings",
  "RLA Calculation",
  "Findings & Photos",
];

const SCORPIUM_SECTION_LABELS: Record<string, string> = Object.fromEntries(
  SCORPIUM_REMOVABLE_SECTIONS.map((s) => [s.key, s.label]),
);

// ─── Remove-section control (same presentation as the family) ───
function RemoveSectionButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <Button
      size="sm"
      variant="ghost"
      className="h-7 w-7 shrink-0 p-0 text-zinc-400 hover:bg-red-50 hover:text-red-600"
      title={`Remove "${label}" from the report — its content is kept and can be restored`}
      aria-label={`Remove section ${label}`}
      onClick={onClick}
    >
      <X className="h-4 w-4" />
    </Button>
  );
}

// ─── Read-only calculated cell — the automatic workbook values ───
function CalcCell({ value, strong }: { value: string; strong?: boolean }) {
  return (
    <div
      className={`flex h-8 items-center justify-center rounded border bg-muted/40 px-2 text-sm ${strong ? "font-semibold" : ""}`}
      title="Calculated automatically from the linked tables"
    >
      {value || <span className="text-zinc-400">–</span>}
    </div>
  );
}

// ─── Image pool section — the same upload UX as the family ───
function ScorpiumImagePoolSection({ title, description, itemNoun, photos, reportId, onFiles, onRemove, onReplace, onCaption, figureWord }: {
  title: string;
  description: string;
  itemNoun: string;
  photos: ScorpiumPhotoRow[];
  reportId: string | null;
  onFiles: (files: FileList | File[]) => void;
  onRemove: (photoId: string) => void;
  onReplace: (photoId: string, file: File) => void;
  onCaption: (photoId: string, caption: string) => void;
  figureWord: string;
}) {
  return (
    <div className="space-y-3">
      <div>
        <Label className="text-sm font-semibold">{title}</Label>
        <p className="text-[11px] text-muted-foreground">{description}</p>
      </div>
      <div
        {...pasteZoneHandlers((files) => onFiles(files))}
        className="border-2 border-dashed border-zinc-300 rounded-md p-6 text-center cursor-pointer hover:border-amber-400 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/50"
        onDragOver={(e) => { e.preventDefault(); }}
        onDrop={(e) => {
          e.preventDefault();
          if (e.dataTransfer.files) onFiles(e.dataTransfer.files);
        }}
      >
        <Camera className="mx-auto h-8 w-8 text-muted-foreground mb-2" />
        <p className="text-sm text-muted-foreground">
          Click here, then press Ctrl+V / ⌘V to paste — or drag and drop {itemNoun.toLowerCase()} here
        </p>
        <p className="text-xs text-muted-foreground mt-1">
          JPEG, PNG, WebP, GIF — max 10 MB each — as many as required
        </p>
        <div className="mt-2 flex items-center justify-center gap-2">
          <BrowseFilesButton
            onPick={(btn) =>
              btn
                .closest("[data-paste-zone]")
                ?.querySelector<HTMLInputElement>("input[data-zone-picker]")
                ?.click()
            }
          />
        </div>
        <input
          data-zone-picker="1"
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) onFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {photos.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {photos.map((photo, idx) => (
            <div key={photo.id} className="border rounded-md overflow-hidden">
              <div className="relative aspect-video bg-zinc-100">
                <AuthImage
                  src={reportId ? `/api/scorpium/${reportId}/photos/${photo.id}` : ""}
                  alt={photo.caption || photo.fileName}
                  className="w-full h-full object-contain"
                />
                <button
                  onClick={() => onRemove(photo.id)}
                  className="absolute top-1 right-1 bg-red-600 text-white rounded-full p-1 hover:bg-red-700 z-10"
                  title={`Remove ${itemNoun.toLowerCase()}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
              <div className="p-2 space-y-1">
                <p className="text-[11px] font-semibold text-zinc-700">
                  {figureWord} {idx + 1}
                </p>
                <Input
                  type="text"
                  className="text-xs h-7"
                  value={photo.caption}
                  onChange={(e) => onCaption(photo.id, e.target.value)}
                  placeholder="Caption (optional)"
                  onBlur={() => void persistCaption(reportId, photo.id, photo.caption)}
                />
                <div className="flex items-center justify-between">
                  <span className="text-[10px] text-muted-foreground truncate max-w-[55%]" title={photo.fileName}>
                    {photo.fileName}
                  </span>
                  <label className="cursor-pointer" tabIndex={0}
                    onPaste={(e) => {
                      const files = extractUploadableFiles(e.clipboardData);
                      if (!files.length) return;
                      e.preventDefault();
                      e.stopPropagation();
                      const f = files[0];
                      if (f) onReplace(photo.id, f);
                    }}>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) onReplace(photo.id, f);
                        e.currentTarget.value = "";
                      }}
                    />
                    <span className="inline-flex h-6 cursor-pointer items-center rounded border bg-background px-2 text-[10px] font-medium hover:bg-muted">
                      Replace
                    </span>
                  </label>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="flex justify-end gap-2 pt-2">
        <label className="cursor-pointer" tabIndex={0}
          onPaste={(e) => {
            const files = extractUploadableFiles(e.clipboardData);
            if (!files.length) return;
            e.preventDefault();
            e.stopPropagation();
            onFiles(files);
          }}>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) onFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <Button size="sm" asChild>
            <span>
              <Camera className="mr-2 h-4 w-4" /> Add {itemNoun} (+)
            </span>
          </Button>
        </label>
      </div>
    </div>
  );
}

// Caption persistence — PATCHed immediately on blur (the photo record owns
// the caption; the PDF reads the same field).
async function persistCaption(reportId: string | null, photoId: string, caption: string) {
  if (!reportId) return;
  try {
    await apiFetch(`/api/scorpium/${reportId}/photos/${photoId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ caption }),
    });
  } catch {
    // Silent — the caption stays editable locally and is retried on the
    // next blur (same behaviour as the other modules).
  }
}

export function ScorpiumReportFormView() {
  const { selectedScorpiumReportId, openScorpiumReport, setView, goToMyDashboard, refresh, user } = useAppStore();
  const { editingScorpiumReportId: editingScorpiumId, setEditingScorpiumReportId } = useAppStore();
  const [report, setReport] = useState<ScorpiumReportRecord | null>(null);
  const [form, setForm] = useState<ScorpiumFormState>(defaultScorpiumFormState());
  const [photos, setPhotos] = useState<Record<string, ScorpiumPhotoRow[]>>({
    PHOTO: [],
    CERTIFICATE: [],
    SIGN_PREPARED: [],
    SIGN_REVIEWED: [],
    SIGN_APPROVED: [],
  });

  // header fields
  const [reportNumber, setReportNumber] = useState("");
  const [clientId, setClientId] = useState("");
  const [plantId, setPlantId] = useState("");
  const [location, setLocation] = useState("");
  const [inspectionDate, setInspectionDate] = useState("");
  const [inspectorName, setInspectorName] = useState("");
  const [approvedAt, setApprovedAt] = useState<string | null>(null);

  // ── wizard + saves ──
  const [step, setStep] = useState(1);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [clients, setClients] = useState<ClientOption[]>([]);
  const pendingUploads = useRef<Array<{ category: string; file: File }>>([]);

  const updateForm = useCallback((patch: Partial<ScorpiumFormState>) => {
    setForm((f) => ({ ...f, ...patch }));
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const res = await apiFetch<{ items: ClientOption[] }>("/api/clients");
        setClients(res.items ?? []);
      } catch { /* dropdown stays empty */ }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectableClients = useMemo(() => {
    const standard = clients.filter((c) => !c.metro);
    const saved = clientId ? clients.find((c) => c.id === clientId) : undefined;
    if (saved && saved.metro && !standard.some((c) => c.id === saved.id)) {
      return [saved, ...standard];
    }
    return standard;
  }, [clients, clientId]);

  const plantsForClient = useMemo(
    () => clients.find((c) => c.id === clientId)?.plants ?? [],
    [clients, clientId],
  );

  function onClientChange(nextClientId: string) {
    const c = clients.find((cl) => cl.id === nextClientId);
    setClientId(nextClientId);
    const firstPlant = c?.plants[0];
    setPlantId(firstPlant?.id ?? "");
    setLocation(firstPlant?.location ?? "");
  }

  function onPlantChange(nextPlantId: string) {
    setPlantId(nextPlantId);
    const p = plantsForClient.find((pl) => pl.id === nextPlantId);
    setLocation(p?.location ?? "");
  }

  // ── load an existing report ──
  useEffect(() => {
    if (!editingScorpiumId) return;
    void (async () => {
      setLoading(true);
      setError("");
      try {
        const r = await apiFetch<ScorpiumReportRecord>(`/api/scorpium/${editingScorpiumId}`);
        setReport(r);
        setReportNumber(r.reportNumber);
        setClientId(r.clientId);
        setPlantId(r.plantId ?? "");
        setLocation(r.location ?? "");
        setInspectionDate((r.inspectionDate ?? "").slice(0, 10));
        setInspectorName(r.inspectorName ?? "");
        setApprovedAt(r.approvedAt ?? null);
        const loadedForm = normalizeScorpiumFormState(r.formState ? JSON.parse(r.formState) : {});
        setForm(loadedForm);
        setReportStatus(r.status ?? null);
        const serverSnap = JSON.stringify({ form: loadedForm, reportNumber: r.reportNumber, location: r.location ?? "", inspectionDate: (r.inspectionDate ?? "").slice(0, 10), inspectorName: r.inspectorName ?? "" });
        autosave.setBaseline(serverSnap);
        const backup = readAutosaveBackup(`aruntech:autosave:scorpium:${r.id}`);
        if (backup && backup.ts > Date.parse((r as { updatedAt?: string }).updatedAt ?? "") && backup.snapshot !== serverSnap) {
          try {
            const parsed = JSON.parse(backup.snapshot) as { form?: unknown; reportNumber?: string; location?: string; inspectionDate?: string; inspectorName?: string };
            if (parsed.reportNumber !== undefined) setReportNumber(parsed.reportNumber);
            if (parsed.location !== undefined) setLocation(parsed.location);
            if (parsed.inspectionDate !== undefined) setInspectionDate(parsed.inspectionDate.slice(0, 10));
            if (parsed.inspectorName !== undefined) setInspectorName(parsed.inspectorName);
            setForm(normalizeScorpiumFormState((parsed.form ?? {}) as Parameters<typeof normalizeScorpiumFormState>[0]));
            toast.success(`Recovered unsaved changes from ${new Date(backup.ts).toLocaleTimeString()} — saved automatically.`);
          } catch { /* corrupted backup — ignore */ }
        }
        const pools: Record<string, ScorpiumPhotoRow[]> = {
          PHOTO: [], CERTIFICATE: [], SIGN_PREPARED: [], SIGN_REVIEWED: [], SIGN_APPROVED: [],
        };
        for (const p of r.photos ?? []) {
          if (p.category in pools) {
            pools[p.category].push({ id: p.id, fileName: p.fileName, category: p.category, caption: p.caption ?? "", fileSize: p.fileSize });
          }
        }
        setPhotos(pools);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load report");
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingScorpiumId]);

  // ── save the header: POST creates, PUT updates ──
  async function saveHeader(opts?: { silent?: boolean }): Promise<string | null> {
    const quiet = opts?.silent === true;
    if (!reportNumber.trim()) { if (!quiet) toast.error("Report number is required — please enter a report number"); return null; }
    if (!clientId) { if (!quiet) toast.error("Client is required"); return null; }
    if (!plantId) { if (!quiet) toast.error("Plant Location is required"); return null; }
    setSaving(true);
    try {
      let id = editingScorpiumId;
      const payload = {
        reportNumber: reportNumber.trim(),
        clientId,
        plantId: plantId || null,
        location: location.trim(),
        inspectionDate,
        inspectorName: inspectorName.trim() || "",
        formState: form,
      };
      if (!id) {
        const created = await apiFetch<ScorpiumReportRecord>("/api/scorpium", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        id = created.id;
        setReportNumber(created.reportNumber);
        setEditingScorpiumReportId(id);
        setReport(created);
        if (!quiet) toast.success("Scorpion report created");
      } else {
        await apiFetch(`/api/scorpium/${id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      }
      if (pendingUploads.current.length > 0 && id) {
        const queued = pendingUploads.current;
        pendingUploads.current = [];
        for (const u of queued) await uploadOne(u.category, u.file, id);
      }
      return id;
    } catch (e) {
      if (!quiet) toast.error((e as Error).message ?? "Save failed");
      return null;
    } finally {
      setSaving(false);
    }
  }

  // ── application-wide autosave (debounced silent saves with a
  //    localStorage crash backup and an unobtrusive status pill) ──
  const [reportStatus, setReportStatus] = useState<string | null>(null);
  const AUTOSAVE_EDITABLE = ["Draft", "Returned for Revision", "Changes Pending Review"];
  const autosaveSnapshot = useMemo(
    () => JSON.stringify({ form, reportNumber, location, inspectionDate, inspectorName }),
    [form, reportNumber, location, inspectionDate, inspectorName],
  );
  const autosave = useAutosave({
    enabled:
      Boolean(editingScorpiumId) &&
      (!reportStatus || AUTOSAVE_EDITABLE.includes(reportStatus)) &&
      Boolean(reportNumber.trim()) && Boolean(clientId) && Boolean(plantId),
    snapshot: autosaveSnapshot,
    save: () => saveHeader({ silent: true }).then((savedId) => Boolean(savedId)),
    storageKey: editingScorpiumId ? `aruntech:autosave:scorpium:${editingScorpiumId}` : null,
    debounceMs: 1200,
  });

  // ── per-table save: persist the current form without navigating ──
  const [savingTable, setSavingTable] = useState<string | null>(null);
  async function saveTableNow(label: string) {
    setSavingTable(label);
    try {
      const id = editingScorpiumId ?? (await saveHeader());
      if (!id) return;
      await apiFetch(`/api/scorpium/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportNumber: reportNumber.trim(),
          clientId,
          plantId: plantId || null,
          location: location.trim(),
          inspectionDate,
          inspectorName: inspectorName.trim() || "",
          formState: form,
        }),
      });
    } catch (e) {
      toast.error((e as Error).message ?? "Save failed");
    } finally {
      setSavingTable(null);
    }
  }

  // ── image helpers ──
  function validateUploadFile(file: File): string | null {
    if (!file.type.startsWith("image/")) {
      return `"${file.name}" is not an image file. Allowed: PNG, JPG, JPEG, WebP, GIF.`;
    }
    if (file.size > 10 * 1024 * 1024) return `"${file.name}" is too large (max 10 MB).`;
    return null;
  }

  async function uploadOne(category: string, file: File, reportId: string, replacePhotoId?: string): Promise<void> {
    const problem = validateUploadFile(file);
    if (problem) { toast.error(problem); return; }
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("caption", "");
      fd.append("category", category);
      if (replacePhotoId) fd.append("replacePhotoId", replacePhotoId);
      const token = typeof window !== "undefined" ? window.localStorage.getItem("ira_session_token") : null;
      const res = await fetch(`/api/scorpium/${reportId}/photos`, {
        method: "POST",
        body: fd,
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error ?? "Upload failed");
      }
      const photo = await res.json();
      setPhotos((ps) => {
        const pool = ps[category] ?? [];
        return {
          ...ps,
          [category]: replacePhotoId
            ? pool.map((p) => p.id === replacePhotoId
                ? { id: photo.id, fileName: photo.fileName, category, caption: photo.caption ?? "" }
                : p)
            : [...pool, { id: photo.id, fileName: photo.fileName, category, caption: photo.caption ?? "" }],
        };
      });
      toast.success(replacePhotoId ? `Replaced with "${file.name}"` : `Uploaded "${file.name}"`);
    } catch (e) {
      toast.error(`${replacePhotoId ? "Replace" : "Upload"} failed for "${file.name}": ${(e as Error).message}`);
    }
  }

  async function removePhoto(category: string, photoId: string) {
    try {
      await apiFetch(`/api/scorpium/${editingScorpiumId}/photos/${photoId}`, { method: "DELETE" });
      setPhotos((ps) => ({ ...ps, [category]: (ps[category] ?? []).filter((p) => p.id !== photoId) }));
      toast.success("Removed");
    } catch (e) {
      toast.error((e as Error).message ?? "Delete failed");
    }
  }

  // Queue uploads for a not-yet-saved report, then store them at first save.
  function queueOrUpload(category: string, files: FileList | File[]) {
    if (category.startsWith("CERT")) {
      const existing = (photos[category] ?? []).length
        + pendingUploads.current.filter((q) => (q as { category?: string }).category === category).length;
      const allowed = Math.max(0, 2 - existing);
      const all = Array.from(files);
      if (allowed === 0) { toast.error("A certificate section holds a maximum of two certificates — replace or remove one first."); return; }
      if (all.length > allowed) toast.error(`A certificate section holds a maximum of two certificates — the first ${allowed} file(s) were kept.`);
      files = all.slice(0, allowed);
    }
    for (const f of Array.from(files)) {
      const problem = validateUploadFile(f);
      if (problem) { toast.error(problem); continue; }
      if (editingScorpiumId) {
        void uploadOne(category, f, editingScorpiumId);
      } else {
        pendingUploads.current.push({ category, file: f });
      }
    }
    if (!editingScorpiumId) {
      toast.info(`${Array.from(files).length} image(s) kept — fill Report Number, Client and Plant Location, then Save to store them.`);
    }
  }

  // ── wizard navigation ──
  async function proceedToNext() {
    const id = await saveHeader();
    if (!id) return;
    setStep((s) => Math.min(s + 1, SCORPIUM_STEPS.length));
  }

  async function backToPrevious() {
    setStep((s) => Math.max(s - 1, 1));
  }

  function openReview() {
    if (report) openScorpiumReport(report.id);
    else if (editingScorpiumId) openScorpiumReport(editingScorpiumId);
  }

  // ═══ LIVE CALCULATION VALUES (recomputed from the current state) ═══
  // Every table below reads these — a change in ANY source field updates
  // every dependent value automatically (no stale references).
  const total = totalShellHeight(form.shells);

  // ═══ Shell rows — dynamic add / delete; dependent tables renumber ═══
  function addShell() {
    setForm((f) => ({ ...f, shells: [...f.shells, blankScorpiumShell()] }));
  }
  function patchShell(id: string, patch: Partial<ScorpiumShell>) {
    setForm((f) => ({
      ...f,
      shells: f.shells.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    }));
  }
  function removeShell(id: string) {
    setForm((f) => {
      if (f.shells.length <= 1) return f; // one shell row always stays
      return { ...f, shells: f.shells.filter((s) => s.id !== id) };
    });
  }

  // ═══ Nozzle rows — dynamic add / delete ═══
  function addNozzle() {
    setForm((f) => ({ ...f, nozzles: [...f.nozzles, blankScorpiumNozzle()] }));
  }
  function patchNozzle(id: string, patch: Partial<ScorpiumNozzle>) {
    setForm((f) => ({
      ...f,
      nozzles: f.nozzles.map((n) => (n.id === id ? { ...n, ...patch } : n)),
    }));
  }
  function removeNozzle(id: string) {
    setForm((f) => ({ ...f, nozzles: f.nozzles.filter((n) => n.id !== id) }));
  }

  // ═══ Roof plate rows — dynamic add / delete ═══
  function addRoofPlate() {
    setForm((f) => ({
      ...f,
      roofPlates: [...f.roofPlates, blankScorpiumRoofPlate(f.roofPlates.length + 1)],
    }));
  }
  function patchRoofPlate(id: string, patch: Partial<ScorpiumRoofPlate>) {
    setForm((f) => ({
      ...f,
      roofPlates: f.roofPlates.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    }));
  }
  function removeRoofPlate(id: string) {
    setForm((f) => ({ ...f, roofPlates: f.roofPlates.filter((r) => r.id !== id) }));
  }

  // ═══ STEP 1 — REPORT DETAILS + SIGN-OFF ═══
  function renderStep1() {
    const selectedClient = clients.find((c) => c.id === clientId);
    return (
      <div className="space-y-4">
        {/* ─── LOGO BANNER — ArunTech logo LEFT, client logo RIGHT ─── */}
        <div className="flex items-center justify-between">
          <div className="flex items-center justify-center border border-zinc-300 overflow-hidden bg-white" style={{ width: "140px", height: "70px" }}>
            <AuthImage
              src="/api/settings/service-logo"
              alt="Aruntech Logo"
              className="max-w-[92%] max-h-[88%] w-auto h-auto object-contain"
            />
          </div>
          <div className="flex items-center justify-center border border-zinc-300 overflow-hidden bg-white" style={{ width: "140px", height: "70px" }}>
            {(() => {
              if (!selectedClient) {
                return <span className="text-[10px] text-zinc-500 text-center">Select a client<br />to preview logo</span>;
              }
              const mappedLogoFile = resolveClientLogo(selectedClient.name);
              if (mappedLogoFile) {
                return (
                  <AuthImage
                    src={`/api/client-logo/${mappedLogoFile}`}
                    alt={`${selectedClient.name} Logo`}
                    className="max-w-[92%] max-h-[88%] w-auto h-auto object-contain"
                  />
                );
              } else if (selectedClient.logoPath) {
                return (
                  <AuthImage
                    src={`/api/clients/${selectedClient.id}/logo`}
                    alt={`${selectedClient.name} Logo`}
                    className="max-w-[92%] max-h-[88%] w-auto h-auto object-contain"
                  />
                );
              }
              return (
                <span className="text-[10px] text-zinc-500 text-center">
                  {selectedClient.name.slice(0, 24)}<br />Client Logo
                </span>
              );
            })()}
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Report Header</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-2">
              <Label>Report Number *</Label>
              <Input
                value={reportNumber}
                onChange={(e) => setReportNumber(e.target.value.toUpperCase())}
                placeholder="e.g. SCP/001 — type your own report number"
              />
            </div>
            <div className="space-y-2">
              <Label>Client *</Label>
              <Select value={clientId} onValueChange={onClientChange}>
                <SelectTrigger><SelectValue placeholder="Select Client" /></SelectTrigger>
                <SelectContent>
                  {selectableClients.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Plant Location *</Label>
              <Select value={plantId} onValueChange={onPlantChange} disabled={!clientId}>
                <SelectTrigger><SelectValue placeholder="Select plant" /></SelectTrigger>
                <SelectContent>
                  {plantsForClient.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name} {p.location ? `· ${p.location}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Inspection Date</Label>
              <Input type="date" value={inspectionDate} onChange={(e) => setInspectionDate(e.target.value)} className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Inspector Name</Label>
              <Input value={inspectorName} onChange={(e) => setInspectorName(e.target.value)} placeholder="Defaults to your account name" className="text-sm" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Equipment Details</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-2">
              <Label>Unit Name</Label>
              <Input value={form.unitName} onChange={(e) => updateForm({ unitName: e.target.value })} placeholder="Unit / area name" className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Equipment Description</Label>
              <Input value={form.equipmentDescription} onChange={(e) => updateForm({ equipmentDescription: e.target.value })} placeholder="Equipment description" className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Identification Number</Label>
              <Input value={form.identificationNumber} onChange={(e) => updateForm({ identificationNumber: e.target.value })} placeholder="Identification number" className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Material of Construction (MOC)</Label>
              <MocSelect value={form.materialOfConstruction} onChange={(v) => updateForm({ materialOfConstruction: v })} />
            </div>
            <div className="space-y-2">
              <Label>Applicable Standard</Label>
              <Input value={form.applicableStandard} onChange={(e) => updateForm({ applicableStandard: e.target.value })} placeholder="e.g. API 650, 8.3.1 and 8.3.2 & Annex U" className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Standard Edition</Label>
              <Input value={form.standardEdition} onChange={(e) => updateForm({ standardEdition: e.target.value })} placeholder="e.g. 2018" className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Inspection From Date</Label>
              <Input type="date" value={form.fromDate} onChange={(e) => updateForm({ fromDate: e.target.value })} className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Inspection To Date</Label>
              <Input type="date" value={form.toDate} onChange={(e) => updateForm({ toDate: e.target.value })} className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Asset Number</Label>
              <Input value={form.assetNumber} onChange={(e) => updateForm({ assetNumber: e.target.value })} placeholder="Printed above the calculation tables" className="text-sm" />
            </div>
            <div className="space-y-2">
              <Label>Minimum Thickness Limit tmin (mm)</Label>
              <Input value={form.tminLimitMm} onChange={(e) => updateForm({ tminLimitMm: e.target.value })} placeholder="Workbook default: 2.5" className="text-sm" />
            </div>
          </CardContent>
        </Card>

        {/* ─── SIGN-OFF — Prepared By / Reviewed By / Approved By ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Sign-Off — Prepared By / Reviewed By / Approved By</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-3">
            {([
              { key: "signPrepared", label: "Prepared By", cat: "SIGN_PREPARED" },
              { key: "signReviewed", label: "Reviewed By", cat: "SIGN_REVIEWED" },
              { key: "signApproved", label: "Approved By", cat: "SIGN_APPROVED" },
            ] as const).map(({ key, label, cat }) => {
              const sig = (photos[cat] ?? [])[0];
              const so = form[key];
              return (
                <div key={key} className="flex flex-col space-y-2 rounded-md border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-xs font-semibold">{label}</Label>
                    <label
                      className="shrink-0 cursor-pointer rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100"
                      title={`Upload the ${label} signature scan`}
                      tabIndex={0}
                      onPaste={(e) => {
                        const files = extractUploadableFiles(e.clipboardData);
                        if (!files.length) return;
                        e.preventDefault();
                        e.stopPropagation();
                        const f = files[0];
                        if (!f) return;
                        if (!editingScorpiumId) {
                          toast.error("Save the report first (Client + Plant Location), then upload signatures.");
                          return;
                        }
                        void uploadOne(cat, f, editingScorpiumId);
                      }}
                    >
                      <Upload className="mr-1 inline h-3 w-3" />
                      {sig ? "Replace" : "Upload Signature"}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          e.currentTarget.value = "";
                          if (!editingScorpiumId) {
                            toast.error("Save the report first (Client + Plant Location), then upload signatures.");
                            return;
                          }
                          void uploadOne(cat, f, editingScorpiumId);
                        }}
                      />
                    </label>
                  </div>
                  {sig && editingScorpiumId ? (
                    <div className="relative flex h-20 items-center justify-center overflow-hidden rounded border bg-white">
                      <AuthImage
                        src={`/api/scorpium/${editingScorpiumId}/photos/${sig.id}`}
                        alt={`${label} signature`}
                        className="max-h-full max-w-full object-contain"
                      />
                      <button
                        type="button"
                        title="Remove signature"
                        className="absolute right-1 top-1 rounded-full bg-white/90 p-1 text-zinc-600 shadow hover:text-red-600"
                        onClick={() => void removePhoto(cat, sig.id)}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex h-20 items-center justify-center rounded border border-dashed text-xs text-zinc-400">
                      No signature uploaded
                    </div>
                  )}
                  <div className="space-y-1">
                    <Label className="text-xs">Name</Label>
                    <Input
                      value={so.name}
                      onChange={(e) => updateForm({ [key]: { ...so, name: e.target.value } } as Partial<ScorpiumFormState>)}
                      className="text-sm"
                      placeholder="Name"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Designation</Label>
                    <Input
                      value={so.designation}
                      onChange={(e) => updateForm({ [key]: { ...so, designation: e.target.value } } as Partial<ScorpiumFormState>)}
                      className="text-sm"
                      placeholder="Designation"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Date</Label>
                    <Input
                      type="date"
                      value={so.date}
                      onChange={(e) => updateForm({ [key]: { ...so, date: e.target.value } } as Partial<ScorpiumFormState>)}
                      className="text-sm"
                    />
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" onClick={backToPrevious} disabled={saving || step === 1}><ArrowLeft className="mr-2 h-4 w-4" /> Previous Page</Button>
          <Button onClick={() => void proceedToNext()} disabled={saving}>
            Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  }

  // ═══ STEP 2 — INSPECTION FINDINGS (measurement tables) ═══
  function renderStep2() {
    return (
      <div className="space-y-4">
        {/* ─── SHELL DETAILS — dynamic shell courses ─── */}
        {!form.hiddenSections.includes("shellDetails") ? (
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-base">1. Shell Details</CardTitle>
            <RemoveSectionButton
              label={SCORPIUM_SECTION_LABELS.shellDetails}
              onClick={() => updateForm({ hiddenSections: [...form.hiddenSections, "shellDetails"] })}
            />
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-muted-foreground">
              Total Shell Height, Shell Height from Bottom Ht and % of Wall Loss are calculated automatically from the entered values.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1080px] border text-sm">
                <thead>
                  <tr>
                    <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Shell</th>
                    <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Shell Dia. (m)</th>
                    <th className="w-28 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Total Shell Height (m)</th>
                    <th className="w-28 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Individual Shell Height (m)</th>
                    <th className="w-32 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Shell Bottom Level from Bottom Base Plate (m)</th>
                    <th className="w-28 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Shell Height from Bottom Ht (m)</th>
                    <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Nominal Thickness (mm)</th>
                    <th className="w-28 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Observed Min. Thk. (mm)</th>
                    <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">% of Wall Loss</th>
                    <th className="w-16 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Remove</th>
                  </tr>
                </thead>
                <tbody>
                  {form.shells.map((s, i) => (
                    <tr key={s.id}>
                      <td className="border px-2 py-1.5 text-center text-sm font-medium">Shell-{i + 1}</td>
                      <td className="border px-2 py-1.5">
                        <Input value={s.diaM} onChange={(e) => patchShell(s.id, { diaM: e.target.value })} placeholder="4.2" className="h-8 text-sm" />
                      </td>
                      <td className="border px-2 py-1.5">
                        {i === 0 ? (
                          <CalcCell value={fixed(total, 1)} strong />
                        ) : (
                          <div className="flex h-8 items-center justify-center text-xs text-zinc-400">↑</div>
                        )}
                      </td>
                      <td className="border px-2 py-1.5">
                        <Input value={s.individualHeightM} onChange={(e) => patchShell(s.id, { individualHeightM: e.target.value })} placeholder="2" className="h-8 text-sm" />
                      </td>
                      <td className="border px-2 py-1.5">
                        <Input value={s.bottomLevelM} onChange={(e) => patchShell(s.id, { bottomLevelM: e.target.value })} placeholder="0" className="h-8 text-sm" />
                      </td>
                      <td className="border px-2 py-1.5">
                        <CalcCell value={fixed(shellHeightFromBottom(s), 1)} />
                      </td>
                      <td className="border px-2 py-1.5">
                        <Input value={s.nominalThkMm} onChange={(e) => patchShell(s.id, { nominalThkMm: e.target.value })} placeholder="8" className="h-8 text-sm" />
                      </td>
                      <td className="border px-2 py-1.5">
                        <Input value={s.observedMinThkMm} onChange={(e) => patchShell(s.id, { observedMinThkMm: e.target.value })} placeholder="7.6" className="h-8 text-sm" />
                      </td>
                      <td className="border px-2 py-1.5">
                        <CalcCell value={pct(shellWallLoss(s), 2)} />
                      </td>
                      <td className="border px-1 py-1 text-center">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs text-red-600"
                          disabled={form.shells.length <= 1}
                          onClick={() => removeShell(s.id)}
                          title="Remove Shell (−)"
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" className="h-8" onClick={addShell}>
                <Plus className="mr-1 h-3.5 w-3.5" /> Add Shell (+)
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Adding or deleting a shell updates every dependent calculation table (Minimum Required Thickness, CR &amp; RLA, Safe Filling Height) automatically — shell references renumber with no broken links.
            </p>
          </CardContent>
        </Card>
        ) : null}

        {/* ─── NOZZLES — dynamic rows ─── */}
        {!form.hiddenSections.includes("nozzles") ? (
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-base">2. Nozzles</CardTitle>
            <RemoveSectionButton
              label={SCORPIUM_SECTION_LABELS.nozzles}
              onClick={() => updateForm({ hiddenSections: [...form.hiddenSections, "nozzles"] })}
            />
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-muted-foreground">
              Min Thk is the smallest numeric reading of the four clock positions (blank / N/A readings are ignored); % of Wall Loss = (Nom − Min) / Nom, rounded to a whole percent — a negative loss shows &ldquo;–&rdquo;.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1080px] border text-sm">
                <thead>
                  <tr>
                    <th className="w-20 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Nozzle</th>
                    <th className="w-44 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Nozzle Description</th>
                    <th className="w-20 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Pipe Size (inch)</th>
                    <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Schedule</th>
                    <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Nom. Thk. (mm)</th>
                    <th className="w-20 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">12&apos; o Clock</th>
                    <th className="w-20 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">3&apos; o Clock</th>
                    <th className="w-20 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">6&apos; o Clock</th>
                    <th className="w-20 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">9&apos; o Clock</th>
                    <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Min Thk (mm)</th>
                    <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">% of Wall Loss</th>
                    <th className="w-16 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Remove</th>
                  </tr>
                </thead>
                <tbody>
                  {form.nozzles.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="border px-3 py-4 text-center text-xs text-muted-foreground">
                        No nozzle rows yet — add the first nozzle with &ldquo;Add Nozzle (+)&rdquo; below.
                      </td>
                    </tr>
                  ) : null}
                  {form.nozzles.map((n) => (
                    <tr key={n.id}>
                      <td className="border px-2 py-1.5">
                        <Input value={n.nozzleId} onChange={(e) => patchNozzle(n.id, { nozzleId: e.target.value })} placeholder="N1" className="h-8 text-sm" />
                      </td>
                      <td className="border px-2 py-1.5">
                        <Input value={n.description} onChange={(e) => patchNozzle(n.id, { description: e.target.value })} placeholder="Description" className="h-8 text-sm" />
                      </td>
                      <td className="border px-2 py-1.5">
                        <Input value={n.pipeSize} onChange={(e) => patchNozzle(n.id, { pipeSize: e.target.value })} placeholder='6"' className="h-8 text-sm" />
                      </td>
                      <td className="border px-2 py-1.5">
                        <Input value={n.schedule} onChange={(e) => patchNozzle(n.id, { schedule: e.target.value })} placeholder="Sch.40" className="h-8 text-sm" />
                      </td>
                      <td className="border px-2 py-1.5">
                        <Input value={n.nominalThkMm} onChange={(e) => patchNozzle(n.id, { nominalThkMm: e.target.value })} placeholder="7.11" className="h-8 text-sm" />
                      </td>
                      <td className="border px-2 py-1.5">
                        <Input value={n.at12} onChange={(e) => patchNozzle(n.id, { at12: e.target.value })} className="h-8 text-sm" />
                      </td>
                      <td className="border px-2 py-1.5">
                        <Input value={n.at3} onChange={(e) => patchNozzle(n.id, { at3: e.target.value })} className="h-8 text-sm" />
                      </td>
                      <td className="border px-2 py-1.5">
                        <Input value={n.at6} onChange={(e) => patchNozzle(n.id, { at6: e.target.value })} className="h-8 text-sm" />
                      </td>
                      <td className="border px-2 py-1.5">
                        <Input value={n.at9} onChange={(e) => patchNozzle(n.id, { at9: e.target.value })} className="h-8 text-sm" />
                      </td>
                      <td className="border px-2 py-1.5">
                        <CalcCell value={fixed(nozzleMinThk(n), 2)} />
                      </td>
                      <td className="border px-2 py-1.5">
                        <CalcCell value={nozzleWallLoss(n) !== null ? `${nozzleWallLoss(n)}%` : ""} />
                      </td>
                      <td className="border px-1 py-1 text-center">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs text-red-600"
                          onClick={() => removeNozzle(n.id)}
                          title="Remove Nozzle (−)"
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" className="h-8" onClick={addNozzle}>
                <Plus className="mr-1 h-3.5 w-3.5" /> Add Nozzle (+)
              </Button>
            </div>
          </CardContent>
        </Card>
        ) : null}

        {/* ─── ROOF PLATES — dynamic rows ─── */}
        {!form.hiddenSections.includes("roofPlates") ? (
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-base">3. Roof Plates</CardTitle>
            <RemoveSectionButton
              label={SCORPIUM_SECTION_LABELS.roofPlates}
              onClick={() => updateForm({ hiddenSections: [...form.hiddenSections, "roofPlates"] })}
            />
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-muted-foreground">
              UT readings are taken at 0° / 12, 90° / 3, 180° / 6 and 270° / 9 o&apos;clock. Min.Thk and % of Wall Loss (two decimals) are automatic.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] border text-sm">
                <thead>
                  <tr>
                    <th className="w-28 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Component</th>
                    <th className="w-36 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Description</th>
                    <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Nom. Thk. (mm)</th>
                    <th className="w-28 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">0° / 12&apos; o Clock</th>
                    <th className="w-28 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">90° / 3&apos; o Clock</th>
                    <th className="w-28 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">180° / 6&apos; o Clock</th>
                    <th className="w-28 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">270° / 9&apos; o Clock</th>
                    <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Min.Thk (mm)</th>
                    <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">% of Wall Loss</th>
                    <th className="w-16 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Remove</th>
                  </tr>
                </thead>
                <tbody>
                  {form.roofPlates.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="border px-3 py-4 text-center text-xs text-muted-foreground">
                        No roof plate rows yet — add the first row with &ldquo;Add Roof Plate (+)&rdquo; below.
                      </td>
                    </tr>
                  ) : null}
                  {form.roofPlates.map((r) => (
                    <tr key={r.id}>
                      <td className="border px-2 py-1.5">
                        <Input value={r.component} onChange={(e) => patchRoofPlate(r.id, { component: e.target.value })} placeholder="Roof Plate" className="h-8 text-sm" />
                      </td>
                      <td className="border px-2 py-1.5">
                        <Input value={r.description} onChange={(e) => patchRoofPlate(r.id, { description: e.target.value })} placeholder="Roof Plate 1" className="h-8 text-sm" />
                      </td>
                      <td className="border px-2 py-1.5">
                        <Input value={r.nominalThkMm} onChange={(e) => patchRoofPlate(r.id, { nominalThkMm: e.target.value })} placeholder="8.00" className="h-8 text-sm" />
                      </td>
                      <td className="border px-2 py-1.5">
                        <Input value={r.at0} onChange={(e) => patchRoofPlate(r.id, { at0: e.target.value })} className="h-8 text-sm" />
                      </td>
                      <td className="border px-2 py-1.5">
                        <Input value={r.at90} onChange={(e) => patchRoofPlate(r.id, { at90: e.target.value })} className="h-8 text-sm" />
                      </td>
                      <td className="border px-2 py-1.5">
                        <Input value={r.at180} onChange={(e) => patchRoofPlate(r.id, { at180: e.target.value })} className="h-8 text-sm" />
                      </td>
                      <td className="border px-2 py-1.5">
                        <Input value={r.at270} onChange={(e) => patchRoofPlate(r.id, { at270: e.target.value })} className="h-8 text-sm" />
                      </td>
                      <td className="border px-2 py-1.5">
                        <CalcCell value={fixed(roofMinThk(r), 2)} />
                      </td>
                      <td className="border px-2 py-1.5">
                        <CalcCell value={pct(roofWallLoss(r), 2)} />
                      </td>
                      <td className="border px-1 py-1 text-center">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs text-red-600"
                          onClick={() => removeRoofPlate(r.id)}
                          title="Remove Roof Plate (−)"
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" className="h-8" onClick={addRoofPlate}>
                <Plus className="mr-1 h-3.5 w-3.5" /> Add Roof Plate (+)
              </Button>
            </div>
          </CardContent>
        </Card>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" onClick={backToPrevious} disabled={saving}><ArrowLeft className="mr-2 h-4 w-4" /> Previous Page</Button>
          <Button onClick={() => void proceedToNext()} disabled={saving}>
            Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  }

  // ═══ STEP 3 — RLA CALCULATION (live calculated tables) ═══
  function renderStep3() {
    return (
      <div className="space-y-4">
        <p className="text-xs text-muted-foreground">
          Every value on this step is calculated automatically from the Step-2 tables and the per-shell inputs below — nothing needs to be typed twice. Edit the source values on Step 2 (or the Sd / G / CA / E / Years inputs) and the tables update instantly.
        </p>

        {/* ─── MINIMUM REQUIRED THICKNESS (Tank Design Details) ─── */}
        {!form.hiddenSections.includes("minRequired") ? (
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-base">4. Minimum Required Thickness (Tank Design Details)</CardTitle>
            <RemoveSectionButton
              label={SCORPIUM_SECTION_LABELS.minRequired}
              onClick={() => updateForm({ hiddenSections: [...form.hiddenSections, "minRequired"] })}
            />
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] border text-sm">
                <thead>
                  <tr>
                    <th className="min-w-[260px] border bg-[#f1f4f9] px-2 py-2 text-left text-xs font-semibold">Tank Design Details</th>
                    <th className="w-16 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Unit</th>
                    {form.shells.map((_, i) => (
                      <th key={i} className="w-28 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Shell-{i + 1}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="border px-2 py-1.5 text-sm">Diameter</td>
                    <td className="border px-2 py-1.5 text-center text-sm">D</td>
                    {form.shells.map((s) => (
                      <td key={s.id} className="border px-2 py-1.5">
                        <Input value={s.diaM} onChange={(e) => patchShell(s.id, { diaM: e.target.value })} className="h-8 text-sm" placeholder="m" />
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="border px-2 py-1.5 text-sm">Height (From Total Height to Particular Shell Bottom Level)</td>
                    <td className="border px-2 py-1.5 text-center text-sm">H</td>
                    {form.shells.map((s) => (
                      <td key={s.id} className="border px-2 py-1.5"><CalcCell value={fixed(designHeight(s, total), 1)} /></td>
                    ))}
                  </tr>
                  <tr>
                    <td className="border px-2 py-1.5 text-sm">SP.Gravity</td>
                    <td className="border px-2 py-1.5 text-center text-sm">G</td>
                    {form.shells.map((s) => (
                      <td key={s.id} className="border px-2 py-1.5">
                        <Input value={s.g} onChange={(e) => patchShell(s.id, { g: e.target.value })} className="h-8 text-sm" placeholder="1.18" />
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="border px-2 py-1.5 text-sm">Allowable Stress for Design Condition (API 650, Table 5.2a) in SI Units</td>
                    <td className="border px-2 py-1.5 text-center text-sm">Sd</td>
                    {form.shells.map((s) => (
                      <td key={s.id} className="border px-2 py-1.5">
                        <Input value={s.sdMpa} onChange={(e) => patchShell(s.id, { sdMpa: e.target.value })} className="h-8 text-sm" placeholder="MPa" />
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="border px-2 py-1.5 text-sm">Corrosion Allowance</td>
                    <td className="border px-2 py-1.5 text-center text-sm">CA</td>
                    {form.shells.map((s) => (
                      <td key={s.id} className="border px-2 py-1.5">
                        <Input value={s.caMm} onChange={(e) => patchShell(s.id, { caMm: e.target.value })} className="h-8 text-sm" placeholder="0" />
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="border bg-muted/30 px-2 py-1.5 text-sm font-semibold">Minimum required thickness — td = (4.9 × D × (H − 0.3) × G) / Sd + CA</td>
                    <td className="border bg-muted/30 px-2 py-1.5 text-center text-sm font-semibold">td</td>
                    {form.shells.map((s) => (
                      <td key={s.id} className="border bg-muted/30 px-2 py-1.5"><CalcCell value={fixed(minRequiredThickness(s, total), 2)} strong /></td>
                    ))}
                  </tr>
                  <tr>
                    <td className="border px-2 py-1.5 text-sm">{form.tminLimitMm.trim() ? `tmin not less than ${form.tminLimitMm.trim()} mm` : "tmin not less than 2.5 mm"}</td>
                    <td className="border px-2 py-1.5 text-center text-sm" />
                    {form.shells.map((s) => (
                      <td key={s.id} className="border px-2 py-1.5"><CalcCell value={form.tminLimitMm.trim()} /></td>
                    ))}
                  </tr>
                  <tr>
                    <td className="border bg-muted/30 px-2 py-1.5 text-sm font-semibold">Required thickness for later calculations — greater of td and the tmin limit</td>
                    <td className="border bg-muted/30 px-2 py-1.5 text-center text-sm font-semibold">treq</td>
                    {form.shells.map((s) => (
                      <td key={s.id} className="border bg-muted/30 px-2 py-1.5"><CalcCell value={fixed(requiredThickness(s, form, total), 2)} strong /></td>
                    ))}
                  </tr>
                  <tr>
                    <td className="border px-2 py-1.5 text-sm">Design Thickness (Nominal Thickness given in Drg.)</td>
                    <td className="border px-2 py-1.5 text-center text-sm" />
                    {form.shells.map((s) => (
                      <td key={s.id} className="border px-2 py-1.5"><CalcCell value={s.nominalThkMm.trim() !== "" ? fixed(Number(s.nominalThkMm), 2) : ""} /></td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
        ) : null}

        {/* ─── CORROSION RATE (CR) & REMAINING LIFE ASSESSMENT (RLA) ─── */}
        {!form.hiddenSections.includes("crRla") ? (
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-base">5. Corrosion Rate Calculation (CR) &amp; Remaining Life Assessment (RLA)</CardTitle>
            <RemoveSectionButton
              label={SCORPIUM_SECTION_LABELS.crRla}
              onClick={() => updateForm({ hiddenSections: [...form.hiddenSections, "crRla"] })}
            />
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] border text-sm">
                <thead>
                  <tr>
                    <th className="min-w-[260px] border bg-[#f1f4f9] px-2 py-2 text-left text-xs font-semibold">Corrosion Rate Calculation (CR) &amp; Remaining Life Assesment (RLA)</th>
                    <th className="w-20 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Unit</th>
                    {form.shells.map((_, i) => (
                      <th key={i} className="w-28 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Shell-{i + 1}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="border px-2 py-1.5 text-sm">Diameter</td>
                    <td className="border px-2 py-1.5 text-center text-sm">D</td>
                    {form.shells.map((s) => (
                      <td key={s.id} className="border px-2 py-1.5"><CalcCell value={s.diaM.trim()} /></td>
                    ))}
                  </tr>
                  <tr>
                    <td className="border px-2 py-1.5 text-sm">Shell Height from Bottom Ht (m)</td>
                    <td className="border px-2 py-1.5 text-center text-sm">H</td>
                    {form.shells.map((s) => (
                      <td key={s.id} className="border px-2 py-1.5"><CalcCell value={fixed(designHeight(s, total), 1)} /></td>
                    ))}
                  </tr>
                  <tr>
                    <td className="border px-2 py-1.5 text-sm">Initial Thickness (tinitial)</td>
                    <td className="border px-2 py-1.5 text-center text-sm">(tinitial)</td>
                    {form.shells.map((s) => (
                      <td key={s.id} className="border px-2 py-1.5"><CalcCell value={s.nominalThkMm.trim()} /></td>
                    ))}
                  </tr>
                  <tr>
                    <td className="border px-2 py-1.5 text-sm">Actual Thickness (tactual)</td>
                    <td className="border px-2 py-1.5 text-center text-sm">(tactual)</td>
                    {form.shells.map((s) => (
                      <td key={s.id} className="border px-2 py-1.5"><CalcCell value={s.observedMinThkMm.trim()} /></td>
                    ))}
                  </tr>
                  <tr>
                    <td className="border px-2 py-1.5 text-sm">Minimum required Thickness (treq)</td>
                    <td className="border px-2 py-1.5 text-center text-sm">(treq)</td>
                    {form.shells.map((s) => (
                      <td key={s.id} className="border px-2 py-1.5"><CalcCell value={fixed(requiredThickness(s, form, total), 2)} strong /></td>
                    ))}
                  </tr>
                  <tr>
                    <td className="border px-2 py-1.5 text-sm">Time Between Years (tinitial and tactual)</td>
                    <td className="border px-2 py-1.5 text-center text-sm">Years</td>
                    {form.shells.map((s) => (
                      <td key={s.id} className="border px-2 py-1.5">
                        <Input value={s.yearsBetween} onChange={(e) => patchShell(s.id, { yearsBetween: e.target.value })} className="h-8 text-sm" placeholder="5" />
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="border bg-muted/30 px-2 py-1.5 text-sm font-semibold">Corrosion Rate — CR (LT) = (tinitial − tactual) / Time Between Years</td>
                    <td className="border bg-muted/30 px-2 py-1.5 text-center text-sm font-semibold">CR (LT)</td>
                    {form.shells.map((s) => (
                      <td key={s.id} className="border bg-muted/30 px-2 py-1.5">
                        <CalcCell value={fixed(corrosionRate(s), 2) ? `${fixed(corrosionRate(s), 2)} mm/ year` : ""} strong />
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="border bg-muted/30 px-2 py-1.5 text-sm font-semibold">Remaining Life — RLA = (tactual − treq) / CR (LT)</td>
                    <td className="border bg-muted/30 px-2 py-1.5 text-center text-sm font-semibold">RLA (Years)</td>
                    {form.shells.map((s) => (
                      <td key={s.id} className="border bg-muted/30 px-2 py-1.5">
                        <CalcCell value={fixed(remainingLife(s, form, total), 2) ? `${fixed(remainingLife(s, form, total), 2)} Years` : ""} strong />
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
        ) : null}

        {/* ─── SAFE FILLING HEIGHT CALCULATION ─── */}
        {!form.hiddenSections.includes("safeFill") ? (
        <Card>
          <CardHeader className="!flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-base">6. Safe Filling Height Calculation</CardTitle>
            <RemoveSectionButton
              label={SCORPIUM_SECTION_LABELS.safeFill}
              onClick={() => updateForm({ hiddenSections: [...form.hiddenSections, "safeFill"] })}
            />
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1180px] border text-sm">
                <thead>
                  <tr>
                    <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Shell Course</th>
                    <th className="w-16 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Dia. D (m)</th>
                    <th className="w-20 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Nominal Thickness (mm)</th>
                    <th className="w-20 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Min. Thickness &quot;t&quot; (mm)</th>
                    <th className="w-20 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Bottom Elevation (m)</th>
                    <th className="w-20 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Allowable Stress S (MPa)</th>
                    <th className="w-16 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Specific Gravity G</th>
                    <th className="w-16 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Joint Efficiency E</th>
                    <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Course Height H (m) = (S*E*t)/(4.9*D*G)+0.3</th>
                    <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Allowable Liquid Level from Tank Bottom (m)</th>
                    <th className="w-24 border bg-[#f1f4f9] px-2 py-2 text-center text-xs font-semibold">Design Level ({fixed(total, 1) || "-"}m)</th>
                  </tr>
                </thead>
                <tbody>
                  {form.shells.map((s, i) => {
                    const sf = safeFillRow(s, total);
                    return (
                      <tr key={s.id}>
                        <td className="border px-2 py-1.5 text-center text-sm font-medium">Shell-{i + 1}</td>
                        <td className="border px-2 py-1.5"><CalcCell value={s.diaM.trim()} /></td>
                        <td className="border px-2 py-1.5"><CalcCell value={s.nominalThkMm.trim()} /></td>
                        <td className="border px-2 py-1.5"><CalcCell value={s.observedMinThkMm.trim()} /></td>
                        <td className="border px-2 py-1.5"><CalcCell value={s.bottomLevelM.trim()} /></td>
                        <td className="border px-2 py-1.5"><CalcCell value={s.sdMpa.trim()} /></td>
                        <td className="border px-2 py-1.5"><CalcCell value={s.g.trim()} /></td>
                        <td className="border px-2 py-1.5">
                          <Input value={s.jointEff} onChange={(e) => patchShell(s.id, { jointEff: e.target.value })} className="h-8 text-sm" placeholder="0.8" />
                        </td>
                        <td className="border px-2 py-1.5"><CalcCell value={fixed(sf.courseHeight, 2)} strong /></td>
                        <td className="border px-2 py-1.5"><CalcCell value={fixed(sf.allowableLevel, 2)} strong /></td>
                        <td className="border px-2 py-1.5 text-center">
                          {sf.result ? (
                            <span className={`inline-flex h-8 min-w-[64px] items-center justify-center rounded border px-2 text-sm font-semibold ${sf.result === "Pass" ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-red-300 bg-red-50 text-red-700"}`}>
                              {sf.result}
                            </span>
                          ) : (
                            <span className="text-zinc-400">–</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">
              Min. Thickness &quot;t&quot; is the shell&apos;s observed minimum thickness; S is its allowable stress (Sd) and G its specific gravity, both from the Tank Design Details. Design Level is the tank&apos;s total shell height — the result is Pass when the Allowable Liquid Level reaches it.
            </p>
          </CardContent>
        </Card>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" onClick={backToPrevious} disabled={saving}><ArrowLeft className="mr-2 h-4 w-4" /> Previous Page</Button>
          <Button onClick={() => void proceedToNext()} disabled={saving}>
            Next <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  }

  // ═══ STEP 4 — FINDINGS & PHOTOS + THE STANDARD BOTTOM ACTION BAR ═══
  function renderStep4() {
    return (
      <div className="space-y-4">
        {/* ─── DOCUMENTATION — the RLA Tank / Vessel family's documentary
            sections (Scope of Work, Equipment Used, Reference Documents,
            Personnel Qualification & Certification), printed between the
            calculation tables and the photographs. ─── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">7. Scope of Work · Equipment Used · Reference Documents · Personnel Qualification</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-zinc-600">Scope of Work</label>
              <Textarea
                className="min-h-[90px]"
                value={form.scopeOfWork}
                placeholder="Describe the scope of the inspection (examinations performed, coverage, applicable procedures)…"
                onChange={(e) => updateForm({ scopeOfWork: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-zinc-600">Equipment Used</label>
              <Textarea
                className="min-h-[70px]"
                value={form.equipmentUsed}
                placeholder="Instruments and equipment used (make, model, serial numbers)…"
                onChange={(e) => updateForm({ equipmentUsed: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-zinc-600">Reference Documents</label>
              <Textarea
                className="min-h-[70px]"
                value={form.referenceDocuments}
                placeholder="Drawings, datasheets, standards and other documents referenced…"
                onChange={(e) => updateForm({ referenceDocuments: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-zinc-600">Personnel Qualification &amp; Certification</label>
              <Textarea
                className="min-h-[70px]"
                value={form.personnelQualification}
                placeholder="Inspector qualifications, certification levels and scheme (e.g. ASNT NDT Level II)…"
                onChange={(e) => updateForm({ personnelQualification: e.target.value })}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Each section prints in the final report between the calculation tables and the photographs; a section left empty is skipped in the PDF and Word output.
            </p>
          </CardContent>
        </Card>

        {/* ─── INSPECTION PHOTOGRAPHS — user uploads only ─── */}
        {!form.hiddenSections.includes("photos") ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">8. Inspection Photographs</CardTitle>
          </CardHeader>
          <CardContent>
            <ScorpiumImagePoolSection
              title="Upload Inspection Photographs"
              description="Upload the inspection photographs from your computer — the PDF prints them in a numbered grid (Photograph 1, Photograph 2, …)."
              itemNoun="Photograph"
              photos={photos.PHOTO ?? []}
              reportId={editingScorpiumId}
              onFiles={(files) => queueOrUpload("PHOTO", files)}
              onRemove={(photoId) => void removePhoto("PHOTO", photoId)}
              onReplace={(photoId, file) => { if (editingScorpiumId) void uploadOne("PHOTO", file, editingScorpiumId, photoId); }}
              onCaption={(photoId, caption) => setPhotos((ps) => ({
                ...ps,
                PHOTO: (ps.PHOTO ?? []).map((p) => (p.id === photoId ? { ...p, caption } : p)),
              }))}
              figureWord="Photograph"
            />
            <p className="mt-3 text-xs text-muted-foreground">
              Nothing is inserted automatically — only images you upload appear here and in the PDF. Each photograph keeps its own figure number with an optional caption; replacing or removing one renumbers the rest automatically.
            </p>
          </CardContent>
        </Card>
        ) : null}

        {/* ─── CALIBRATION CERTIFICATES — user uploads (max two) ─── */}
        {!form.hiddenSections.includes("certificates") ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">9. Calibration Certificates</CardTitle>
          </CardHeader>
          <CardContent>
            <ScorpiumImagePoolSection
              title="Upload Calibration Certificates"
              description="Upload the calibration certificate(s) from your computer — certificates are numbered automatically (Certificate 1, Certificate 2, …)."
              itemNoun="Certificate"
              photos={photos.CERTIFICATE ?? []}
              reportId={editingScorpiumId}
              onFiles={(files) => queueOrUpload("CERTIFICATE", files)}
              onRemove={(photoId) => void removePhoto("CERTIFICATE", photoId)}
              onReplace={(photoId, file) => { if (editingScorpiumId) void uploadOne("CERTIFICATE", file, editingScorpiumId, photoId); }}
              onCaption={(photoId, caption) => setPhotos((ps) => ({
                ...ps,
                CERTIFICATE: (ps.CERTIFICATE ?? []).map((p) => (p.id === photoId ? { ...p, caption } : p)),
              }))}
              figureWord="Certificate"
            />
            <p className="mt-3 text-xs text-muted-foreground">
              Certificates are preserved when saving, editing, reopening and reviewing the report — the same presentation style used by the other reports.
            </p>
          </CardContent>
        </Card>
        ) : null}

        {/* ── Standard bottom action bar — same section as every other report ── */}
        <ReportBottomActions
          saving={saving || !!savingTable}
          isEdit={Boolean(editingScorpiumId)}
          onUpdate={() => void saveHeader()}
          onSaveDraft={() => void saveHeader()}
          onOpenPreview={() => { void saveTableNow("Findings & Photos").then(() => openReview()); }}
          onReview={report ? () => openReview() : editingScorpiumId ? () => openReview() : undefined}
          leftSlot={
            <Button variant="ghost" onClick={backToPrevious} disabled={saving}><ArrowLeft className="mr-2 h-4 w-4" /> Previous Page</Button>
          }
        />
      </div>
    );
  }

  if (loading) {
    return <div className="flex items-center justify-center p-16 text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading…</div>;
  }

  return (
    <div className="space-y-4">
      {/* ── application-wide autosave status ── */}
      <div className="fixed right-4 top-16 z-50">
        <AutosaveStatus status={autosave.status} lastSavedAt={autosave.lastSavedAt} onRetry={autosave.retry} />
      </div>
      <div>
        <Button variant="ghost" size="sm" onClick={() => { goToMyDashboard(); setView("pipeline-reports"); }}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Back
        </Button>
        <h1 className="mt-2 text-2xl font-bold tracking-tight">
          {selectedScorpiumReportId || editingScorpiumId ? "Edit Scorpion Report" : "New Scorpion Report"}
        </h1>
        <p className="text-sm text-muted-foreground">
          The same workflow as the RLA Tank report — with the calculation workbook&apos;s formulas driving the RLA Calculation step.
        </p>
      </div>

      {/* ─── Step indicator — the SAME circular presentation as the family ─── */}
      <div className="flex items-center gap-2 rounded-md border bg-muted/30 p-3 flex-wrap">
        <ClickableSteps
          steps={SCORPIUM_STEPS.map((label, i) => ({ num: i + 1, label }))}
          step={step}
          onSelect={setStep}
        />
        <span className="ml-auto text-xs text-muted-foreground">
          Step {step} of {SCORPIUM_STEPS.length} — {SCORPIUM_STEPS[step - 1]}
        </span>
      </div>

      {approvedAt && (
        <p className="text-xs text-emerald-700">
          Approved{approvedAt ? ` on ${new Date(approvedAt).toLocaleString()}` : ""} — editing creates a new revision (Changes Pending Review).
        </p>
      )}

      {error && step !== 1 && <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      {step === 1 && renderStep1()}
      {step === 2 && renderStep2()}
      {step === 3 && renderStep3()}
      {step === 4 && renderStep4()}

      {/* ── Removed sections (restore) ── */}
      {SCORPIUM_REMOVABLE_SECTIONS.some((s) => form.hiddenSections.includes(s.key)) ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Removed sections</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {SCORPIUM_REMOVABLE_SECTIONS.filter((s) => form.hiddenSections.includes(s.key)).map((r) => (
              <Button
                key={r.key}
                variant="outline"
                size="sm"
                className="h-8 text-xs"
                onClick={() => updateForm({ hiddenSections: form.hiddenSections.filter((k) => k !== r.key) })}
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                Restore &ldquo;{r.label}&rdquo;
              </Button>
            ))}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
