"use client";

import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import {
  ArrowUpRight,
  CalendarDays,
  Camera,
  Check,
  ClipboardCheck,
  Clock3,
  ChevronDown,
  Copy,
  ImagePlus,
  Printer,
  Plus,
  Search,
  Send,
  X,
} from "lucide-react";

type Row = Record<string, unknown>;
type InspectionFilter = "all" | "scheduled" | "in-progress" | "sent" | "disputed" | "completed";
type Condition = "NOT_INSPECTED" | "GOOD" | "FAIR" | "NEEDS_REPAIR" | "DAMAGED";
type ChecklistItem = {
  id?: string;
  area: string;
  condition: Condition;
  notes: string;
  maintenanceRequest?: Row | null;
  managerPhotos: Row[];
  newPhotos: File[];
  acceptedTenantCommentIds: string[];
};
type ApiRequest = <T>(path: string, init?: RequestInit) => Promise<T>;

type UnitInspectionsWorkspaceProps = {
  unit: Row;
  tenant: Row | null;
  lease: Row | null;
  rows: Row[];
  base: string;
  canEdit: boolean;
  apiRequest: ApiRequest;
  onDownload: (fileId: string) => void;
  onRefresh: () => void;
};

type Drawer =
  | { kind: "schedule"; inspection: Row | null }
  | { kind: "walkthrough"; inspection: Row; readOnly: boolean }
  | null;

type ScheduleForm = {
  type: "MOVE_IN" | "ROUTINE" | "MOVE_OUT";
  scheduledAt: string;
  inspectorName: string;
  inspectorPhone: string;
  tenantNote: string;
};

const checklistAreas = [
  "Living room",
  "Bedroom",
  "Kitchen",
  "Bathroom",
  "Doors and windows",
  "Electrical systems",
  "Plumbing",
  "Other areas",
];

const conditionOptions: Array<{ value: Condition; label: string }> = [
  { value: "NOT_INSPECTED", label: "Not inspected" },
  { value: "GOOD", label: "Good" },
  { value: "FAIR", label: "Fair" },
  { value: "NEEDS_REPAIR", label: "Needs Repair" },
  { value: "DAMAGED", label: "Damaged" },
];

function value(row: unknown, key: string, fallback = ""): string {
  if (!row || typeof row !== "object") return fallback;
  const entry = (row as Row)[key];
  return typeof entry === "string" || typeof entry === "number" ? String(entry) : fallback;
}

function nested(row: unknown, ...keys: string[]): unknown {
  let current = row;
  for (const key of keys) {
    if (!current || typeof current !== "object") return undefined;
    current = (current as Row)[key];
  }
  return current;
}

function rowsFor(row: unknown, key: string): Row[] {
  if (!row || typeof row !== "object") return [];
  const entry = (row as Row)[key];
  return Array.isArray(entry)
    ? entry.filter((item): item is Row => Boolean(item) && typeof item === "object")
    : [];
}

