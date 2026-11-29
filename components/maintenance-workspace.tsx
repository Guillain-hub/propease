"use client";

import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import {
  ArrowUpRight,
  Check,
  Clock3,
  Image as ImageIcon,
  Pencil,
  Phone,
  Plus,
  Search,
  Wrench,
  X,
} from "lucide-react";

type Row = Record<string, unknown>;
type MaintenanceStatusFilter = "all" | "open" | "in-progress" | "resolved";
type PriorityFilter = "all" | "urgent" | "medium" | "low";
type CostPayer = "OWNER_EXPENSE" | "TENANT_CHARGEABLE";

export type CreateMaintenanceInput = {
  unitId: string;
  tenantId?: string;
  category: string;
  description: string;
  priority: "LOW" | "NORMAL" | "HIGH" | "URGENT";
  assignedPersonName?: string;
  assignedPersonPhone?: string;
  shareTechnicianWithTenant: boolean;
};

type MaintenanceWorkspaceProps = {
  rows: Row[];
  ticketCodeRows?: Row[];
  units: Row[];
  tenancies: Row[];
  canEdit: boolean;
  scope?: "property" | "unit";
  fixedUnitId?: string;
  onUpdate: (row: Row, status: string, changes?: Row) => Promise<string | null>;
  onCreate: (input: CreateMaintenanceInput) => Promise<string | null>;
  onViewLease?: () => void;
  onGetPhotoUrl: (fileId: string) => Promise<string>;
};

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
  return Array.isArray(entry) ? entry.filter((item): item is Row => Boolean(item) && typeof item === "object") : [];
}

function statusGroup(status: string): "open" | "in-progress" | "resolved" | "rejected" {
  if (status === "COMPLETED") return "resolved";
  if (status === "IN_PROGRESS" || status === "COMPLETION_REPORTED") return "in-progress";
  if (status === "REJECTED") return "rejected";
  return "open";
}

function statusLabel(status: string): string {
  const group = statusGroup(status);
  if (group === "resolved") return "Resolved";
  if (group === "in-progress") return "In Progress";
  if (group === "rejected") return "Rejected";
  return "Open";
}

function priorityLabel(priority: string): "Urgent" | "Medium" | "Low" {
  if (priority === "URGENT") return "Urgent";
  if (priority === "LOW") return "Low";
  return "Medium";
}

function issueTitle(description: string, fallback: string): string {
  const firstParagraph = description.trim().split(/\r?\n\s*\r?\n/)[0]?.trim() ?? "";
  if (firstParagraph && firstParagraph !== description.trim()) return firstParagraph;
  const sentence = firstParagraph
    .split(/\s+(?:could you|can you|please|help me|i need|we need)\b/i)[0]
    .split(/[.!?](?:\s|$)/)[0]
    .trim();
  return sentence || fallback;
}

function formatRwf(raw: unknown): string {
  const amount = Number(raw ?? 0);
  if (!Number.isFinite(amount)) return "RWF 0";
  return `RWF ${new Intl.NumberFormat("en", { maximumFractionDigits: 0 }).format(amount)}`;
}