function localDateTime(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function dateTimeLabel(raw: string): string {
  if (!raw) return "Not scheduled";
  const date = new Date(raw);
  return Number.isNaN(date.getTime())
    ? "Not scheduled"
    : new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function typeLabel(type: string): string {
  if (type === "MOVE_IN") return "Move-In";
  if (type === "MOVE_OUT") return "Move-Out";
  return type === "ROUTINE" ? "Routine" : type.replaceAll("_", " ");
}

function statusGroup(status: string): "scheduled" | "in-progress" | "sent" | "disputed" | "completed" | "cancelled" {
  if (status === "SCHEDULED") return "scheduled";
  if (status === "PENDING" || status === "IN_PROGRESS") return "in-progress";
  if (status === "DISPUTED") return "disputed";
  if (["REPORT_SUBMITTED", "AWAITING_TENANT_REVIEW"].includes(status)) return "sent";
  if (status === "COMPLETED") return "completed";
  return "cancelled";
}

function statusLabel(status: string): string {
  const group = statusGroup(status);
  if (group === "scheduled") return "Scheduled";
  if (group === "in-progress") return "In Progress";
  if (group === "sent") return "Sent to Tenant";
  if (group === "disputed") return "Discrepancy Flagged";
  if (group === "completed") return "Completed";
  return "Cancelled";
}

function checklistCondition(raw: string): Condition {
  if (raw === "NEEDS_ATTENTION") return "NEEDS_REPAIR";
  return conditionOptions.find((option) => option.value === raw)?.value ?? "NOT_INSPECTED";
}

function makeChecklist(inspection: Row): ChecklistItem[] {
  const existing = rowsFor(inspection, "items");
  const byArea = new Map(existing.map((item) => [value(item, "area"), item]));
  const managerMedia = rowsFor(inspection, "media").filter((media) => !value(media, "uploadedByTenantId"));
  const defaultItems = checklistAreas.map((area) => {
    const saved = byArea.get(area);
    if (saved) byArea.delete(area);
    return {
      ...(value(saved, "id") ? { id: value(saved, "id") } : {}),
      area,
      condition: checklistCondition(value(saved, "condition", "NOT_INSPECTED")),
      notes: value(saved, "notes"),
      maintenanceRequest: (saved?.maintenanceRequest as Row | null | undefined) ?? null,
      managerPhotos: managerMedia.filter((media) => value(media, "caption") === area),
      newPhotos: [],
      acceptedTenantCommentIds: [],
    };
  });
  const customItems = [...byArea.values()].map((saved) => {
    return {
      ...(value(saved, "id") ? { id: value(saved, "id") } : {}),
      area: value(saved, "area", "Other"),
      condition: checklistCondition(value(saved, "condition", "NOT_INSPECTED")),
      notes: value(saved, "notes"),
      maintenanceRequest: (saved.maintenanceRequest as Row | null | undefined) ?? null,
      managerPhotos: managerMedia.filter((media) => value(media, "caption") === value(saved, "area")),
      newPhotos: [],
      acceptedTenantCommentIds: [],
    };
  });
  return [...defaultItems, ...customItems];
}

function inspectionSummary(inspection: Row): string {
  const items = rowsFor(inspection, "items");
  const checked = items.filter((item) => value(item, "condition") !== "NOT_INSPECTED");
  if (!checked.length && ["PENDING", "SCHEDULED", "IN_PROGRESS"].includes(value(inspection, "status"))) {
    return "Awaiting walkthrough";
  }
  const good = checked.filter((item) => value(item, "condition") === "GOOD").length;
  const flagged = checked.filter((item) =>
    ["FAIR", "NEEDS_REPAIR", "DAMAGED", "NEEDS_ATTENTION"].includes(value(item, "condition")),
  ).length;
  return `${good} Good • ${flagged} Flagged`;
}

function inspectorPhoneLink(phone: string): string {
  return phone.replace(/[^\d+]/g, "");
}

function commentsForItem(inspection: Row, item: ChecklistItem): Row[] {
  return rowsFor(inspection, "tenantComments").filter((comment) =>
    value(nested(comment, "inspectionItem"), "id") === item.id ||
    (!value(nested(comment, "inspectionItem"), "id") &&
      value(nested(comment, "inspectionItem"), "area") === item.area),
  );
}

function hasInformativeTenantComment(comment: Row): boolean {
  const commentText = value(comment, "comment").trim();
  return commentText.length > 0 && commentText.toLowerCase() !== "tenant confirmed the recorded condition.";
}

function hasTenantFeedback(comment: Row): boolean {
  return comment.isDispute === true ||
    hasInformativeTenantComment(comment) ||
    rowsFor(comment, "media").length > 0 ||
    Boolean(value(comment, "resolutionNote"));
}

export function UnitInspectionsWorkspace({
  unit,
  tenant,
  lease,
  rows,
  base,
  canEdit,
  apiRequest,
  onDownload,
  onRefresh,
}: UnitInspectionsWorkspaceProps) {
  const [filter, setFilter] = useState<InspectionFilter>("all");
  const [search, setSearch] = useState("");
  const [drawer, setDrawer] = useState<Drawer>(null);
  const [scheduleForm, setScheduleForm] = useState<ScheduleForm>(() => ({
    type: "ROUTINE",
    scheduledAt: localDateTime(new Date(Date.now() + 24 * 60 * 60 * 1000)),
    inspectorName: "",
    inspectorPhone: "",
    tenantNote: "",
  }));
  const [checklist, setChecklist] = useState<ChecklistItem[]>([]);
  const [expandedChecklistItems, setExpandedChecklistItems] = useState<string[]>([]);
  const [tenantNote, setTenantNote] = useState("");
  const [reportNotes, setReportNotes] = useState("");
  const [acceptedOverallCommentIds, setAcceptedOverallCommentIds] = useState<string[]>([]);
  const [resolutionNote, setResolutionNote] = useState("");
  const [newArea, setNewArea] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const chronologicalRows = useMemo(
    () => [...rows].sort((a, b) =>
      value(a, "createdAt").localeCompare(value(b, "createdAt")) ||
      value(a, "id").localeCompare(value(b, "id")),
    ),
    [rows],
  );
  const inspectionCodes = useMemo(
    () => new Map(chronologicalRows.map((row, index) => [
      value(row, "id"),
      `INS-${String(index + 1).padStart(3, "0")}`,
    ])),
    [chronologicalRows],
  );
  const currentMoveInInspections = rows.filter((row) => {
    if (value(row, "type") !== "MOVE_IN") return false;
    return (
      Boolean(value(lease, "id") && value(nested(row, "lease"), "id") === value(lease, "id")) ||
      Boolean(value(tenant, "id") && value(nested(row, "tenancy"), "id") === value(tenant, "id"))
    );
  });
  const moveInInspection = currentMoveInInspections.find((row) =>
    value(row, "status") !== "CANCELLED",
  ) ?? null;
  const hasSubmittedMoveIn = currentMoveInInspections.some((row) =>
    ["REPORT_SUBMITTED", "AWAITING_TENANT_REVIEW", "DISPUTED", "COMPLETED"].includes(value(row, "status")),
  );
  const showMoveInSuggestion = value(lease, "status") === "ACTIVE" && Boolean(tenant) && !hasSubmittedMoveIn;
  const counts = useMemo(() => ({
    all: rows.length,
    scheduled: rows.filter((row) => statusGroup(value(row, "status")) === "scheduled").length,
    "in-progress": rows.filter((row) => statusGroup(value(row, "status")) === "in-progress").length,
    sent: rows.filter((row) => statusGroup(value(row, "status")) === "sent").length,
    disputed: rows.filter((row) => statusGroup(value(row, "status")) === "disputed").length,
    completed: rows.filter((row) => statusGroup(value(row, "status")) === "completed").length,
  }), [rows]);
  const filteredRows = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return [...rows]
      .filter((row) => filter === "all" || statusGroup(value(row, "status")) === filter)
      .filter((row) => {
        if (!query) return true;
        const inspectionTenant = nested(row, "tenancy", "tenant") ?? tenant;
        return [
          inspectionCodes.get(value(row, "id")),
          typeLabel(value(row, "type")),
          value(inspectionTenant, "legalName"),
          value(nested(row, "lease"), "id"),
          value(nested(row, "unit"), "unitNumber") || value(unit, "unitNumber"),
        ].join(" ").toLocaleLowerCase().includes(query);
      })
      .sort((a, b) => value(b, "scheduledAt").localeCompare(value(a, "scheduledAt")) ||
        value(b, "createdAt").localeCompare(value(a, "createdAt")));
  }, [filter, inspectionCodes, rows, search, tenant, unit]);
  const drawerInspection = drawer?.kind === "walkthrough" ? drawer.inspection : null;
  const isLocked = Boolean(drawerInspection && value(drawerInspection, "tenantAcknowledgedAt"));
  const isReadOnly = drawer?.kind === "walkthrough" && (drawer.readOnly || isLocked);
  const tenantFlags = checklist.flatMap((item) =>
    commentsForItem(drawerInspection ?? {}, item)
      .filter((comment) => comment.isDispute === true && !value(comment, "resolvedAt")),
  );
  const overallTenantComments = rowsFor(drawerInspection, "tenantComments").filter((comment) =>
    !value(nested(comment, "inspectionItem"), "id") &&
    !value(nested(comment, "inspectionItem"), "area"),
  );
  const overallTenantFlags = overallTenantComments.filter((comment) =>
    comment.isDispute === true && !value(comment, "resolvedAt"),
  );
  const flaggedCount = tenantFlags.length + overallTenantFlags.filter((comment) =>
    !acceptedOverallCommentIds.includes(value(comment, "id")),
  ).length;
  const flagsNotAcceptedCount = checklist.reduce((count, item) =>
    count + commentsForItem(drawerInspection ?? {}, item).filter((comment) =>
      comment.isDispute === true &&
      !value(comment, "resolvedAt") &&
      !item.acceptedTenantCommentIds.includes(value(comment, "id")),
    ).length,     0,
  ) + overallTenantFlags.filter((comment) => !acceptedOverallCommentIds.includes(value(comment, "id"))).length;
  const resolvedTenantCommentIds = [...new Set([
    ...checklist.flatMap((item) => item.acceptedTenantCommentIds),
    ...acceptedOverallCommentIds,
  ])];
  const unfinishedCount = checklist.filter((item) => item.condition === "NOT_INSPECTED").length;

  function openSchedule(inspection: Row | null, type?: ScheduleForm["type"]) {
    setError("");
    setSuccess("");
    const hasMoveIn = Boolean(moveInInspection);
    setScheduleForm({
      type: type ?? (inspection ? value(inspection, "type", "ROUTINE") as ScheduleForm["type"] : hasMoveIn ? "ROUTINE" : "MOVE_IN"),
      scheduledAt: value(inspection, "scheduledAt")
        ? localDateTime(new Date(value(inspection, "scheduledAt")))
        : localDateTime(new Date(Date.now() + 24 * 60 * 60 * 1000)),
      inspectorName: value(inspection, "inspectorName"),
      inspectorPhone: value(inspection, "inspectorPhone"),
      tenantNote: value(inspection, "tenantNote"),
    });
    setDrawer({ kind: "schedule", inspection });
  }

  function openWalkthrough(inspection: Row, readOnly = false) {
    setError("");
    setSuccess("");
    setDrawer({ kind: "walkthrough", inspection, readOnly });
    const items = makeChecklist(inspection);
    setChecklist(items);
    setExpandedChecklistItems(items
      .filter((item) =>
        ["FAIR", "NEEDS_REPAIR", "DAMAGED"].includes(item.condition) ||
        Boolean(item.notes) ||
        item.managerPhotos.length > 0 ||
        commentsForItem(inspection, item).length > 0,
      )
      .map((item) => item.id || item.area));
    setTenantNote(value(inspection, "tenantNote"));
    setReportNotes(value(inspection, "reportNotes"));
    setAcceptedOverallCommentIds([]);
    setResolutionNote(value(inspection, "status") === "DISPUTED" ? "" : value(inspection, "reviewNotes"));
    setNewArea("");
  }

  async function scheduleOrCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || saving || !drawer || drawer.kind !== "schedule") return;
    setSaving(true);
    setError("");
    try {
      const payload = {
        scheduledAt: new Date(scheduleForm.scheduledAt).toISOString(),
        inspectorName: scheduleForm.inspectorName.trim(),
        inspectorPhone: scheduleForm.inspectorPhone.trim(),
        tenantNote: scheduleForm.tenantNote.trim(),
      };
      if (drawer.inspection) {
        await apiRequest(`${base}/inspections/${value(drawer.inspection, "id")}/schedule`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest(`${base}/inspections`, {
          method: "POST",
          body: JSON.stringify({
            unitId: value(unit, "id"),
            ...(value(tenant, "id") ? { tenancyId: value(tenant, "id") } : {}),
            type: scheduleForm.type,
            ...payload,
            items: [],
          }),
        });
      }
      setDrawer(null);
      onRefresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The inspection could not be scheduled.");
    } finally {
      setSaving(false);
    }
  }

  async function startWalkthrough(inspection: Row) {
    if (!canEdit) {
      openWalkthrough(inspection, true);
      return;
    }
    setSaving(true);
    setError("");
    setSuccess("");
    let scheduleChanged = false;
    try {
      let current = inspection;
      if (value(current, "status") === "PENDING") {
        const scheduled = await apiRequest<{ inspection: Row }>(
          `${base}/inspections/${value(current, "id")}/schedule`,
          {
            method: "PATCH",
            body: JSON.stringify({
              scheduledAt: value(current, "scheduledAt") || new Date().toISOString(),
              inspectorName: value(current, "inspectorName"),
              inspectorPhone: value(current, "inspectorPhone"),
              tenantNote: value(current, "tenantNote"),
            }),
          },
        );
        current = scheduled.inspection ?? { ...current, status: "SCHEDULED" };
        scheduleChanged = true;
      }
      if (value(current, "status") === "SCHEDULED") {
        const started = await apiRequest<{ inspection: Row }>(
          `${base}/inspections/${value(current, "id")}/start`,
          { method: "POST", body: JSON.stringify({}) },
        );
        current = { ...current, ...started.inspection, status: "IN_PROGRESS" };
      }
      onRefresh();
      scheduleChanged = false;
      openWalkthrough(current, false);
    } catch (requestError) {
      if (scheduleChanged) onRefresh();
      setError(requestError instanceof Error ? requestError.message : "The walkthrough could not be started.");
    } finally {
      setSaving(false);
    }
  }

  async function startMoveInNow() {
    if (!canEdit || saving) return;
    if (moveInInspection) {
      if (value(moveInInspection, "status") === "DISPUTED") {
        openWalkthrough(moveInInspection);
      } else if (["REPORT_SUBMITTED", "AWAITING_TENANT_REVIEW", "COMPLETED"].includes(value(moveInInspection, "status"))) {
        openWalkthrough(moveInInspection, true);
      } else if (value(moveInInspection, "status") === "IN_PROGRESS") {
        openWalkthrough(moveInInspection);
      } else {
        await startWalkthrough(moveInInspection);
      }
      return;
    }
    setSaving(true);
    setError("");
    let inspectionCreated = false;
    try {
      const created = await apiRequest<{ inspection: Row }>(`${base}/inspections`, {
        method: "POST",
        body: JSON.stringify({
          unitId: value(unit, "id"),
          tenancyId: value(tenant, "id"),
          type: "MOVE_IN",
          scheduledAt: new Date().toISOString(),
          items: [],
        }),
      });
      inspectionCreated = Boolean(created.inspection);
      if (!value(created.inspection, "id")) {
        throw new Error("The inspection was created, but its record could not be confirmed.");
      }
      inspectionCreated = true;
      const started = await apiRequest<{ inspection: Row }>(
        `${base}/inspections/${value(created.inspection, "id")}/start`,
        { method: "POST", body: JSON.stringify({}) },
      );
      onRefresh();
      inspectionCreated = false;
      openWalkthrough({
        ...created.inspection,
        ...started.inspection,
        status: "IN_PROGRESS",
      });
    } catch (requestError) {
      if (inspectionCreated) onRefresh();
      setError(requestError instanceof Error ? requestError.message : "The move-in walkthrough could not be started.");
    } finally {
      setSaving(false);
    }
  }

  function serializeChecklist(items: ChecklistItem[]) {
    return items.map((item) => ({
      ...(item.id ? { id: item.id } : {}),
      area: item.area,
      condition: item.condition,
      notes: item.notes,
    }));
  }

  async function uploadManagerPhoto(file: File): Promise<string> {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      throw new Error("Inspection photos must be JPG, PNG, or WebP images.");
    }
    if (file.size < 1 || file.size > 20 * 1024 * 1024) {
      throw new Error("Inspection photos must be between 1 byte and 20 MB.");
    }
    const organisationBase = base.replace(/\/landlord\/?$/, "");
    const upload = await apiRequest<{ fileId: string; uploadUrl: string }>(
      `${organisationBase}/files/upload-url`,
      {
        method: "POST",
        body: JSON.stringify({
          fileName: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
        }),
      },
    );
    const response = await fetch(upload.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": file.type },
      body: file,
    });
    if (!response.ok) throw new Error(`Could not upload ${file.name}.`);
    await apiRequest(`${organisationBase}/files/${upload.fileId}/complete`, { method: "POST" });
    return upload.fileId;
  }

  async function serializeItemPhotos(items: ChecklistItem[]) {
    const itemPhotos = await Promise.all(items.map(async (item) => ({
      area: item.area,
      photoFileIds: [
        ...item.managerPhotos.map((photo) => value(photo, "fileId") || value(nested(photo, "file"), "id")).filter(Boolean),
        ...await Promise.all(item.newPhotos.map((file) => uploadManagerPhoto(file))),
      ],
    })));
    return itemPhotos.filter((item) => item.photoFileIds.length);
  }

  async function persistDraft(inspection: Row, items: ChecklistItem[], note: string): Promise<Row> {
    const itemPhotos = await serializeItemPhotos(items);
    const response = await apiRequest<{ inspection: Row }>(
      `${base}/inspections/${value(inspection, "id")}/draft`,
      {
        method: "PATCH",
        body: JSON.stringify({
          items: serializeChecklist(items),
          itemPhotos,
          reportNotes: reportNotes.trim(),
          tenantNote: note.trim(),
        }),
      },
    );
    if (!response.inspection) throw new Error("The inspection draft could not be confirmed.");
    return response.inspection;
  }

  async function saveDraft() {
    if (!drawerInspection || !canEdit || saving) return;
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const saved = await persistDraft(drawerInspection, checklist, tenantNote);
      openWalkthrough(saved);
      setSuccess("Draft saved. The tenant has not been notified.");
      onRefresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The inspection draft could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function submitToTenant() {
    if (!drawerInspection || !canEdit || saving) return;
    if (unfinishedCount) {
      setError(`Mark all areas before submitting. ${unfinishedCount} ${unfinishedCount === 1 ? "area is" : "areas are"} not inspected.`);
      return;
    }
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const itemPhotos = await serializeItemPhotos(checklist);
      await apiRequest(`${base}/inspections/${value(drawerInspection, "id")}/report`, {
        method: "PATCH",
        body: JSON.stringify({
          items: serializeChecklist(checklist),
          itemPhotos,
          resolvedTenantCommentIds,
          reportNotes: reportNotes.trim(),
          tenantNote: tenantNote.trim(),
        }),
      });
      setDrawer(null);
      onRefresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The report could not be submitted to the tenant.");
    } finally {
      setSaving(false);
    }
  }

  async function resolveTenantDispute() {
    if (!drawerInspection || value(drawerInspection, "status") !== "DISPUTED" || !canEdit || saving) return;
    const reviewNotes = resolutionNote.trim();
    if (!reviewNotes) {
      setError("Add a resolution note before completing this discrepancy.");
      return;
    }
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      await apiRequest(`${base}/inspections/${value(drawerInspection, "id")}/review`, {
        method: "PATCH",
        body: JSON.stringify({ reviewNotes }),
      });
      const resolvedAt = new Date().toISOString();
      const tenantComments = rowsFor(drawerInspection, "tenantComments").map((comment) =>
        comment.isDispute === true && !value(comment, "resolvedAt")
          ? { ...comment, resolvedAt, resolutionNote: reviewNotes }
          : comment,
      );
      setDrawer({
        kind: "walkthrough",
        inspection: { ...drawerInspection, status: "COMPLETED", reviewNotes, tenantComments },
        readOnly: true,
      });
      setResolutionNote(reviewNotes);
      setSuccess("Concern resolved. The tenant has been notified.");
      onRefresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The tenant concern could not be resolved.");
    } finally {
      setSaving(false);
    }
  }

  async function createMaintenanceTicket(index: number) {
    if (!drawerInspection || !canEdit || saving) return;
    const item = checklist[index];
    if (!item) return;
    setSaving(true);
    setError("");
    setSuccess("");
    let draftSaved = false;
    try {
      const saved = await persistDraft(drawerInspection, checklist, tenantNote);
      draftSaved = true;
      openWalkthrough(saved);
      const savedItems = rowsFor(saved, "items");
      const savedItem = savedItems.find((row) => item.id && value(row, "id") === item.id) ??
        savedItems.find((row) => value(row, "area") === item.area);
      if (!savedItem || !value(savedItem, "id")) {
        throw new Error(`The ${item.area} finding could not be saved before creating its maintenance ticket.`);
      }
      const condition = conditionOptions.find((option) => option.value === item.condition)?.label ?? item.condition;
      const description = item.notes.trim().length >= 5
        ? item.notes.trim()
        : `${item.area}: ${condition}${item.notes.trim() ? ` — ${item.notes.trim()}` : ""}`;
      const result = await apiRequest<{ request: Row }>(
        `${base}/inspection-items/${value(savedItem, "id")}/maintenance`,
        { method: "POST", body: JSON.stringify({ description }) },
      );
      const updatedItems = savedItems.map((row) =>
        value(row, "id") === value(savedItem, "id")
          ? { ...row, maintenanceRequest: result.request }
          : row,
      );
      openWalkthrough({ ...saved, items: updatedItems });
      setSuccess(`Maintenance ticket created for ${item.area}.`);
      onRefresh();
      draftSaved = false;
    } catch (requestError) {
      if (draftSaved) onRefresh();
      setError(requestError instanceof Error ? requestError.message : "A maintenance ticket could not be created.");
    } finally {
      setSaving(false);
    }
  }

  function updateChecklistItem(index: number, changes: Partial<ChecklistItem>) {
    setChecklist((current) => current.map((item, currentIndex) =>
      currentIndex === index ? { ...item, ...changes } : item,
    ));
  }

  function toggleChecklistItem(item: ChecklistItem) {
    const key = item.id || item.area;
    setExpandedChecklistItems((current) =>
      current.includes(key) ? current.filter((entry) => entry !== key) : [...current, key],
    );
  }

  function acceptTenantFlag(index: number, comment: Row) {
    const commentId = value(comment, "id");
    const reason = value(comment, "comment").trim();
    setChecklist((current) => current.map((item, currentIndex) => {
      if (currentIndex !== index || !commentId) return item;
      const currentNote = item.notes.trim();
      const notes = reason && !currentNote.includes(reason)
        ? [currentNote, reason].filter(Boolean).join("\n\n")
        : item.notes;
      return {
        ...item,
        notes,
        acceptedTenantCommentIds: [...new Set([...item.acceptedTenantCommentIds, commentId])],
      };
    }));
  }

  function addArea() {
    const area = newArea.trim();
    if (!area || checklist.some((item) => item.area.toLocaleLowerCase() === area.toLocaleLowerCase())) return;
    setChecklist((current) => [...current, {
      area,
      condition: "NOT_INSPECTED",
      notes: "",
      managerPhotos: [],
      newPhotos: [],
      acceptedTenantCommentIds: [],
    }]);
    setNewArea("");
  }

  return (
    <div className="maintenance-workspace unit-inspection-workspace">
      {showMoveInSuggestion && (
        <section className="unit-inspection-suggestion" aria-label="Move-in inspection suggestion">
          <div className="unit-inspection-suggestion-icon"><ClipboardCheck size={18} aria-hidden="true" /></div>
          <div className="unit-inspection-suggestion-copy">
            <strong>Move-In Inspection Ready for {value(nested(tenant, "tenant") ?? tenant, "legalName", "the active tenant")}</strong>
            <span>Complete a move-in walkthrough for Unit {value(unit, "unitNumber", "—")}.</span>
          </div>
          <div className="unit-inspection-suggestion-actions">
            <button type="button" className="maintenance-row-secondary" onClick={() => {
              if (moveInInspection && ["PENDING", "SCHEDULED"].includes(value(moveInInspection, "status"))) {
                openSchedule(moveInInspection, "MOVE_IN");
              } else if (moveInInspection) {
                openWalkthrough(moveInInspection, statusGroup(value(moveInInspection, "status")) !== "in-progress");
              } else {
                openSchedule(null, "MOVE_IN");
              }
            }} disabled={!canEdit || saving}>
              <CalendarDays size={14} /> Schedule Visit
            </button>
            <button type="button" className="maintenance-row-primary" onClick={() => void startMoveInNow()} disabled={!canEdit || saving}>
              <ClipboardCheck size={14} /> Start Walkthrough Now
            </button>
          </div>
        </section>
      )}
      {error && !drawer && <p className="maintenance-error-message" role="alert">{error}</p>}

      <section className="maintenance-list-card bg-white border border-slate-200">
        <header className="maintenance-list-heading">
          <div>
            <h3>Unit inspections</h3>
          </div>
          {canEdit && (
            <button type="button" className="maintenance-log-button" onClick={() => openSchedule(null)}>
              <Plus size={16} /> Schedule Inspection
            </button>
          )}
        </header>
        <div className="maintenance-toolbar unit-inspection-toolbar">
          <div className="maintenance-status-filters" role="group" aria-label="Filter inspections by status">
            {([
              ["all", "All"],
              ["scheduled", "Scheduled"],
              ["in-progress", "In Progress"],
              ["sent", "Sent to Tenant"],
              ["disputed", "Discrepancy Flagged"],
              ["completed", "Completed"],
            ] as const).map(([key, label]) => (
              <button
                type="button"
                key={key}
                aria-pressed={filter === key}
                className={filter === key ? "is-selected" : ""}
                onClick={() => setFilter(key)}
              >
                {label}<span>{counts[key]}</span>
              </button>
            ))}
          </div>
          <label className="maintenance-search">
            <Search size={16} aria-hidden="true" />
            <span className="visually-hidden">Search inspections</span>
            <input
              type="search"
              placeholder="Search ID, type, tenant, lease"
              value={search}
              onChange={(event) => setSearch(event.currentTarget.value)}
            />
          </label>
        </div>
        <div className="maintenance-table-scroll">
          <table className="maintenance-request-table unit-inspection-table">
            <thead>
              <tr>
                <th scope="col">Inspection &amp; Type</th>
                <th scope="col">Tenant &amp; Lease</th>
                <th scope="col">Scheduled / Date</th>
                <th scope="col">Inspector</th>
                <th scope="col">Status</th>
                <th scope="col">Summary</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((inspection) => {
                const id = value(inspection, "id");
                const status = value(inspection, "status");
                const group = statusGroup(status);
                const inspectionTenant = nested(inspection, "tenancy", "tenant") ?? tenant;
                const inspectionLease = nested(inspection, "lease") ?? lease;
                const leaseId = value(inspectionLease, "id");
                const externalName = value(inspection, "inspectorName");
                const externalPhone = value(inspection, "inspectorPhone");
                const actionLabel = group === "scheduled"
                  ? "Start Walkthrough"
                  : group === "in-progress"
                    ? "Continue"
                    : group === "disputed"
                      ? "Review Discrepancy"
                      : "View Report";
                return (
                  <tr key={id}>
                    <td>
                      <div className="maintenance-ticket-cell">
                        <div>
                          <strong>{inspectionCodes.get(id) ?? "INS-000"}</strong>
                          <span className="maintenance-category-badge">{typeLabel(value(inspection, "type", "ROUTINE"))}</span>
                        </div>
                        <span className="maintenance-issue-title">{typeLabel(value(inspection, "type", "ROUTINE"))} Inspection</span>
                      </div>
                    </td>
                    <td>
                      <div className="maintenance-tenant-cell">
                        <strong>{value(inspectionTenant, "legalName", "No active tenant")}</strong>
                        <span>{leaseId ? `Lease ${leaseId.slice(0, 8)}` : "No active lease"}</span>
                      </div>
                    </td>
                    <td className="unit-inspection-date-cell">
                      <span>{dateTimeLabel(value(inspection, "scheduledAt") || value(inspection, "inspectedAt"))}</span>
                      {value(inspection, "inspectedAt") && <small><Clock3 size={11} /> Walkthrough recorded</small>}
                    </td>
                    <td>
                      <div className="maintenance-technician-cell">
                        <strong>{externalName || (externalPhone ? "External inspector" : "Manager (Self)")}</strong>
                        {externalPhone && <a href={`tel:${inspectorPhoneLink(externalPhone)}`}>{externalPhone}</a>}
                      </div>
                    </td>
                    <td><span className={`maintenance-status-pill unit-inspection-status status-${group}`}><i />{statusLabel(status)}</span></td>
                    <td className="unit-inspection-summary">{inspectionSummary(inspection)}</td>
                    <td>
                      <button
                        type="button"
                        className={group === "scheduled" || group === "in-progress"
                          ? "maintenance-row-primary"
                          : actionLabel === "View Report"
                            ? "maintenance-row-secondary unit-inspection-report-button"
                            : "maintenance-row-secondary"}
                        onClick={() => {
                          if (group === "scheduled" || group === "in-progress") {
                            if (group === "in-progress" && status === "IN_PROGRESS") openWalkthrough(inspection);
                            else void startWalkthrough(inspection);
                          } else if (group === "disputed" && canEdit) {
                            openWalkthrough(inspection);
                          } else {
                            openWalkthrough(inspection, true);
                          }
                        }}
                        disabled={saving || (!canEdit && (group === "scheduled" || group === "in-progress"))}
                      >
                        {actionLabel}
                      </button>
                    </td>
                  </tr>
                );
              })}
              {!filteredRows.length && (
                <tr><td className="maintenance-table-empty" colSpan={7}>
                  {rows.length ? "No inspections match these filters." : "No inspections yet. Schedule a walkthrough to get started."}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {drawer && (
        <>
          <button
            type="button"
            className="maintenance-drawer-backdrop"
            aria-label="Close inspection drawer"
            onClick={() => { if (!saving) setDrawer(null); }}
          />
          <section
            className="maintenance-drawer maintenance-manage-drawer unit-inspection-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="unit-inspection-drawer-title"
          >
            <header className="maintenance-drawer-header">
              <div className="maintenance-drawer-header-content">
                {drawer.kind === "walkthrough" ? (
                  <div className="maintenance-drawer-title-row">
                    <h2 id="unit-inspection-drawer-title">Inspection Report</h2>
                    <span className="maintenance-ticket-code">{inspectionCodes.get(value(drawer.inspection, "id")) ?? "INS-000"}</span>
                  </div>
                ) : (
                  <>
                    <h2 id="unit-inspection-drawer-title">Schedule Unit Walkthrough</h2>
                    <span className="maintenance-drawer-eyebrow">Unit {value(unit, "unitNumber", "—")} · Tenant and lease are locked to this workspace</span>
                  </>
                )}
              </div>
              <button type="button" className="maintenance-close-button" aria-label="Close drawer" onClick={() => setDrawer(null)} disabled={saving}>
                <X size={17} />
              </button>
            </header>

            {drawer.kind === "schedule" ? (
              <form className="unit-inspection-drawer-form" onSubmit={(event) => void scheduleOrCreate(event)}>
                <div className="maintenance-drawer-content">
                  <section className="maintenance-context-card unit-inspection-locked-context">
                    <div className="unit-inspection-context-title"><ClipboardCheck size={15} /><strong>Inspection context</strong></div>
                    <div><span>Unit</span><strong>Unit {value(unit, "unitNumber", "—")}</strong></div>
                    <div><span>Tenant</span><strong>{value(nested(tenant, "tenant") ?? tenant, "legalName", "No active tenant")}</strong></div>
                    <div><span>Lease ID</span><strong>{value(lease, "id", "No active lease")}</strong></div>
                  </section>
                  <section className="maintenance-form-section unit-inspection-form-section">
                    <h3>Visit details</h3>
                    <label className="maintenance-input-field">
                      <span>Inspection Type</span>
                      <select value={scheduleForm.type} onChange={(event) => {
                        const type = event.currentTarget.value as ScheduleForm["type"];
                        setScheduleForm((current) => ({ ...current, type }));
                      }} disabled={saving}>
                        <option value="MOVE_IN">Move-In Inspection</option>
                        <option value="ROUTINE">Routine</option>
                        <option value="MOVE_OUT">Move-Out</option>
                      </select>
                    </label>
                    <label className="maintenance-input-field">
                      <span>Date &amp; Time Window</span>
                      <input type="datetime-local" value={scheduleForm.scheduledAt} onChange={(event) => {
                        const scheduledAt = event.currentTarget.value;
                        setScheduleForm((current) => ({ ...current, scheduledAt }));
                      }} required disabled={saving} />
                    </label>
                  </section>
                  <section className="maintenance-form-section unit-inspection-form-section">
                    <h3>Inspector</h3>
                    <label className="maintenance-input-field">
                      <span>Inspector Name (Optional)</span>
                      <input type="text" maxLength={160} placeholder="Manager (Self) or external inspector" value={scheduleForm.inspectorName} onChange={(event) => {
                        const inspectorName = event.currentTarget.value;
                        setScheduleForm((current) => ({ ...current, inspectorName }));
                      }} disabled={saving} />
                    </label>
                    <label className="maintenance-input-field">
                      <span>Inspector Phone (Optional)</span>
                      <input type="tel" maxLength={40} placeholder="+250 ..." value={scheduleForm.inspectorPhone} onChange={(event) => {
                        const inspectorPhone = event.currentTarget.value;
                        setScheduleForm((current) => ({ ...current, inspectorPhone }));
                      }} disabled={saving} />
                    </label>
                  </section>
                  <section className="maintenance-form-section unit-inspection-form-section">
                    <label className="maintenance-input-field">
                      <span>Note to Tenant (Optional)</span>
                      <textarea rows={3} maxLength={4000} placeholder="Add a short note about the visit…" value={scheduleForm.tenantNote} onChange={(event) => {
                        const tenantNote = event.currentTarget.value;
                        setScheduleForm((current) => ({ ...current, tenantNote }));
                      }} disabled={saving} />
                    </label>
                  </section>
                  {error && <p className="maintenance-error-message" role="alert">{error}</p>}
                </div>
                <footer className="maintenance-drawer-footer">
                  <button type="button" className="maintenance-cancel-button" onClick={() => setDrawer(null)} disabled={saving}>Cancel</button>
                  <button type="submit" className="maintenance-forward-button" disabled={saving || !canEdit}>
                    {saving ? "Saving…" : "Schedule Visit"}
                  </button>
                </footer>
              </form>
            ) : (
              <>
                <div className="maintenance-drawer-content unit-inspection-drawer-content">
                  <section className="maintenance-context-card unit-inspection-locked-context">
                    <div className="unit-inspection-context-title"><ClipboardCheck size={15} /><strong>Tenant &amp; lease</strong></div>
                    <div><span>Unit</span><strong>Unit {value(unit, "unitNumber", "—")}</strong></div>
                    <div><span>Tenant</span><strong>{value(nested(nested(drawer.inspection, "tenancy"), "tenant") ?? tenant, "legalName", "No active tenant")}</strong></div>
                    <div><span>Lease ID</span><strong className="unit-inspection-lease-id">{value(nested(drawer.inspection, "lease"), "id") || value(lease, "id", "No active lease")}{(value(nested(drawer.inspection, "lease"), "id") || value(lease, "id")) && <button type="button" aria-label="Copy lease ID" title="Copy lease ID" onClick={() => {
                      const leaseId = value(nested(drawer.inspection, "lease"), "id") || value(lease, "id");
                      void navigator.clipboard.writeText(leaseId).then(
                        () => setSuccess("Lease ID copied."),
                        () => setError("The lease ID could not be copied."),
                      );
                    }}><Copy size={12} /></button>}</strong></div>
                    <div><span>Inspection Date</span><strong>{dateTimeLabel(value(drawer.inspection, "inspectedAt") || value(drawer.inspection, "scheduledAt"))}</strong></div>
                  </section>
                  <section className="maintenance-form-section unit-inspection-checklist-section">
                    <div className="unit-inspection-checklist-heading">
                      <div><h3>Walkthrough checklist</h3><span>Set the baseline condition, add notes and photos, then send it to the tenant.</span></div>
                    </div>
                    <div className="unit-inspection-checklist">
                      {checklist.map((item, index) => {
                        const conditionClass = item.condition === "DAMAGED" ? "needs-repair" : item.condition.toLowerCase().replaceAll("_", "-");
                        const hasMaintenance = Boolean(item.maintenanceRequest);
                        const tenantComments = commentsForItem(drawer.inspection, item);
                        const openFlags = tenantComments.filter((comment) =>
                          comment.isDispute === true && !value(comment, "resolvedAt"),
                        );
                        const visibleTenantComments = (isReadOnly ? tenantComments : openFlags).filter(hasTenantFeedback);
                        const latestConfirmation = [...tenantComments].reverse().find((comment) => comment.isDispute !== true);
                        const itemKey = item.id || item.area;
                        const isExpanded = expandedChecklistItems.includes(itemKey);
                        return (
                          <article className={`unit-inspection-checklist-row${openFlags.length ? " has-tenant-flag" : ""}`} key={`${item.id ?? item.area}-${index}`}>
                            <div className="unit-inspection-item-toolbar">
                              <div className="unit-inspection-area-heading">
                                <strong>{item.area}</strong>
                                {latestConfirmation && openFlags.length === 0 && <span className="unit-inspection-tenant-confirmed"><Check size={11} />Tenant Confirmed</span>}
                                {openFlags.length > 0 && <span className="unit-inspection-tenant-flagged">Tenant Flagged</span>}
                              </div>
                              <div className="unit-inspection-condition-pills" role="group" aria-label={`${item.area} baseline condition`}>
                                {(["GOOD", "FAIR", "NEEDS_REPAIR"] as const).map((condition) => {
                                  const label = condition === "NEEDS_REPAIR" ? "Needs Repair" : condition === "GOOD" ? "Good" : "Fair";
                                  const selected = item.condition === condition || (condition === "NEEDS_REPAIR" && item.condition === "DAMAGED");
                                  return isReadOnly
                                    ? selected
                                      ? <span className={`unit-inspection-condition-pill is-${conditionClass}`} key={condition}>Manager: {label}</span>
                                      : null
                                    : <button type="button" key={condition} className={`unit-inspection-condition-pill is-${condition.toLowerCase().replaceAll("_", "-")}${selected ? " is-selected" : ""}`} onClick={() => updateChecklistItem(index, { condition })} disabled={saving} aria-pressed={selected}>{label}</button>;
                                })}
                                {item.condition === "NOT_INSPECTED" && <span className="unit-inspection-unrated">Not rated</span>}
                              </div>
                              {!isReadOnly && (
                                <label className="unit-inspection-photo-add" aria-label={`Add photo for ${item.area}`}>
                                  <ImagePlus size={12} /> Photo
                                  <input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={saving} onChange={(event) => {
                                    const selected = Array.from(event.currentTarget.files ?? []);
                                    const remaining = Math.max(0, 6 - item.managerPhotos.length - item.newPhotos.length);
                                    updateChecklistItem(index, { newPhotos: [...item.newPhotos, ...selected.slice(0, remaining)] });
                                    event.currentTarget.value = "";
                                  }} />
                                </label>
                              )}
                              <button type="button" className={`unit-inspection-expand-button${isExpanded ? " is-expanded" : ""}`} aria-label={`${isExpanded ? "Collapse" : "Expand"} ${item.area} details`} aria-expanded={isExpanded} onClick={() => toggleChecklistItem(item)}>
                                <ChevronDown size={13} />
                              </button>
                            </div>
                            {isExpanded && (
                              <div className="unit-inspection-item-details">
                                {isReadOnly
                                  ? item.notes && <p className="unit-inspection-observation">{item.notes}</p>
                                  : <label className="unit-inspection-baseline-notes">
                                    <span>Manager baseline assessment ({conditionOptions.find((option) => option.value === item.condition)?.label ?? "Not rated"})</span>
                                    <textarea className="unit-inspection-observation-input" rows={2} maxLength={4000} placeholder="Baseline condition notes" value={item.notes} onChange={(event) => updateChecklistItem(index, { notes: event.currentTarget.value })} disabled={saving} />
                                  </label>}
                                {(item.managerPhotos.length > 0 || item.newPhotos.length > 0) && (
                                  <div className="unit-inspection-area-photos">
                                    {item.managerPhotos.map((photo, photoIndex) => {
                                      const fileId = value(photo, "fileId") || value(nested(photo, "file"), "id");
                                      return fileId ? <button type="button" key={value(photo, "id") || fileId} onClick={() => onDownload(fileId)}><Camera size={11} />{value(nested(photo, "file"), "fileName", `Manager photo ${photoIndex + 1}`)}</button> : null;
                                    })}
                                    {item.newPhotos.map((photo) => <span key={`${photo.name}-${photo.lastModified}`}>{photo.name}</span>)}
                                  </div>
                                )}
                                {visibleTenantComments.map((comment) => {
                                  const media = rowsFor(comment, "media");
                                  const accepted = item.acceptedTenantCommentIds.includes(value(comment, "id"));
                                  const resolved = Boolean(value(comment, "resolvedAt"));
                                  return (
                                    <article className={`unit-inspection-tenant-comment${comment.isDispute === true ? " is-dispute" : ""}`} key={value(comment, "id")}>
                                      <div className="unit-inspection-tenant-comment-heading">
                                        <strong>{comment.isDispute === true ? "Tenant discrepancy" : "Tenant response"}</strong>
                                        <time>{dateTimeLabel(value(comment, "createdAt"))}</time>
                                      </div>
                                      <span>{value(nested(comment, "tenant"), "legalName", "Tenant")}</span>
                                      {hasInformativeTenantComment(comment) && <p>{value(comment, "comment")}</p>}
                                      {media.length > 0 && (
                                        <div className="unit-inspection-tenant-photos">
                                          {media.map((photo, photoIndex) => {
                                            const fileId = value(photo, "fileId") || value(nested(photo, "file"), "id");
                                            return fileId ? <button type="button" key={value(photo, "id") || fileId} onClick={() => onDownload(fileId)}>{value(nested(photo, "file"), "fileName", `Tenant photo ${photoIndex + 1}`)}</button> : null;
                                          })}
                                        </div>
                                      )}
                                      {resolved && value(comment, "resolutionNote") && (
                                        <div className="unit-inspection-resolution-note"><strong>Manager response</strong><p>{value(comment, "resolutionNote")}</p></div>
                                      )}
                                      {comment.isDispute === true && (
                                        isReadOnly
                                          ? <small className={resolved ? "is-resolved" : "is-open"}>{resolved ? "Resolved" : "Awaiting manager response"}</small>
                                          : <button type="button" className="unit-inspection-resolve-flag" onClick={() => acceptTenantFlag(index, comment)} disabled={saving || accepted}>{accepted ? "Flag accepted into baseline" : "Resolve & Accept Flag"}</button>
                                      )}
                                    </article>
                                  );
                                })}
                                {!isReadOnly && ["NEEDS_REPAIR", "DAMAGED"].includes(item.condition) && (
                                  hasMaintenance
                                    ? <span className="unit-inspection-ticket-created"><Check size={12} /> Maintenance ticket created</span>
                                    : <button type="button" className="unit-inspection-create-ticket" onClick={() => void createMaintenanceTicket(index)} disabled={saving}>Create Maintenance Ticket <ArrowUpRight size={12} /></button>
                                )}
                              </div>
                            )}
                          </article>
                        );
                      })}
                    </div>
                    {!isReadOnly && (
                      <div className="unit-inspection-add-area">
                        <input type="text" maxLength={120} placeholder="Add a custom area" value={newArea} onChange={(event) => setNewArea(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addArea(); } }} disabled={saving} />
                        <button type="button" onClick={addArea} disabled={saving || !newArea.trim()}><Plus size={13} /> Add Area</button>
                      </div>
                    )}
                  {overallTenantComments.some(hasTenantFeedback) && (
                    <section className={`unit-inspection-overall-feedback${isReadOnly ? " is-read-only" : ""}`}>
                      <h3>Overall tenant feedback</h3>
                      {isReadOnly
                        ? overallTenantComments.filter(hasTenantFeedback).map((comment) => {
                          const media = rowsFor(comment, "media");
                          const resolved = Boolean(value(comment, "resolvedAt"));
                          return (
                            <article className={`unit-inspection-tenant-comment${comment.isDispute === true ? " is-dispute" : ""}`} key={value(comment, "id")}>
                              <div className="unit-inspection-tenant-comment-heading">
                                <strong>{comment.isDispute === true ? "Tenant discrepancy" : "Tenant response"}</strong>
                                <time>{dateTimeLabel(value(comment, "createdAt"))}</time>
                              </div>
                              <span>{value(nested(comment, "tenant"), "legalName", "Tenant")}</span>
                              {hasInformativeTenantComment(comment) && <p>{value(comment, "comment")}</p>}
                              {media.length > 0 && (
                                <div className="unit-inspection-tenant-photos">
                                  {media.map((photo, photoIndex) => {
                                    const fileId = value(photo, "fileId") || value(nested(photo, "file"), "id");
                                    return fileId ? <button type="button" key={value(photo, "id") || fileId} onClick={() => onDownload(fileId)}>{value(nested(photo, "file"), "fileName", `Tenant photo ${photoIndex + 1}`)}</button> : null;
                                  })}
                                </div>
                              )}
                              {resolved && value(comment, "resolutionNote") && (
                                <div className="unit-inspection-resolution-note"><strong>Manager response</strong><p>{value(comment, "resolutionNote")}</p></div>
                              )}
                              {comment.isDispute === true && <small className={resolved ? "is-resolved" : "is-open"}>{resolved ? "Resolved" : "Awaiting manager response"}</small>}
                            </article>
                          );
                        })
                        : overallTenantFlags.map((comment) => {
                          const commentId = value(comment, "id");
                          const accepted = acceptedOverallCommentIds.includes(commentId);
                          return (
                            <article className={accepted ? "is-accepted" : ""} key={commentId}>
                              <p>{value(comment, "comment")}</p>
                              {rowsFor(comment, "media").map((photo, photoIndex) => {
                                const fileId = value(photo, "fileId") || value(nested(photo, "file"), "id");
                                return fileId ? <button type="button" key={value(photo, "id") || fileId} onClick={() => onDownload(fileId)}><Camera size={11} />{value(nested(photo, "file"), "fileName", `Tenant photo ${photoIndex + 1}`)}</button> : null;
                              })}
                              <button type="button" className="unit-inspection-resolve-flag" disabled={saving || accepted} onClick={() => {
                                const reason = value(comment, "comment").trim();
                                setReportNotes((current) => current.includes(reason) ? current : [current.trim(), reason].filter(Boolean).join("\n\n"));
                                setAcceptedOverallCommentIds((current) => [...new Set([...current, commentId])]);
                              }}>{accepted ? "Flag accepted into baseline" : "Resolve & Accept Flag"}</button>
                            </article>
                          );
                        })}
                    </section>
                  )}
                  </section>
                  {!isReadOnly && (
                    <section className="maintenance-form-section unit-inspection-form-section">
                      <label className="maintenance-input-field">
                        <span>Note to Tenant (Optional)</span>
                        <textarea rows={3} maxLength={4000} placeholder="Share an optional note with the inspection report…" value={tenantNote} onChange={(event) => setTenantNote(event.currentTarget.value)} disabled={saving} />
                      </label>
                    </section>
                  )}
                  {isReadOnly && value(drawer.inspection, "tenantNote") && (
                    <section className="maintenance-description unit-inspection-report-note"><span>Note to Tenant</span><p>{value(drawer.inspection, "tenantNote")}</p></section>
                  )}
                  {isReadOnly && value(drawer.inspection, "reportNotes") && (
                    <section className="maintenance-description unit-inspection-report-note"><span>Report Notes</span><p>{value(drawer.inspection, "reportNotes")}</p></section>
                  )}
                  {isReadOnly && value(drawer.inspection, "status") === "DISPUTED" && canEdit && (
                    <section className="unit-inspection-resolution-panel">
                      <label className="maintenance-input-field">
                        <span>Resolution note (required)</span>
                        <textarea rows={3} maxLength={4000} placeholder="Explain how the tenant's concern was addressed…" value={resolutionNote} onChange={(event) => {
                          const note = event.currentTarget.value;
                          setResolutionNote(note);
                        }} disabled={saving} />
                      </label>
                    </section>
                  )}
                  <section className="unit-inspection-approval-card" aria-label="Approval status">
                    <h3>Approval Status</h3>
                    <div className="unit-inspection-approval-grid">
                      <article className={value(drawer.inspection, "inspectedAt") ? "is-approved" : "is-pending"}>
                        <span>Manager Approval</span>
                        <strong>{value(drawer.inspection, "inspectedAt")
                          ? `Approved by ${value(nested(drawer.inspection, "reviewedBy"), "name") || value(drawer.inspection, "inspectorName", "Property Manager")} · ${dateTimeLabel(value(drawer.inspection, "reviewedAt") || value(drawer.inspection, "inspectedAt"))}`
                          : "Pending submission"}</strong>
                      </article>
                      <article className={value(drawer.inspection, "tenantAcknowledgedAt") ? "is-approved" : "is-pending"}>
                        <span>Tenant Approval</span>
                        <strong>{value(drawer.inspection, "tenantAcknowledgedAt")
                          ? `Approved by ${value(nested(nested(drawer.inspection, "tenancy"), "tenant") ?? tenant, "legalName", "Tenant")} · ${dateTimeLabel(value(drawer.inspection, "tenantAcknowledgedAt"))}`
                          : "Waiting for tenant"}</strong>
                      </article>
                    </div>
                  </section>
                  {error && <p className="maintenance-error-message" role="alert">{error}</p>}
                  {success && <p className="unit-inspection-success" role="status">{success}</p>}
                </div>
                <footer className="maintenance-drawer-footer unit-inspection-walkthrough-footer">
                  {isReadOnly ? (
                    <>
                      <button type="button" className="maintenance-cancel-button" onClick={() => setDrawer(null)}>Close</button>
                      {isLocked && <button type="button" className="maintenance-forward-button" onClick={() => window.print()}><Printer size={14} /> Print / Export PDF</button>}
                    </>
                  ) : (
                    <>
                      <span className="unit-inspection-flag-count">{flaggedCount} flagged</span>
                      {value(drawer.inspection, "status") !== "DISPUTED" && <button type="button" className="maintenance-cancel-button" onClick={() => void saveDraft()} disabled={saving || !canEdit}>{saving ? "Saving…" : "Save Draft"}</button>}
                      <button type="button" className="maintenance-forward-button" onClick={() => void submitToTenant()} disabled={saving || !canEdit || unfinishedCount > 0 || flagsNotAcceptedCount > 0}>
                        {saving ? "Submitting…" : value(drawer.inspection, "status") === "DISPUTED" ? "Approve Updated Baseline" : <><Send size={13} /> Approve &amp; Send to Tenant</>}
                      </button>
                    </>
                  )}
                </footer>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