function dateLabel(raw: unknown): string {
  if (typeof raw !== "string" || !raw) return "—";
  const date = new Date(raw);
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function ticketSearchData(row: Row, ticketCode: string, tenancy?: Row): string {
  return [
    ticketCode,
    value(row, "category"),
    issueTitle(value(row, "description"), value(row, "category", "Maintenance request")),
    value(nested(row, "unit"), "unitNumber"),
    value(nested(row, "tenant"), "legalName"),
    value(nested(tenancy, "tenant"), "legalName"),
  ].join(" ").toLocaleLowerCase();
}

function activeTenancyForUnit(tenancies: Row[], unitId: string): Row | undefined {
  return tenancies.find((tenancy) =>
    value(nested(tenancy, "unit"), "id") === unitId &&
    ["ACTIVE", "UPCOMING"].includes(value(tenancy, "status")),
  );
}

function contractorName(row: Row): string {
  return value(row, "assignedPersonName") || value(nested(row, "assignedTo"), "name", "Unassigned");
}

function contractorPhone(row: Row): string {
  return value(row, "assignedPersonPhone") || value(nested(row, "assignedTo"), "phone");
}

function costPayerLabel(value: string): string {
  return value === "TENANT_CHARGEABLE" ? "Tenant Chargeable" : "Owner Expense";
}

function getTicketCodes(rows: Row[]): Map<string, string> {
  const chronological = [...rows].sort((a, b) => {
    const timeDifference = value(a, "createdAt").localeCompare(value(b, "createdAt"));
    return timeDifference || value(a, "id").localeCompare(value(b, "id"));
  });
  return new Map(chronological.map((row, index) => [
    value(row, "id"),
    `MNT-${String(index + 1).padStart(3, "0")}`,
  ]));
}

export function MaintenanceWorkspace({
  rows,
  ticketCodeRows,
  units,
  tenancies,
  canEdit,
  scope = "property",
  fixedUnitId,
  onUpdate,
  onCreate,
  onViewLease,
  onGetPhotoUrl,
}: MaintenanceWorkspaceProps) {
  const [statusFilter, setStatusFilter] = useState<MaintenanceStatusFilter>("all");
  const [priorityFilter, setPriorityFilter] = useState<PriorityFilter>("all");
  const [search, setSearch] = useState("");
  const [selectedRequest, setSelectedRequest] = useState<Row | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [photoUrls, setPhotoUrls] = useState<Record<string, string>>({});
  const [photoLoading, setPhotoLoading] = useState(false);
  const isUnitScoped = scope === "unit";

  const ticketCodes = useMemo(() => getTicketCodes(ticketCodeRows ?? rows), [rows, ticketCodeRows]);
  const contractorSuggestions = useMemo(
    () => [...new Set(rows.map((row) => value(row, "assignedPersonName").trim()).filter(Boolean))],
    [rows],
  );
  const requestId = value(selectedRequest, "id");
  const media = useMemo(
    () => rowsFor(selectedRequest, "media").filter((entry) =>
      value(nested(entry, "file"), "mimeType").startsWith("image/"),
    ),
    [selectedRequest],
  );

  useEffect(() => {
    let active = true;
    const photoIds = media
      .map((entry) => value(entry, "fileId") || value(nested(entry, "file"), "id"))
      .filter(Boolean);
    if (!requestId || !photoIds.length) {
      setPhotoUrls({});
      return () => { active = false; };
    }
    setPhotoLoading(true);
    void Promise.all(photoIds.map(async (fileId) => [fileId, await onGetPhotoUrl(fileId)] as const))
      .then((entries) => {
        if (active) setPhotoUrls(Object.fromEntries(entries));
      })
      .catch(() => {
        if (active) {
          setPhotoUrls({});
          setError("Photo evidence could not be loaded. Close and reopen the request to try again.");
        }
      })
      .finally(() => {
        if (active) setPhotoLoading(false);
      });
    return () => { active = false; };
  }, [media, onGetPhotoUrl, requestId]);

  const statusCounts = useMemo(() => ({
    all: rows.length,
    open: rows.filter((row) => statusGroup(value(row, "status")) === "open").length,
    "in-progress": rows.filter((row) => statusGroup(value(row, "status")) === "in-progress").length,
    resolved: rows.filter((row) => statusGroup(value(row, "status")) === "resolved").length,
  }), [rows]);

  const kpis = useMemo(() => {
    const openRows = rows.filter((row) => statusGroup(value(row, "status")) === "open");
    const now = new Date();
    const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const resolvedThisMonth = rows.filter((row) =>
      statusGroup(value(row, "status")) === "resolved" &&
      value(row, "completedAt", value(row, "updatedAt")).slice(0, 7) === monthKey,
    );
    return {
      urgent: openRows.filter((row) => value(row, "priority") === "URGENT").length,
      inProgress: statusCounts["in-progress"],
      resolved: resolvedThisMonth.length,
      spend: resolvedThisMonth.reduce((total, row) => total + Number(row.actualCost ?? 0), 0),
    };
  }, [rows, statusCounts]);

  const filteredRows = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return [...rows]
      .filter((row) => {
        const status = statusGroup(value(row, "status"));
        if (statusFilter !== "all" && status !== statusFilter) return false;
        const priority = priorityLabel(value(row, "priority")).toLocaleLowerCase() as PriorityFilter;
        if (priorityFilter !== "all" && priority !== priorityFilter) return false;
        return !query || ticketSearchData(row, ticketCodes.get(value(row, "id")) ?? "", tenancyFor(row)).includes(query);
      })
      .sort((a, b) => value(b, "createdAt").localeCompare(value(a, "createdAt")));
  }, [rows, search, statusFilter, priorityFilter, ticketCodes, tenancies]);

  function tenancyFor(row: Row): Row | undefined {
    const tenantId = value(nested(row, "tenant"), "id") || value(row, "tenantId");
    const unitId = value(nested(row, "unit"), "id") || value(row, "unitId");
    return tenancies.find((tenancy) =>
      (!tenantId || value(nested(tenancy, "tenant"), "id") === tenantId) &&
      value(nested(tenancy, "unit"), "id") === unitId,
    );
  }

  return (
    <div className="maintenance-workspace">
      <section className="maintenance-kpi-grid" aria-label="Maintenance summary">
        <article className="maintenance-kpi-card">
          <span>Open Requests</span>
          <div><strong className="tabular-nums">{statusCounts.open}</strong><span className="maintenance-urgent-badge">{kpis.urgent} Urgent</span></div>
        </article>
        <article className="maintenance-kpi-card">
          <span>In Progress</span>
          <strong className="tabular-nums">{kpis.inProgress}</strong>
        </article>
        <article className="maintenance-kpi-card">
          <span>Resolved This Month</span>
          <strong className="tabular-nums">{kpis.resolved}</strong>
        </article>
        <article className="maintenance-kpi-card">
          <span>Maintenance Spend (MTD)</span>
          <strong className="tabular-nums">{formatRwf(kpis.spend)}</strong>
          <small>Resolved requests only</small>
        </article>
      </section>

      <section className="maintenance-list-card bg-white border border-slate-200">
        <header className="maintenance-list-heading">
          <div>
            <h3>Maintenance requests</h3>
            <p>Track tenant-reported issues, contractor details, and repair costs.</p>
          </div>
          {canEdit && (
            <button type="button" className="maintenance-log-button" onClick={() => { setError(""); setLogOpen(true); }}>
              <Plus size={16} /> Log Maintenance Request
            </button>
          )}
        </header>
        <div className="maintenance-toolbar">
          <div className="maintenance-status-filters" role="group" aria-label="Filter by status">
            {([
              ["all", "All"],
              ["open", "Open"],
              ["in-progress", "In Progress"],
              ["resolved", "Resolved"],
            ] as const).map(([filter, label]) => (
              <button
                type="button"
                key={filter}
                aria-pressed={statusFilter === filter}
                className={statusFilter === filter ? "is-selected" : ""}
                onClick={() => setStatusFilter(filter)}
              >
                {label}<span>{statusCounts[filter]}</span>
              </button>
            ))}
          </div>
          <label className="maintenance-search">
            <Search size={16} aria-hidden="true" />
            <span className="visually-hidden">Search maintenance requests</span>
            <input
              type="search"
              placeholder={isUnitScoped ? "Search ID, issue, category" : "Search ID, issue, unit, tenant, category"}
              value={search}
              onChange={(event) => setSearch(event.currentTarget.value)}
            />
          </label>
          <label className="maintenance-priority-filter">
            <span>Priority</span>
            <select value={priorityFilter} onChange={(event) => setPriorityFilter(event.currentTarget.value as PriorityFilter)}>
              <option value="all">All</option>
              <option value="urgent">Urgent</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </label>
        </div>

        <div className="maintenance-table-scroll">
          <table className="maintenance-request-table">
            <thead>
              <tr>
                <th scope="col">Ticket &amp; Issue</th>
                {!isUnitScoped && <th scope="col">Unit &amp; Tenant</th>}
                <th scope="col">Priority</th>
                <th scope="col">Status</th>
                <th scope="col">Technician</th>
                <th scope="col">Cost</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((row) => {
                const id = value(row, "id");
                const code = ticketCodes.get(id) ?? "MNT-000";
                const tenant = tenancyFor(row);
                const unitNumber = value(nested(row, "unit"), "unitNumber", "—");
                const tenantName = value(nested(row, "tenant"), "legalName") || value(nested(tenant, "tenant"), "legalName", "Not linked");
                const status = value(row, "status");
                const priority = priorityLabel(value(row, "priority"));
                const completed = statusGroup(status) === "resolved";
                const rowState = statusGroup(status);
                const label = issueTitle(value(row, "description"), value(row, "category", "Maintenance request"));
                const prioritySource = row.priorityOverridden
                  ? "Manager override"
                  : value(row, "tenantId") ? "By Tenant" : "Set by Manager";
                return (
                  <tr key={id}>
                    <td>
                      <div className="maintenance-ticket-cell">
                        <div><strong>{code}</strong><span className="maintenance-category-badge">{value(row, "category", "General")}</span></div>
                        <span className="maintenance-issue-title">{label}</span>
                      </div>
                    </td>
                    {!isUnitScoped && (
                      <td>
                        <div className="maintenance-tenant-cell">
                          <strong>Unit {unitNumber}</strong>
                          <span>{tenantName}</span>
                          <button type="button" onClick={() => onViewLease?.()}>View Lease <ArrowUpRight size={12} /></button>
                        </div>
                      </td>
                    )}
                    <td>
                      <div className="maintenance-priority-cell">
                        <span className={`maintenance-priority-pill priority-${priority.toLowerCase()}`}>{priority}</span>
                        <small>{prioritySource}</small>
                      </div>
                    </td>
                    <td><span className={`maintenance-status-pill status-${rowState}`}><i />{statusLabel(status)}</span></td>
                    <td>
                      <div className="maintenance-technician-cell">
                        <strong>{contractorName(row)}</strong>
                        {contractorPhone(row) && <a href={`tel:${contractorPhone(row)}`}>{contractorPhone(row)}</a>}
                      </div>
                    </td>
                    <td className="maintenance-cost-cell">
                      {completed
                        ? <strong className="tabular-nums">{formatRwf(row.actualCost)}</strong>
                        : <span>Pending completion</span>}
                    </td>
                    <td>
                      <button
                        type="button"
                        className={rowState === "open"
                          ? "maintenance-row-primary"
                          : "maintenance-row-secondary maintenance-manage-action"}
                        onClick={() => {
                          setError("");
                          setSelectedRequest(row);
                        }}
                      >
                        {rowState === "open" ? "Triage" : "Manage"}
                      </button>
                    </td>
                  </tr>
                );
              })}
              {!filteredRows.length && (
                <tr><td className="maintenance-table-empty" colSpan={isUnitScoped ? 6 : 7}>
                  {rows.length ? "No requests match these filters." : "No maintenance requests yet. Log a request to get started."}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {selectedRequest && (
        <MaintenanceDrawer
          key={requestId}
          request={selectedRequest}
          ticketCode={ticketCodes.get(requestId) ?? "MNT-000"}
          tenancies={tenancies}
          contractorSuggestions={contractorSuggestions}
          canEdit={canEdit}
          showViewLease={!isUnitScoped}
          saving={saving}
          error={error}
          photoUrls={photoUrls}
          photoLoading={photoLoading}
          onClose={() => setSelectedRequest(null)}
          onViewLease={() => {
            setSelectedRequest(null);
            onViewLease?.();
          }}
          onSave={async (nextStatus, changes) => {
            setSaving(true);
            setError("");
            try {
              const message = await onUpdate(selectedRequest, nextStatus, changes);
              if (message) {
                setError(message);
                return false;
              }
              setSelectedRequest((current) => {
                if (!current) return current;
                const note = typeof changes.managerNote === "string" ? changes.managerNote.trim() : "";
                const activity = note
                  ? {
                      id: `local-${Date.now()}`,
                      actorLabel: "Property manager",
                      action: "STATUS_UPDATED",
                      fromStatus: value(current, "status"),
                      toStatus: nextStatus,
                      details: note,
                      createdAt: new Date().toISOString(),
                    }
                  : null;
                return {
                  ...current,
                  ...changes,
                  status: nextStatus,
                  ...(activity ? { activities: [...rowsFor(current, "activities"), activity] } : {}),
                };
              });
              return true;
            } finally {
              setSaving(false);
            }
          }}
        />
      )}
      {logOpen && (
        <LogMaintenanceDrawer
          units={units}
          tenancies={tenancies}
          contractorSuggestions={contractorSuggestions}
          fixedUnitId={isUnitScoped ? fixedUnitId : undefined}
          saving={saving}
          error={error}
          onClose={() => setLogOpen(false)}
          onCreate={async (input) => {
            setSaving(true);
            setError("");
            try {
              const message = await onCreate(input);
              if (message) {
                setError(message);
                return false;
              }
              setLogOpen(false);
              return true;
            } finally {
              setSaving(false);
            }
          }}
        />
      )}
    </div>
  );
}

function MaintenanceDrawer({
  request,
  ticketCode,
  tenancies,
  contractorSuggestions,
  canEdit,
  showViewLease,
  saving,
  error,
  photoUrls,
  photoLoading,
  onClose,
  onViewLease,
  onSave,
}: {
  request: Row;
  ticketCode: string;
  tenancies: Row[];
  contractorSuggestions: string[];
  canEdit: boolean;
  showViewLease: boolean;
  saving: boolean;
  error: string;
  photoUrls: Record<string, string>;
  photoLoading: boolean;
  onClose: () => void;
  onViewLease: () => void;
  onSave: (status: string, changes: Row) => Promise<boolean>;
}) {
  const requestStatus = value(request, "status");
  const hasSavedMaintenanceDetails = Boolean(
    value(request, "assignedPersonName").trim() ||
    value(request, "assignedPersonPhone").trim() ||
    value(nested(request, "assignedTo"), "name").trim() ||
    value(nested(request, "assignedTo"), "phone").trim() ||
    value(request, "visitDateWindow").trim() ||
    value(request, "managerNote").trim() ||
    value(request, "actualCost").trim() ||
    value(request, "actualCostPayer").trim() ||
    request.shareTechnicianWithTenant === false
  );
  const [draftStatus, setDraftStatus] = useState(requestStatus);
  const [isEditing, setIsEditing] = useState(false);
  const requestPriority = value(request, "priority", "NORMAL");
  const [priority, setPriority] = useState(requestPriority);
  const [technicianName, setTechnicianName] = useState(value(request, "assignedPersonName"));
  const [technicianPhone, setTechnicianPhone] = useState(value(request, "assignedPersonPhone"));
  const savedTechnicianPhone = technicianPhone.trim() || contractorPhone(request);
  const [visitWindow, setVisitWindow] = useState(value(request, "visitDateWindow"));
  const [shareContact, setShareContact] = useState(request.shareTechnicianWithTenant !== false);
  const [finalCost, setFinalCost] = useState(value(request, "actualCost", "0"));
  const [costPayer, setCostPayer] = useState<CostPayer>(
    value(request, "actualCostPayer", "OWNER_EXPENSE") === "TENANT_CHARGEABLE" ? "TENANT_CHARGEABLE" : "OWNER_EXPENSE",
  );
  const [tenantNote, setTenantNote] = useState("");
  const [photoPreview, setPhotoPreview] = useState("");
  const tenancy = tenancies.find((entry) =>
    value(nested(entry, "tenant"), "id") === value(nested(request, "tenant"), "id") &&
    value(nested(entry, "unit"), "id") === value(nested(request, "unit"), "id"),
  );
  const tenantName = value(nested(request, "tenant"), "legalName") || value(nested(tenancy, "tenant"), "legalName", "Not linked");
  const tenantPhone = value(nested(tenancy, "tenant"), "phone");
  const currentPriorityLabel = priorityLabel(priority);
  const prioritySource = request.priorityOverridden || priority !== requestPriority
    ? "Manager-set"
    : value(nested(request, "tenant"), "id") ? "Tenant-set" : "Manager-set";
  const tenantInitials = tenantName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
  const isResolvedDraft = draftStatus === "COMPLETED";
  const description = value(request, "description");
  const descriptionLines = description.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const descriptionLead = descriptionLines[0] ?? "";
  const descriptionRemainder = descriptionLines.slice(1).join("\n");
  const reportedAt = dateLabel(request.createdAt);

  function changesForSave(): Row {
    const note = tenantNote.trim();
    return {
      ...(priority !== requestPriority ? { priority } : {}),
      assignedPersonName: technicianName.trim(),
      assignedPersonPhone: technicianPhone.trim(),
      visitDateWindow: visitWindow.trim(),
      shareTechnicianWithTenant: shareContact,
      ...(note ? { managerNote: note } : {}),
      ...(isResolvedDraft ? {
        actualCost: finalCost.trim() || "0",
        actualCostPayer: costPayer,
      } : {}),
    };
  }

  async function save(nextStatus = draftStatus): Promise<boolean> {
    if (!canEdit || saving) return false;
    if (nextStatus === "ASSIGNED" && (!technicianName.trim() || !technicianPhone.trim())) {
      return false;
    }
    const saved = await onSave(nextStatus, changesForSave());
    if (saved) {
      setDraftStatus(nextStatus);
      setTenantNote("");
      setIsEditing(false);
    }
    return saved;
  }

  function acknowledgeAndStart() {
    setDraftStatus("IN_PROGRESS");
    setIsEditing(true);
  }

  return (
    <>
      <div className="maintenance-drawer-backdrop" onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }} />
      <aside className="maintenance-drawer maintenance-manage-drawer" role="dialog" aria-modal="true" aria-labelledby="maintenance-drawer-title">
        <header className="maintenance-drawer-header">
          <div className="maintenance-drawer-header-content">
            <div className="maintenance-drawer-title-row">
              <span className="maintenance-ticket-code">{ticketCode}</span>
              <span className="maintenance-category-badge">{value(request, "category")}</span>
            </div>
            <h2 id="maintenance-drawer-title">{issueTitle(description, value(request, "category", "Maintenance request"))}</h2>
            <div className="maintenance-drawer-header-meta">
              <div className="maintenance-header-field">
                <span>Status</span>
                <span className={`maintenance-status-pill status-${statusGroup(draftStatus)}`}><i />{statusLabel(draftStatus)}</span>
              </div>
              <label className="maintenance-header-field maintenance-header-priority">
                <span>Priority</span>
                {canEdit && isEditing ? (
                  <select aria-label="Maintenance priority" value={priority} onChange={(event) => setPriority(event.currentTarget.value)}>
                    <option value="URGENT">Urgent</option>
                    <option value="NORMAL">Medium</option>
                    <option value="LOW">Low</option>
                  </select>
                ) : (
                  <span className={`maintenance-priority-pill priority-${currentPriorityLabel.toLowerCase()}`}>{currentPriorityLabel}</span>
                )}
                <small className="maintenance-priority-source">{prioritySource}</small>
              </label>
            </div>
          </div>
          <button type="button" className="maintenance-close-button" aria-label="Close maintenance request" onClick={onClose}><X size={18} /></button>
        </header>

        <div className="maintenance-drawer-content">
          <section className="maintenance-context-card bg-slate-50 border border-slate-200">
            <div className="maintenance-context-heading">
              <span className="maintenance-tenant-avatar">{tenantInitials || "TN"}</span>
              <div className="maintenance-tenant-identity">
                <strong>{tenantName} {showViewLease && <button type="button" onClick={onViewLease}>View Lease <ArrowUpRight size={11} /></button>}</strong>
                <span>Unit {value(nested(request, "unit"), "unitNumber", "—")}{tenantPhone && <> · <a href={`tel:${tenantPhone}`}>{tenantPhone}</a></>}</span>
              </div>
              <span className="maintenance-reported-chip"><Clock3 size={11} />Reported {reportedAt}</span>
            </div>
            <div className="maintenance-description">
              <p>
                <strong>TENANT ISSUE DESCRIPTION:</strong>{" "}{descriptionLead}
                {descriptionRemainder && <span className="maintenance-description-remainder">{descriptionRemainder}</span>}
              </p>
            </div>
            <div className="maintenance-evidence">
              <span>Tenant photo evidence</span>
              {mediaForRequest(request).length ? (
                <div className="maintenance-photo-grid">
                  {mediaForRequest(request).map((photo, index) => {
                    const fileId = value(photo, "fileId") || value(nested(photo, "file"), "id");
                    return (
                      <button
                        type="button"
                        className="maintenance-photo-thumb"
                        key={value(photo, "id", fileId)}
                        onClick={() => photoUrls[fileId] && setPhotoPreview(photoUrls[fileId])}
                        aria-label={`View ${value(nested(photo, "file"), "fileName", "maintenance evidence photo")}`}
                      >
                        <span className="maintenance-photo-icon">
                          {photoUrls[fileId] ? <img src={photoUrls[fileId]} alt="" /> : <ImageIcon size={15} />}
                        </span>
                        <span className="maintenance-photo-label">
                          <strong>{value(nested(photo, "file"), "fileName", `Maintenance photo ${index + 1}`)}</strong>
                          <small>{photoLoading ? "Loading photo" : `Click to inspect photo #${index + 1}`}</small>
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : <p className="maintenance-no-evidence">No photos attached.</p>}
            </div>
          </section>

          <section className="maintenance-quick-action">
            <div>
              <strong>1-Click Status Action</strong>
              <small>
                {isResolvedDraft
                  ? "Confirm the final repair cost before saving"
                  : statusGroup(draftStatus) === "open"
                    ? "Start work to reveal technician assignment"
                    : "Mark resolved when the repair is complete"}
              </small>
            </div>
            <div className="maintenance-quick-action-buttons">
              {canEdit && statusGroup(draftStatus) === "open" && (
                <button type="button" className="maintenance-acknowledge-button" onClick={() => void acknowledgeAndStart()} disabled={saving}>
                  <ArrowUpRight size={13} />{saving ? "Starting…" : "Acknowledge & Start"}
                </button>
              )}
              {canEdit && ["open", "in-progress"].includes(statusGroup(draftStatus)) && (
                <button type="button" className="maintenance-resolve-button" onClick={() => {
                  setDraftStatus("COMPLETED");
                  setIsEditing(true);
                }} disabled={saving}>
                  <Check size={13} />Mark Resolved
                </button>
              )}
              {statusGroup(draftStatus) === "resolved" && <span className="maintenance-resolution-ready">Resolution cost ready to save</span>}
            </div>
          </section>

          {!isEditing ? (
            <section className="maintenance-summary-section">
              <div className="maintenance-summary-heading">
                <div>
                  <h3>Maintenance details</h3>
                  <p>Current assignment and repair information</p>
                </div>
                {canEdit && draftStatus !== "REJECTED" && (hasSavedMaintenanceDetails || statusGroup(draftStatus) !== "open") && (
                  <button type="button" className="maintenance-edit-button" onClick={() => setIsEditing(true)}>
                    {hasSavedMaintenanceDetails ? <Pencil size={13} /> : <Plus size={13} />}
                    {hasSavedMaintenanceDetails ? "Edit" : "Add details"}
                  </button>
                )}
              </div>
              {hasSavedMaintenanceDetails ? (
                <div className="maintenance-summary-grid">
                  <div>
                    <span>Technician</span>
                    <strong>{technicianName.trim() || value(nested(request, "assignedTo"), "name") || "Unassigned"}</strong>
                    {savedTechnicianPhone && <a href={`tel:${savedTechnicianPhone}`}>{savedTechnicianPhone}</a>}
                  </div>
                  <div>
                    <span>Visit date / window</span>
                    <strong>{visitWindow.trim() || "Not scheduled"}</strong>
                  </div>
                  <div>
                    <span>Share contact with tenant</span>
                    <strong>{shareContact ? "Yes" : "No"}</strong>
                  </div>
                  {value(request, "managerNote").trim() && (
                    <div className="maintenance-saved-note">
                      <span>Note to tenant</span>
                      <strong>{value(request, "managerNote")}</strong>
                    </div>
                  )}
                  {isResolvedDraft && (
                    <div>
                      <span>Final repair cost · {costPayerLabel(costPayer)}</span>
                      <strong className="tabular-nums">{formatRwf(finalCost)}</strong>
                    </div>
                  )}
                </div>
              ) : (
                <p className="maintenance-details-empty">No technician or visit details have been saved yet.</p>
              )}
            </section>
          ) : (
            <section className="maintenance-form-section">
              <div className="maintenance-technician-heading">
                <div>
                  <h3>Assign Technician</h3>
                  <p>Add the technician’s name and direct phone contact.</p>
                </div>
              </div>
              <div className="maintenance-technician-fields">
                <label className="maintenance-input-field">
                  <span>Technician name</span>
                  <input
                    list="maintenance-contractor-names"
                    value={technicianName}
                    onChange={(event) => setTechnicianName(event.currentTarget.value)}
                    placeholder="Technician name"
                  />
                  <datalist id="maintenance-contractor-names">
                    {contractorSuggestions.map((name) => <option key={name} value={name} />)}
                  </datalist>
                </label>
                <label className="maintenance-input-field">
                  <span>Technician phone number</span>
                  <span className="maintenance-phone-input">
                    <input type="tel" value={technicianPhone} onChange={(event) => setTechnicianPhone(event.currentTarget.value)} placeholder="+250 788 123 456" />
                    <a className="maintenance-call-button" href={technicianPhone.trim() ? `tel:${technicianPhone.trim()}` : undefined} aria-disabled={!technicianPhone.trim()} aria-label="Call technician"><Phone size={14} /></a>
                  </span>
                </label>
              </div>
              <div className="maintenance-visit-share-row">
                <label className="maintenance-input-field">
                  <span>Visit date / window <small>Optional</small></span>
                  <input value={visitWindow} onChange={(event) => setVisitWindow(event.currentTarget.value)} placeholder="e.g. Tomorrow, 09:00 – 11:00 AM" />
                </label>
                <label className="maintenance-share-card">
                  <input type="checkbox" checked={shareContact} onChange={(event) => setShareContact(event.currentTarget.checked)} />
                  <span><strong>Share contact with tenant</strong><small>Lets tenant coordinate access directly</small></span>
                </label>
              </div>
            </section>
          )}

          {isEditing && isResolvedDraft && (
            <section className="maintenance-cost-panel">
              <div className="maintenance-panel-title"><h3>Final repair cost</h3><span>Only saved with a resolved request</span></div>
              <label className="maintenance-input-field">
                <span>Final Repair Cost (RWF)</span>
                <input type="number" min="0" step="1" value={finalCost} onChange={(event) => setFinalCost(event.currentTarget.value)} />
              </label>
              <fieldset className="maintenance-cost-payer">
                <legend>Paid By</legend>
                {([
                  ["OWNER_EXPENSE", "Owner Expense"],
                  ["TENANT_CHARGEABLE", "Tenant Chargeable"],
                ] as const).map(([payer, label]) => (
                  <button type="button" key={payer} aria-pressed={costPayer === payer} className={costPayer === payer ? "is-selected" : ""} onClick={() => setCostPayer(payer)}>
                    {label}
                  </button>
                ))}
              </fieldset>
            </section>
          )}

          {isEditing && (
            <section className="maintenance-form-section">
              <div className="maintenance-note-heading">
                <h3>Note to Tenant <small>(Optional)</small></h3>
              </div>
              <textarea value={tenantNote} rows={3} maxLength={500} onChange={(event) => setTenantNote(event.currentTarget.value)} placeholder="Optional message for the tenant (leave blank to update status without a custom note)…" />
            </section>
          )}
          {error && <p className="maintenance-error" role="alert">{error}</p>}
        </div>

        <footer className="maintenance-drawer-footer">
          <button type="button" className="maintenance-cancel-button" onClick={onClose} disabled={saving}>{isEditing ? "Cancel" : "Close"}</button>
          {canEdit && isEditing && draftStatus !== "REJECTED" && (
            <button type="button" className="maintenance-forward-button" onClick={() => void save(draftStatus)} disabled={saving}>
              <Check size={15} />{saving ? "Saving…" : "Save Update"}
            </button>
          )}
        </footer>
      </aside>
      {photoPreview && (
        <div className="maintenance-photo-preview-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setPhotoPreview("");
        }}>
          <div className="maintenance-photo-preview" role="dialog" aria-modal="true" aria-label="Maintenance evidence preview">
            <button type="button" aria-label="Close photo preview" onClick={() => setPhotoPreview("")}><X size={18} /></button>
            <img src={photoPreview} alt="Maintenance evidence" />
          </div>
        </div>
      )}
    </>
  );
}

function mediaForRequest(request: Row): Row[] {
  return rowsFor(request, "media").filter((entry) => value(nested(entry, "file"), "mimeType").startsWith("image/"));
}

function LogMaintenanceDrawer({
  units,
  tenancies,
  contractorSuggestions,
  fixedUnitId,
  saving,
  error,
  onClose,
  onCreate,
}: {
  units: Row[];
  tenancies: Row[];
  contractorSuggestions: string[];
  fixedUnitId?: string;
  saving: boolean;
  error: string;
  onClose: () => void;
  onCreate: (input: CreateMaintenanceInput) => Promise<boolean>;
}) {
  const availableUnits = units.filter((unit) => unit.status !== "ARCHIVED");
  const [unitId, setUnitId] = useState(fixedUnitId ?? "");
  const [tenantId, setTenantId] = useState("");
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("Plumbing");
  const [priority, setPriority] = useState<CreateMaintenanceInput["priority"]>("NORMAL");
  const [technicianName, setTechnicianName] = useState("");
  const [technicianPhone, setTechnicianPhone] = useState("");
  const [description, setDescription] = useState("");
  const [shareContact, setShareContact] = useState(true);
  const activeTenancy = activeTenancyForUnit(tenancies, unitId);
  const fixedUnit = availableUnits.find((unit) => value(unit, "id") === fixedUnitId);

  useEffect(() => {
    setTenantId(value(nested(activeTenancy, "tenant"), "id"));
  }, [activeTenancy]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!unitId || !title.trim() || !description.trim()) return;
    const saved = await onCreate({
      unitId,
      ...(tenantId ? { tenantId } : {}),
      category,
      description: `${title.trim()}\n\n${description.trim()}`,
      priority,
      ...(technicianName.trim() ? { assignedPersonName: technicianName.trim() } : {}),
      ...(technicianPhone.trim() ? { assignedPersonPhone: technicianPhone.trim() } : {}),
      shareTechnicianWithTenant: shareContact,
    });
    if (saved) onClose();
  }

  return (
    <>
      <div className="maintenance-drawer-backdrop" onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }} />
      <aside className="maintenance-drawer maintenance-log-drawer" role="dialog" aria-modal="true" aria-labelledby="maintenance-log-title">
        <header className="maintenance-drawer-header">
          <div><div className="maintenance-drawer-eyebrow"><Wrench size={15} /> New request</div><h2 id="maintenance-log-title">Log Maintenance Request</h2></div>
          <button type="button" className="maintenance-close-button" aria-label="Close request form" onClick={onClose}><X size={18} /></button>
        </header>
        <form className="maintenance-drawer-content maintenance-log-form" onSubmit={(event) => void submit(event)}>
          <label className="maintenance-input-field">
            <span>Unit / Tenant</span>
            {fixedUnitId ? (
              <div className="maintenance-log-unit-summary">
                Unit {value(fixedUnit, "unitNumber", "—")} · {value(nested(activeTenancy, "tenant"), "legalName", "Vacant")}
              </div>
            ) : (
              <select required value={unitId} onChange={(event) => setUnitId(event.currentTarget.value)}>
                <option value="">Select a unit</option>
                {availableUnits.map((unit) => {
                  const id = value(unit, "id");
                  const tenancy = activeTenancyForUnit(tenancies, id);
                  return <option key={id} value={id}>Unit {value(unit, "unitNumber", "—")} · {value(nested(tenancy, "tenant"), "legalName", "Vacant")}</option>;
                })}
              </select>
            )}
            <small>{activeTenancy ? `Tenant: ${value(nested(activeTenancy, "tenant"), "legalName")}` : "No active tenant linked to this unit."}</small>
          </label>
          {activeTenancy && <input type="hidden" value={tenantId} readOnly />}
          <div className="maintenance-log-fields">
            <label className="maintenance-input-field">
              <span>Issue Title</span>
              <input required maxLength={160} value={title} onChange={(event) => setTitle(event.currentTarget.value)} placeholder="e.g. Kitchen sink leak" />
            </label>
            <label className="maintenance-input-field">
              <span>Category</span>
              <select value={category} onChange={(event) => setCategory(event.currentTarget.value)}>
                {["Plumbing", "Electrical", "Appliance", "Structure", "Pest control", "General maintenance", "Other"].map((option) => <option key={option}>{option}</option>)}
              </select>
            </label>
          </div>
          <label className="maintenance-input-field">
            <span>Priority</span>
            <select value={priority} onChange={(event) => setPriority(event.currentTarget.value as CreateMaintenanceInput["priority"])}>
              <option value="URGENT">Urgent</option>
              <option value="NORMAL">Medium</option>
              <option value="LOW">Low</option>
            </select>
          </label>
          <label className="maintenance-input-field">
            <span>Technician / Contractor Name <small>Optional</small></span>
            <input list="maintenance-contractor-names" value={technicianName} onChange={(event) => setTechnicianName(event.currentTarget.value)} placeholder="Local contractor name" />
            <datalist id="maintenance-contractor-names">
              {contractorSuggestions.map((name) => <option key={name} value={name} />)}
            </datalist>
          </label>
          <label className="maintenance-input-field">
            <span>Technician Phone Number <small>Optional</small></span>
            <input type="tel" value={technicianPhone} onChange={(event) => setTechnicianPhone(event.currentTarget.value)} placeholder="+250 7XX XXX XXX" />
          </label>
          {(technicianName || technicianPhone) && (
            <label className="maintenance-checkbox">
              <input type="checkbox" checked={shareContact} onChange={(event) => setShareContact(event.currentTarget.checked)} />
              <span>Share contact with tenant</span>
            </label>
          )}
          <label className="maintenance-input-field">
            <span>Description</span>
            <textarea required minLength={5} rows={5} value={description} onChange={(event) => setDescription(event.currentTarget.value)} placeholder="Describe the issue and any access details." />
          </label>
          {error && <p className="maintenance-error" role="alert">{error}</p>}
          <footer className="maintenance-drawer-footer">
            <button type="button" className="maintenance-cancel-button" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="submit" className="maintenance-forward-button" disabled={saving || !unitId || !title.trim() || description.trim().length < 5}>
              <Plus size={15} />{saving ? "Logging…" : "Log request"}
            </button>
          </footer>
        </form>
      </aside>
    </>
  );
}
