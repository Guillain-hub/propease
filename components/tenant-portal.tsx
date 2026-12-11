"use client";

import Image from "next/image";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  Bell,
  Building2,
  Camera,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  CreditCard,
  CircleHelp,
  Download,
  FileText,
  Info,
  LoaderCircle,
  LogOut,
  MessageCircle,
  Paperclip,
  Pencil,
  Phone,
  Trash2,
  Plus,
  Printer,
  Send,
  Settings,
  Smartphone,
  Landmark,
  LockKeyhole,
  UserRound,
  Wrench,
  X,
} from "lucide-react";
import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { leaseActivationDay, nextMonthlyPaymentDate } from "@/utils/rent-payment-date";

const apiBaseUrl = (process.env.NEXT_PUBLIC_API_URL ?? "/api/v1").replace(/\/+$/, "");

type PortalData = {
  tenant: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    profilePhotoFileId: string | null;
  };
  tenancies: Tenancy[];
  requests: PortalRequest[];
  inspections: PortalInspection[];
  notifications: PortalNotification[];
};

type PortalNotification = {
  id: string;
  channel: string;
  template: string;
  payload: unknown;
  status: string;
  createdAt: string;
};

type PortalInspection = {
  id: string;
  createdAt: string;
  type: string;
  status: string;
  inspectorName: string | null;
  inspector: { name: string | null } | null;
  reviewedBy?: { name: string | null } | null;
  reviewedAt?: string | null;
  scheduledAt: string | null;
  inspectedAt: string | null;
  tenantNote: string | null;
  reportNotes: string | null;
  reviewNotes: string | null;
  tenantAcknowledgedAt: string | null;
  unit: { unitNumber: string; property: { name: string; address: string } };
  tenancy: { id: string; tenant: { id: string; legalName: string } };
  lease: { id: string; startDate: string; endDate: string; status: string } | null;
  items: {
    id: string;
    area: string;
    condition: string;
    notes: string | null;
    maintenanceRequest: { id: string; status: string } | null;
  }[];
  media: {
    id: string;
    fileId: string;
    caption: string | null;
    uploadedByTenantId: string | null;
    file: { id: string; fileName: string; mimeType: string };
  }[];
  tenantComments: {
    id: string;
    comment: string;
    isDispute: boolean;
    createdAt: string;
    resolvedAt: string | null;
    resolutionNote: string | null;
    inspectionItem: { id: string; area: string } | null;
    media: { id: string; fileId: string; file: { fileName: string } }[];
  }[];
};

type Tenancy = {
  id: string;
  status: string;
  moveInDate: string;
  moveOutDate: string | null;
  rentalSpaceLabel: string | null;
  property: {
    name: string;
    address: string;
    owner: { name: string; email: string; phone: string | null } | null;
    propertyOwner: { name: string; email: string; phone: string | null } | null;
    organisation: { id: string; name: string; currency: string };
  };
  unit: {
    id: string;
    unitNumber: string;
    bedrooms: number | null;
    bathrooms: number | null;
    rentAmount: string;
    depositAmount: string;
  } | null;
  leases: Lease[];
  rentCharges: RentCharge[];
  payments: Payment[];
  paymentReports: PaymentReport[];
  deposit: {
    requiredAmount: string;
    receivedAmount: string;
    heldBalance: string;
    status: string;
    transactions: { id: string; amount: string; occurredAt: string; type: string }[];
  } | null;
  maintenanceAccess: { id: string; expiresAt: string; revokedAt: string | null } | null;
};

type Lease = {
  id: string;
  startDate: string;
  endDate: string;
  rentAmount: string;
  dueDay: number;
  paymentFrequency: string;
  status: string;
  terms: unknown;
  documents: {
    id: string;
    version: number;
    file: { id: string; fileName: string; mimeType: string };
  }[];
};

type RentCharge = {
  id: string;
  period: string;
  dueDate: string;
  amount: string;
  balance: string;
  status: string;
};

type Payment = {
  id: string;
  amount: string;
  note: string | null;
  receivedAt: string;
  method: string;
  reference: string | null;
  reversedAt: string | null;
  proofFile: { id: string; fileName: string; mimeType: string } | null;
  allocations: { allocatedAmount: string; rentCharge: { period: string } }[];
};

type PaymentReport = {
  id: string;
  amount: string;
  receivedAt: string;
  rentPeriod: string;
  method: string;
  reference: string | null;
  status: string;
  managerNote: string | null;
  createdAt: string;
  proofFile: { id: string; fileName: string; mimeType: string } | null;
};

type PortalRequest = {
  id: string;
  category: string;
  description: string;
  priority: string;
  status: string;
  actualCost: string | null;
  actualCostPayer: "OWNER_EXPENSE" | "TENANT_CHARGEABLE" | null;
  createdAt: string;
  unit: { id: string; unitNumber: string; property: { name: string } };
  assignedTo: { name: string | null; phone: string | null } | null;
  assignedPersonName?: string | null;
  assignedPersonPhone?: string | null;
  managerNote?: string | null;
  media: { id: string; fileId: string; stage: string; file: { fileName: string } }[];
  activities: {
    id: string;
    action: string;
    details: string | null;
    actorLabel: string;
    createdAt: string;
  }[];
};

type Drawer = "payments" | "receipt" | "request" | "request-detail" | "inspection-detail" | "contact" | null;
type TenantWorkspaceTab = "home" | "rent" | "inspections" | "maintenance";
type ReceiptPreview = {
  receiptId: string;
  organisation: string;
  period: string;
  periodNote: string;
  reference: string;
  receivedDate: string;
  receivedAt: string;
  method: string;
  amount: string;
  allocations: { period: string; amount: string }[];
  unappliedCredit: string;
  status: string;
};

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const send = () =>
    fetch(`${apiBaseUrl}${path}`, {
      ...init,
      credentials: "include",
      headers: {
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...init?.headers,
      },
    });
  let response = await send();
  if (response.status === 401 && path !== "/auth/refresh") {
    const refreshed = await fetch(`${apiBaseUrl}/auth/refresh`, {
      method: "POST",
      credentials: "include",
    });
    if (refreshed.ok) response = await send();
    else if (typeof window !== "undefined") window.location.assign("/login?flow=tenant&sessionExpired=1");
  }
  if (!response.ok) {
    const body = await response.json().catch(() => undefined) as
      | { message?: string | string[] }
      | undefined;
    const message = Array.isArray(body?.message) ? body.message.join(". ") : body?.message;
    throw new Error(message || `Request failed (${response.status})`);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

function amount(value: string | number | null | undefined, currency: string) {
  const number = Number(value ?? 0);
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
    maximumFractionDigits: currency === "RWF" ? 0 : 2,
  }).format(Number.isFinite(number) ? number : 0);
}

function receiptAmount(value: string | number | null | undefined, currency: string) {
  const number = Number(value ?? 0);
  const formatted = new Intl.NumberFormat(undefined, {
    maximumFractionDigits: 2,
  }).format(Number.isFinite(number) ? number : 0);
  return `${formatted} ${currency}`;
}

function dateLabel(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

function dateTimeLabel(value: string | null | undefined) {
  if (!value) return "Not scheduled";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Not scheduled"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function methodLabel(value: string) {
  return value.replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function statusLabel(value: string) {
  return value.replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function requestTitle(item: PortalRequest) {
  return item.description.split("\n")[0] || item.category;
}

function maintenancePriorityLabel(priority: string) {
  if (priority === "URGENT" || priority === "HIGH") return "Urgent";
  if (priority === "MEDIUM" || priority === "NORMAL") return "Medium";
  if (priority === "LOW") return "Low";
  return statusLabel(priority);
}

function maintenanceStatusLabel(status: string) {
  if (status === "OPEN" || status === "SUBMITTED") return "Open";
  if (status === "ASSIGNED" || status === "IN_PROGRESS") return "In Progress";
  if (status === "RESOLVED" || status === "COMPLETED") return "Resolved";
  return statusLabel(status);
}

function maintenanceTicketCode(item: PortalRequest) {
  const digits = item.id.replace(/\D/g, "");
  if (digits.length >= 3) return `MNT-${digits.slice(-3)}`;
  let hash = 0;
  for (const character of item.id) hash = ((hash * 31) + character.charCodeAt(0)) >>> 0;
  return `MNT-${String((hash % 900) + 100)}`;
}

function inspectionTypeLabel(type: string) {
  if (type === "MOVE_IN") return "Move-In Inspection";
  if (type === "MOVE_OUT") return "Move-Out Inspection";
  if (type === "ROUTINE") return "Routine Inspection";
  return statusLabel(type);
}

function inspectionNeedsSignOff(inspection: PortalInspection) {
  return !inspection.tenantAcknowledgedAt &&
    inspection.status !== "DISPUTED" &&
    ["AWAITING_TENANT_REVIEW", "REPORT_SUBMITTED", "COMPLETED"].includes(inspection.status);
}

function inspectionCanRespond(inspection: PortalInspection) {
  return !inspection.tenantAcknowledgedAt &&
    !inspectionHasOpenDisputes(inspection) &&
    ["AWAITING_TENANT_REVIEW", "DISPUTED", "COMPLETED", "REPORT_SUBMITTED"].includes(inspection.status);
}

function inspectionHasOpenDisputes(inspection: PortalInspection) {
  return inspection.tenantComments.some((comment) => comment.isDispute && !comment.resolvedAt);
}

function inspectionStatus(inspection: PortalInspection) {
  if (inspection.tenantAcknowledgedAt) return { label: "Approved & Locked", tone: "completed" };
  if (inspection.status === "DISPUTED") return { label: "Flagged for Review", tone: "disputed" };
  if (inspectionNeedsSignOff(inspection)) return { label: "Pending Tenant Approval", tone: "awaiting" };
  if (inspection.status === "SCHEDULED") return { label: "Scheduled", tone: "scheduled" };
  if (inspection.status === "IN_PROGRESS" || inspection.status === "PENDING") {
    return { label: "In Progress", tone: "in-progress" };
  }
  return { label: statusLabel(inspection.status), tone: "default" };
}

function rentPeriodLabel(period: string) {
  const [year, month] = period.split("-").map(Number);
  if (!year || !month) return period;
  return new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(Date.UTC(year, month - 1, 1)));
}

async function uploadFile(file: File, tenancyId?: string) {
  const upload = await apiRequest<{ fileId: string; uploadUrl: string }>("/tenant-portal/uploads/upload-url", {
    method: "POST",
    body: JSON.stringify({
      fileName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      ...(tenancyId ? { tenancyId } : {}),
    }),
  });
  const response = await fetch(upload.uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": file.type },
    body: file,
  });
  if (!response.ok) throw new Error(`Could not upload ${file.name}`);
  await apiRequest(`/tenant-portal/uploads/${upload.fileId}/complete`, { method: "POST" });
  return upload.fileId;
}

export function TenantPortal() {
  const router = useRouter();
  const [data, setData] = useState<PortalData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [drawer, setDrawer] = useState<Drawer>(null);
  const [workspaceTab, setWorkspaceTab] = useState<TenantWorkspaceTab>("home");
  const [leaseOpen, setLeaseOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"profile" | "security">("profile");
  const [settingsError, setSettingsError] = useState("");
  const [settingsSuccess, setSettingsSuccess] = useState("");
  const [profileForm, setProfileForm] = useState({ name: "", email: "", phone: "" });
  const [profilePhotoFile, setProfilePhotoFile] = useState<File | null>(null);
  const [profilePhotoPreview, setProfilePhotoPreview] = useState("");
  const [profilePhotoUrl, setProfilePhotoUrl] = useState("");
  const [photoPreview, setPhotoPreview] = useState<{ url: string; fileName: string } | null>(null);
  const [passwordForm, setPasswordForm] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [activeRequestId, setActiveRequestId] = useState("");
  const [editingRequestId, setEditingRequestId] = useState("");
  const [activeInspectionId, setActiveInspectionId] = useState("");
  const [paymentReportPeriod, setPaymentReportPeriod] = useState(() => new Date().toISOString().slice(0, 7));
  const [paymentReportAmount, setPaymentReportAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("BANK_TRANSFER");
  const [busy, setBusy] = useState(false);
  const [requestFiles, setRequestFiles] = useState<File[]>([]);
  const [inspectionFiles, setInspectionFiles] = useState<File[]>([]);
  const [inspectionRemarks, setInspectionRemarks] = useState("");
  const [inspectionItemComments, setInspectionItemComments] = useState<Record<string, string>>({});
  const [inspectionItemStatuses, setInspectionItemStatuses] = useState<Record<string, "CONFIRMED" | "FLAGGED">>({});
  const [inspectionItemFiles, setInspectionItemFiles] = useState<Record<string, File[]>>({});
  const [paymentFile, setPaymentFile] = useState<File | null>(null);
  const [receiptPreviewId, setReceiptPreviewId] = useState("");
  const [receiptPreview, setReceiptPreview] = useState<ReceiptPreview | null>(null);
  const [message, setMessage] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await apiRequest<PortalData>("/tenant-portal"));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Tenant portal could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!photoPreview) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPhotoPreview(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [photoPreview]);

  useEffect(() => {
    const fileId = data?.tenant.profilePhotoFileId;
    let cancelled = false;
    if (!fileId) {
      setProfilePhotoUrl("");
      return;
    }
    void apiRequest<{ downloadUrl: string }>(`/tenant-portal/files/${fileId}/download-url`)
      .then(({ downloadUrl }) => {
        if (!cancelled) setProfilePhotoUrl(downloadUrl);
      })
      .catch((requestError: unknown) => {
        if (!cancelled) setError(requestError instanceof Error ? requestError.message : "The profile photo could not be loaded.");
      });
    return () => { cancelled = true; };
  }, [data?.tenant.profilePhotoFileId]);

  useEffect(() => {
    return () => {
      if (profilePhotoPreview.startsWith("blob:")) URL.revokeObjectURL(profilePhotoPreview);
    };
  }, [profilePhotoPreview]);

  useEffect(() => {
    const inspectionId = new URLSearchParams(window.location.search).get("inspection");
    if (inspectionId && data?.inspections.some((item) => item.id === inspectionId)) {
      setActiveInspectionId(inspectionId);
      setWorkspaceTab("inspections");
      setDrawer("inspection-detail");
    }
  }, [data]);


  const tenancy = useMemo(() => {
    const list = data?.tenancies ?? [];
    return list.find((item) => item.status === "ACTIVE")
      ?? list.find((item) => item.status === "UPCOMING")
      ?? list[0]
      ?? null;
  }, [data]);
  const currency = tenancy?.property.organisation.currency ?? "RWF";
  const lease = useMemo(() => {
    const list = tenancy?.leases ?? [];
    return list.find((item) => item.status === "ACTIVE") ?? list[0] ?? null;
  }, [tenancy]);
  const tenancyInspections = useMemo(
    () => (data?.inspections ?? []).filter((item) => item.tenancy.id === tenancy?.id),
    [data, tenancy?.id],
  );
  const awaitingSignOff = tenancyInspections.filter(inspectionNeedsSignOff);
  const signedInspections = tenancyInspections.filter((item) => Boolean(item.tenantAcknowledgedAt));
  const upcomingInspections = tenancyInspections.filter(
    (item) =>
      item.status === "SCHEDULED" &&
      item.scheduledAt !== null &&
      new Date(item.scheduledAt).getTime() >= Date.now(),
  );
  const inspectionCodes = useMemo(
    () => new Map(
      [...tenancyInspections]
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
        .map((item, index) => [item.id, `INS-${String(index + 1).padStart(3, "0")}`]),
    ),
    [tenancyInspections],
  );
  const activeRequest = data?.requests.find((item) => item.id === activeRequestId) ?? null;
  const editingRequest = editingRequestId
    ? data?.requests.find((item) => item.id === editingRequestId) ?? null
    : null;
  const editingRequestDescription = editingRequest
    ? editingRequest.description.replace(/^.*\n\n/, "").replace(/\n\nPreferred date:.*$/, "")
    : "";
  const editingRequestPreferredDate = editingRequest?.description.match(/Preferred date:\s*(.+)$/)?.[1] ?? "";
  const activeInspection = data?.inspections.find((item) => item.id === activeInspectionId) ?? null;
  const manager = tenancy?.property.owner ?? tenancy?.property.propertyOwner ?? null;
  const currentPeriod = new Date().toISOString().slice(0, 7);
  const payments = tenancy?.payments ?? [];
  const paymentReports = tenancy?.paymentReports ?? [];
  const recordedPaymentIds = new Set(payments.map((payment) => payment.id));
  const paymentReportsForDisplay = paymentReports.filter((report) => {
    const recordedPaymentPrefix = "Recorded as payment ";
    if (
      report.status !== "CONFIRMED" ||
      !report.managerNote?.startsWith(recordedPaymentPrefix)
    ) {
      return true;
    }
    return !recordedPaymentIds.has(
      report.managerNote.slice(recordedPaymentPrefix.length),
    );
  });
  const openCharges = (tenancy?.rentCharges ?? []).filter(
    (item) => item.status !== "VOID" && Number(item.balance) > 0,
  );
  const outstandingBalance = openCharges.reduce((total, item) => total + Number(item.balance), 0);
  const currentCharge = (tenancy?.rentCharges ?? []).find((item) => item.period === currentPeriod);
  const today = new Date().toISOString().slice(0, 10);
  const nextCharge = openCharges
    .filter((charge) => charge.dueDate >= today)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
  const overdueCharges = openCharges.filter((charge) => charge.dueDate < today);
  const openPeriods = [...new Set(openCharges.map((charge) => charge.period))].sort();
  const outstandingSummary =
    openPeriods.length > 1
      ? `${amount(outstandingBalance, currency)} is outstanding across ${openPeriods.length} months, starting ${rentPeriodLabel(openPeriods[0])}.`
      : `${amount(outstandingBalance, currency)} is ${overdueCharges.length > 0 ? "overdue" : "outstanding"} for ${rentPeriodLabel(openPeriods[0] ?? currentPeriod)}.`;
  const nextDueDate = lease
    ? nextMonthlyPaymentDate(lease.startDate, new Date(), lease.dueDay)
    : nextCharge?.dueDate ?? null;
  const requestList = (data?.requests ?? []).filter((item) => item.unit.id === tenancy?.unit?.id);
  const activeRequests = requestList.filter((item) => !["COMPLETED", "CLOSED", "REJECTED"].includes(item.status));
  const recentUnitActivity = [
    ...tenancyInspections.map((item) => ({
      id: item.id,
      date: item.inspectedAt ?? item.scheduledAt ?? item.createdAt,
      label: `Inspection ${inspectionCodes.get(item.id) ?? ""} (${inspectionStatus(item).label})`,
      icon: ClipboardCheck,
    })),
    ...requestList.map((item) => ({
      id: item.id,
      date: item.createdAt,
      label: `${requestTitle(item)} · ${statusLabel(item.status)}`,
      icon: Wrench,
    })),
    ...payments.map((item) => ({
      id: item.id,
      date: item.receivedAt,
      label: `${item.reversedAt ? "Payment reversed" : "Rent payment recorded"} (${amount(item.amount, currency)})`,
      icon: Banknote,
    })),
    ...paymentReportsForDisplay.map((item) => ({
      id: item.id,
      date: item.createdAt,
      label: `Payment report ${statusLabel(item.status).toLowerCase()} (${amount(item.amount, currency)})`,
      icon: Banknote,
    })),
  ].sort((left, right) => right.date.localeCompare(left.date)).slice(0, 5);
  const latestInspection = [...tenancyInspections].sort(
    (left, right) => (right.inspectedAt ?? right.scheduledAt ?? right.createdAt)
      .localeCompare(left.inspectedAt ?? left.scheduledAt ?? left.createdAt),
  )[0];
  const assignedRequest = activeRequests.find(
    (item) => item.assignedPersonName || item.assignedTo?.name,
  );
  const hasPendingPaymentReview = (tenancy?.paymentReports ?? []).some((item) => item.status === "PENDING");
  const hasNextStep = awaitingSignOff.length > 0 || (outstandingBalance > 0 && !hasPendingPaymentReview);
  const paymentHistoryRows = [
    ...payments.map((payment) => ({
      id: `payment-${payment.id}`,
      period: payment.allocations.map((item) => rentPeriodLabel(item.rentCharge.period)).join(", ") || "Rent payment",
      reference: payment.reference ? `Ref: ${payment.reference}` : "Manager-recorded payment",
      date: payment.receivedAt,
      method: methodLabel(payment.method),
      amount: payment.amount,
      status: payment.reversedAt ? "REVERSED" : "RECORDED",
      fileId: payment.proofFile?.id ?? null,
      fileName: payment.proofFile?.fileName ?? null,
      receiptPaymentId: payment.reversedAt ? null : payment.id,
    })),
    ...paymentReportsForDisplay.map((report) => ({
      id: `report-${report.id}`,
      period: rentPeriodLabel(report.rentPeriod),
      reference: report.reference ? `Ref: ${report.reference}` : "Tenant payment report",
      date: report.receivedAt,
      method: methodLabel(report.method),
      amount: report.amount,
      status: report.status,
      fileId: report.proofFile?.id ?? null,
      fileName: report.proofFile?.fileName ?? null,
      receiptPaymentId: null,
    })),
  ].sort((left, right) => right.date.localeCompare(left.date));
  const latestDepositTransaction = [...(tenancy?.deposit?.transactions ?? [])]
    .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt))[0];
  const dueDateValue = nextDueDate ? new Date(nextDueDate).getTime() : Number.NaN;
  const daysUntilDue = Number.isFinite(dueDateValue)
    ? Math.ceil((dueDateValue - Date.now()) / (24 * 60 * 60 * 1000))
    : null;
  const existingPaymentReportForPeriod = paymentReports.find(
    (report) =>
      report.rentPeriod === paymentReportPeriod &&
      report.status !== "REJECTED",
  );

  function paymentAmountForPeriod(period: string) {
    const charge = tenancy?.rentCharges.find(
      (item) => item.period === period && item.status !== "VOID",
    );
    if (charge && Number(charge.balance) > 0) return charge.balance;
    return lease?.rentAmount ?? tenancy?.unit?.rentAmount ?? "";
  }

  function openInspection(inspection: PortalInspection) {
    setActiveInspectionId(inspection.id);
    setInspectionRemarks("");
    setInspectionItemComments({});
    setInspectionItemStatuses({});
    setInspectionItemFiles({});
    setInspectionFiles([]);
    setError("");
    setSuccess("");
    setWorkspaceTab("inspections");
    setDrawer("inspection-detail");
  }

  async function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!tenancy || busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const photoFileIds = await Promise.all(requestFiles.slice(0, 6).map((file) => uploadFile(file, tenancy.id)));
      await apiRequest("/tenant-portal/requests", {
        method: "POST",
        body: JSON.stringify({
          tenancyId: tenancy.id,
          type: "MAINTENANCE",
          category: String(form.get("category") ?? ""),
          title: String(form.get("title") ?? ""),
          description: String(form.get("description") ?? ""),
          priority: String(form.get("priority") ?? "NORMAL"),
          preferredDate: form.get("preferredDate") || undefined,
          photoFileIds,
        }),
      });
      setDrawer(null);
      setRequestFiles([]);
      setSuccess("Maintenance request submitted.");
      await refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The request could not be submitted.");
    } finally {
      setBusy(false);
    }
  }

  async function submitRequestEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingRequestId || busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      await apiRequest(`/tenant-portal/requests/${editingRequestId}`, {
        method: "PATCH",
        body: JSON.stringify({
          category: String(form.get("category") ?? ""),
          title: String(form.get("title") ?? ""),
          description: String(form.get("description") ?? ""),
          priority: String(form.get("priority") ?? "NORMAL"),
          preferredDate: form.get("preferredDate") || undefined,
        }),
      });
      setEditingRequestId("");
      setDrawer(null);
      setSuccess("Maintenance request updated.");
      await refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The maintenance request could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteRequest(requestId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      await apiRequest(`/tenant-portal/requests/${requestId}`, { method: "DELETE" });
      setDrawer(null);
      setSuccess("Maintenance request deleted.");
      await refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The maintenance request could not be deleted.");
    } finally {
      setBusy(false);
    }
  }

  async function submitInspectionResponse(action: "FLAG_DISCREPANCY" | "APPROVE") {
    if (!activeInspection || busy || activeInspection.tenantAcknowledgedAt) return;
    const itemResponses = activeInspection.items
      .filter((item) => action === "APPROVE" || inspectionItemStatuses[item.id])
      .map((item) => ({
        inspectionItemId: item.id,
        status: action === "APPROVE" ? "CONFIRMED" as const : inspectionItemStatuses[item.id] ?? "CONFIRMED",
        comment: inspectionItemComments[item.id]?.trim() ?? "",
      }));
    const flaggedItems = itemResponses.filter((item) => item.status === "FLAGGED");
    const overallComment = inspectionRemarks.trim();
    if (action === "FLAG_DISCREPANCY" && !flaggedItems.length) {
      setError("Flag at least one area before submitting a discrepancy.");
      return;
    }
    if (flaggedItems.some((item) => !item.comment)) {
      setError("Add a reason for every flagged area before submitting.");
      return;
    }
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const photoFileIds = await Promise.all(
        inspectionFiles.slice(0, 6).map((file) => uploadFile(file, activeInspection.tenancy.id)),
      );
      const responsesWithPhotos = await Promise.all(itemResponses.map(async (item) => ({
        ...item,
        photoFileIds: await Promise.all(
          (inspectionItemFiles[item.inspectionItemId] ?? []).slice(0, 6).map(
            (file) => uploadFile(file, activeInspection.tenancy.id),
          ),
        ),
      })));
      await apiRequest(`/tenant-portal/inspections/${activeInspection.id}/response`, {
        method: "PATCH",
        body: JSON.stringify({
          action,
          confirmation: action === "APPROVE",
          overallComment,
          itemResponses: responsesWithPhotos,
          photoFileIds,
        }),
      });
      setDrawer(null);
      setInspectionFiles([]);
      setInspectionRemarks("");
      setInspectionItemComments({});
      setInspectionItemStatuses({});
      setInspectionItemFiles({});
      setSuccess(
        action === "FLAG_DISCREPANCY"
          ? "Your discrepancy was sent to the property manager."
          : "Inspection report signed and confirmed.",
      );
      await refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Your inspection response could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function submitPaymentReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!tenancy || busy) return;
    const form = new FormData(event.currentTarget);
    const rentPeriod = String(form.get("rentPeriod") ?? "");
    if (paymentReports.some(
      (report) =>
        report.rentPeriod === rentPeriod &&
        report.status !== "REJECTED",
    )) {
      setError("A payment report already exists for this rent month. Check Payment History for its status.");
      return;
    }
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const proofFileId = paymentFile ? await uploadFile(paymentFile) : undefined;
      const receivedAt = new Date(`${String(form.get("receivedAt"))}T12:00:00`).toISOString();
      const result = await apiRequest<{ managerNotified: boolean }>("/tenant-portal/payment-reports", {
        method: "POST",
        body: JSON.stringify({
          tenancyId: tenancy.id,
          amount: String(form.get("amount")),
          receivedAt,
          rentPeriod,
          method: String(form.get("method")),
          reference: String(form.get("reference") ?? ""),
          proofFileId,
        }),
      });
      setPaymentFile(null);
      setDrawer(null);
      setSuccess(
        result.managerNotified
          ? "Payment report submitted for manager review. It is not yet a recorded rent payment."
          : "Payment report saved. Manager contact details are unavailable, so please contact them directly.",
      );
      await refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The payment report could not be submitted.");
    } finally {
      setBusy(false);
    }
  }

  async function sendRequestMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeRequest || busy || !message.trim()) return;
    setBusy(true);
    setError("");
    try {
      await apiRequest(`/tenant-portal/requests/${activeRequest.id}/messages`, {
        method: "POST",
        body: JSON.stringify({ message: message.trim() }),
      });
      setMessage("");
      await refresh();
      setSuccess("Your message was added to the request.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Your message could not be sent.");
    } finally {
      setBusy(false);
    }
  }

  async function sendManagerMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!tenancy || busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      await apiRequest("/tenant-portal/contact-manager", {
        method: "POST",
        body: JSON.stringify({
          tenancyId: tenancy.id,
          subject: String(form.get("subject") ?? ""),
          message: String(form.get("message") ?? ""),
        }),
      });
      setDrawer(null);
      setSuccess("Your message was sent to the property manager.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Your message could not be sent.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    try {
      await apiRequest("/auth/logout", { method: "POST" });
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not sign out.");
    } finally {
      setBusy(false);
      router.replace("/login?flow=tenant");
    }
  }

  function openSettings() {
    if (!data) return;
    setProfileForm({
      name: data.tenant.name,
      email: data.tenant.email ?? "",
      phone: data.tenant.phone ?? "",
    });
    setProfilePhotoFile(null);
    setProfilePhotoPreview("");
    setPasswordForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
    setSettingsError("");
    setSettingsSuccess("");
    setSettingsTab("profile");
    setSettingsOpen(true);
  }

  async function uploadProfilePhoto(file: File) {
    const upload = await apiRequest<{ fileId: string; uploadUrl: string }>(
      "/tenant-portal/profile/photo/upload-url",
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
    if (!response.ok) throw new Error("The profile photo could not be uploaded.");
    const result = await apiRequest<{ profilePhotoFileId: string }>(
      "/tenant-portal/profile/photo/complete",
      { method: "POST", body: JSON.stringify({ fileId: upload.fileId }) },
    );
    return result.profilePhotoFileId;
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || busy) return;
    setBusy(true);
    setSettingsError("");
    setSettingsSuccess("");
    let profileSaved = false;
    try {
      const profile = await apiRequest<PortalData["tenant"]>("/tenant-portal/profile", {
        method: "PATCH",
        body: JSON.stringify({
          name: profileForm.name.trim(),
          email: profileForm.email.trim(),
          phone: profileForm.phone.trim() || null,
        }),
      });
      profileSaved = true;
      setData((current) => current ? { ...current, tenant: profile } : current);
      if (profilePhotoFile) {
        const profilePhotoFileId = await uploadProfilePhoto(profilePhotoFile);
        setData((current) => current
          ? { ...current, tenant: { ...current.tenant, profilePhotoFileId } }
          : current);
      }
      setProfilePhotoFile(null);
      setProfilePhotoPreview("");
      setSettingsSuccess("Your profile has been updated.");
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : "Your profile could not be updated.";
      setSettingsError(profileSaved
        ? `Your profile details were saved, but the photo could not be updated: ${message}`
        : message);
    } finally {
      setBusy(false);
    }
  }

  async function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setSettingsError("");
    setSettingsSuccess("");
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      setSettingsError("The new passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      await apiRequest("/auth/password", {
        method: "PATCH",
        body: JSON.stringify({
          currentPassword: passwordForm.currentPassword,
          newPassword: passwordForm.newPassword,
        }),
      });
      setPasswordForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
      setSettingsSuccess("Your password has been updated.");
    } catch (requestError) {
      setSettingsError(requestError instanceof Error ? requestError.message : "Your password could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  function selectProfilePhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0] ?? null;
    setSettingsError("");
    if (file && file.size > 5 * 1024 * 1024) {
      setProfilePhotoFile(null);
      setProfilePhotoPreview("");
      setSettingsError("Choose a profile photo smaller than 5 MB.");
      event.currentTarget.value = "";
      return;
    }
    setProfilePhotoFile(file);
    setProfilePhotoPreview(file ? URL.createObjectURL(file) : "");
  }

  async function downloadFile(fileId: string) {
    try {
      const result = await apiRequest<{ downloadUrl: string }>(
        `/tenant-portal/files/${fileId}/download-url`,
      );
      window.open(result.downloadUrl, "_blank", "noopener,noreferrer");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The file could not be opened.");
    }
  }

  async function previewInspectionPhoto(fileId: string, fileName: string) {
    try {
      const result = await apiRequest<{ downloadUrl: string }>(
        `/tenant-portal/files/${fileId}/download-url`,
      );
      setPhotoPreview({ url: result.downloadUrl, fileName });
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The inspection photo could not be opened.");
    }
  }

  async function downloadReceipt(paymentId: string) {
    const send = () =>
      fetch(`${apiBaseUrl}/tenant-portal/payments/${paymentId}/receipt`, {
        credentials: "include",
      });
    try {
      let response = await send();
      if (response.status === 401) {
        const refreshed = await fetch(`${apiBaseUrl}/auth/refresh`, {
          method: "POST",
          credentials: "include",
        });
        if (refreshed.ok) response = await send();
        else {
          window.location.assign("/login?flow=tenant&sessionExpired=1");
          return;
        }
      }
      if (!response.ok) {
        const body = await response.json().catch(() => undefined) as { message?: string | string[] } | undefined;
        const message = Array.isArray(body?.message) ? body.message.join(". ") : body?.message;
        throw new Error(message || "The receipt could not be downloaded.");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `receipt-${paymentId}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The receipt could not be downloaded.");
    }
  }

  function viewReceipt(paymentId: string) {
    const payment = tenancy?.payments.find((item) => item.id === paymentId);
    if (!payment) {
      setError("The recorded payment could not be found.");
      return;
    }
    const allocatedAmount = payment.allocations.reduce(
      (total, allocation) => total + Number(allocation.allocatedAmount),
      0,
    );
    setReceiptPreview({
      receiptId: payment.id,
      organisation: tenancy.property.organisation.name,
      period: payment.allocations.map((item) => rentPeriodLabel(item.rentCharge.period)).join(", ") || "Rent payment",
      periodNote: payment.note?.trim() || "Tenant-submitted payment report",
      reference: payment.reference ?? "Not provided",
      receivedDate: dateLabel(payment.receivedAt),
      receivedAt: new Date(payment.receivedAt).toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }),
      method: methodLabel(payment.method),
      amount: receiptAmount(payment.amount, currency),
      allocations: payment.allocations.map((allocation) => ({
        period: rentPeriodLabel(allocation.rentCharge.period),
        amount: receiptAmount(allocation.allocatedAmount, currency),
      })),
      unappliedCredit: receiptAmount(Math.max(Number(payment.amount) - allocatedAmount, 0), currency),
      status: payment.reversedAt ? "Reversed" : "Recorded",
    });
    setReceiptPreviewId(paymentId);
    setDrawer("receipt");
  }

  function openPayments() {
    setPaymentMethod("BANK_TRANSFER");
    setPaymentReportAmount(paymentAmountForPeriod(paymentReportPeriod));
    setDrawer("payments");
  }

  function openNewRequest() {
    setEditingRequestId("");
    setDrawer("request");
  }

  if (loading) {
    return (
      <div className="tenant-portal-loading">
        <LoaderCircle size={22} className="tenant-portal-spin" />
        <span>Loading your tenant portal…</span>
      </div>
    );
  }

  if (error && !data) {
    const unlinked = error.toLowerCase().includes("not linked");
    return (
      <div className="tenant-portal-error-page">
        <div className="tenant-portal-login-card">
          <div className="tenant-portal-brand-mark"><Building2 size={20} /></div>
          <span className="tenant-portal-eyebrow">PROPEASE TENANT PORTAL</span>
          <h1>{unlinked ? "Tenant account not linked" : "We couldn't load your portal"}</h1>
          <p>{error}</p>
          <button type="button" className="tenant-portal-primary" onClick={() => void refresh()}>
            Try again
          </button>
          <button type="button" className="tenant-portal-text-button" onClick={() => router.replace("/login?flow=tenant")}>
            Return to sign in
          </button>
        </div>
      </div>
    );
  }

  if (!data || !tenancy) {
    return (
      <div className="tenant-portal-error-page">
        <div className="tenant-portal-login-card">
          <div className="tenant-portal-brand-mark"><Building2 size={20} /></div>
          <span className="tenant-portal-eyebrow">PROPEASE TENANT PORTAL</span>
          <h1>No rental is linked yet</h1>
          <p>Your tenant account is active, but there is no tenancy connected to it. Contact your property manager for help.</p>
          <button type="button" className="tenant-portal-primary" onClick={() => router.replace("/login?flow=tenant")}>
            Sign out
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="tenant-portal bg-slate-50 text-slate-900">
      <header className="tenant-portal-header">
        <div className="tenant-portal-header-inner">
          <button type="button" className="tenant-portal-wordmark" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>
            <Image src="/images/new logo.png" alt="PropEase" width={400} height={133} priority />
          </button>
          <div className="tenant-portal-header-actions">
            <button type="button" className="tenant-portal-icon-button" aria-label="Notifications" onClick={() => setSuccess("Your recent updates are shown in Recent Activity.")}>
              <Bell size={17} />
              {(data.requests.some((request) => request.activities.length > 0) || paymentReports.some((report) => report.status === "PENDING")) && <i />}
            </button>
            <button type="button" className="tenant-portal-icon-button" aria-label="Account settings" title="Account settings" onClick={openSettings}>
              <Settings size={17} />
            </button>
            <div className="tenant-portal-profile-wrap">
              <button type="button" className="tenant-portal-profile-trigger" onClick={() => setProfileOpen((current) => !current)}>
                <span className="tenant-portal-avatar">
                  {profilePhotoUrl
                    ? <img src={profilePhotoUrl} alt="" />
                    : data.tenant.name.split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase()}
                </span>
                <strong>{data.tenant.name}</strong>
                <ChevronDown size={14} />
              </button>
              {profileOpen && (
                <div className="tenant-portal-profile-menu">
                  <strong>{data.tenant.name}</strong>
                  <span>{data.tenant.email}</span>
                  {data.tenant.phone && <span>{data.tenant.phone}</span>}
                  <button type="button" onClick={() => void signOut()}><LogOut size={14} /> Sign out</button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="tenant-portal-main w-full px-4 sm:px-6 lg:px-8">
        {error && <div className="tenant-portal-alert is-error" role="alert">{error}<button type="button" onClick={() => setError("")}><X size={14} /></button></div>}
        {success && <div className="tenant-portal-alert is-success" role="status">{success}<button type="button" onClick={() => setSuccess("")}><X size={14} /></button></div>}

        <section className="tenant-portal-unit-header" aria-label="Your rental unit">
          <div className="tenant-portal-unit-identity">
            <span className="tenant-portal-overline">TENANT PORTAL</span>
            <div>
              <h1>{tenancy.property.name}</h1>
              <span className="tenant-portal-unit-name">
                {tenancy.unit?.unitNumber ?? tenancy.rentalSpaceLabel ?? "Rental space"}
              </span>
              <span className={`tenant-portal-lease-badge is-${tenancy.status.toLowerCase()}`}>
                <i />{tenancy.status === "ACTIVE" ? "Active Tenancy" : `${statusLabel(tenancy.status)} Tenancy`}
              </span>
            </div>
            <p><Building2 size={15} />{tenancy.property.address}</p>
          </div>
          <div className="tenant-portal-unit-details">
            <div>
              <span>Monthly Rent</span>
              <strong className="tabular-nums">{amount(lease?.rentAmount ?? tenancy.unit?.rentAmount, currency)}</strong>
            </div>
            <div>
              <span>Next Due Date</span>
              <strong>{dateLabel(nextDueDate)}</strong>
            </div>
          </div>
        </section>

        <nav className="tenant-portal-workspace-tabs" aria-label="Rental workspace">
          <button
            type="button"
            aria-current={workspaceTab === "home" ? "page" : undefined}
            className={workspaceTab === "home" ? "is-active" : ""}
            onClick={() => setWorkspaceTab("home")}
          >
            Home
          </button>
          <button
            type="button"
            aria-current={workspaceTab === "rent" ? "page" : undefined}
            className={workspaceTab === "rent" ? "is-active" : ""}
            onClick={() => setWorkspaceTab("rent")}
          >
            Rent &amp; Payments
            {outstandingBalance > 0 && (
              <span className={`tenant-portal-due-count${overdueCharges.length > 0 ? " is-overdue" : ""}`}>
                {overdueCharges.length > 0 ? "Overdue" : `Due ${dateLabel(nextDueDate)}`}
              </span>
            )}
          </button>
          <button
            type="button"
            aria-current={workspaceTab === "inspections" ? "page" : undefined}
            className={workspaceTab === "inspections" ? "is-active" : ""}
            onClick={() => setWorkspaceTab("inspections")}
          >
            Inspections
            {awaitingSignOff.length > 0 && <span className="tenant-portal-action-count">Action {awaitingSignOff.length}</span>}
          </button>
          <button
            type="button"
            aria-current={workspaceTab === "maintenance" ? "page" : undefined}
            className={workspaceTab === "maintenance" ? "is-active" : ""}
            onClick={() => setWorkspaceTab("maintenance")}
          >
            Maintenance
            {activeRequests.length > 0 && <span className="tenant-portal-tab-count">{activeRequests.length}</span>}
          </button>
        </nav>

        {workspaceTab === "rent" && (
          <section className="tenant-portal-rent-page" aria-label="Rent and payment history">
            <section className="tenant-portal-rent-summary" aria-label="Rent summary">
              <article>
                <span>Monthly Rent</span>
                <strong className="tabular-nums">{amount(lease?.rentAmount ?? tenancy.unit?.rentAmount, currency)}</strong>
                <small>
                  {lease
                    ? `Due on the ${leaseActivationDay(lease.startDate) ?? "—"} of each month`
                    : "Due day unavailable"}
                </small>
              </article>
              <article className="is-deposit">
                <span>Security Deposit</span>
                <strong className="tabular-nums">
                  {amount(
                    tenancy.deposit?.heldBalance
                      ?? tenancy.deposit?.receivedAmount
                      ?? tenancy.unit?.depositAmount,
                    currency,
                  )}
                </strong>
                <small>
                  {Number(tenancy.deposit?.heldBalance ?? 0) > 0 ? "Held safely" : "Deposit balance"}
                  {latestDepositTransaction ? ` · Updated ${dateLabel(latestDepositTransaction.occurredAt)}` : ""}
                </small>
              </article>
              <article>
                <span>Next Due Date</span>
                <strong>{dateLabel(nextDueDate)}</strong>
                <small className={daysUntilDue !== null && daysUntilDue < 0 ? "is-overdue" : ""}>
                  {daysUntilDue === null
                    ? "No due date available"
                    : daysUntilDue < 0
                      ? `Overdue by ${Math.abs(daysUntilDue)} day${Math.abs(daysUntilDue) === 1 ? "" : "s"}`
                      : daysUntilDue === 0
                        ? "Due today"
                        : `${daysUntilDue} day${daysUntilDue === 1 ? "" : "s"} remaining`}
                </small>
              </article>
            </section>

            <section className="tenant-portal-panel tenant-portal-rent-history">
              <div className="tenant-portal-rent-history-heading">
                <div>
                  <h2>Rent &amp; Payment History</h2>
                  <p>Submit MoMo or bank transfer references for property manager review.</p>
                </div>
                <button type="button" className="tenant-portal-primary" onClick={openPayments}>
                  <Paperclip size={15} /> Submit Payment Proof
                </button>
              </div>
              {paymentHistoryRows.length > 0 ? (
                <div className="tenant-portal-rent-table-wrap">
                  <table className="tenant-portal-rent-table">
                    <thead>
                      <tr>
                        <th scope="col">Period &amp; Reference</th>
                        <th scope="col">Date</th>
                        <th scope="col">Method</th>
                        <th scope="col">Amount</th>
                        <th scope="col">Status</th>
                        <th scope="col">Receipt / Proof</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paymentHistoryRows.map((row) => (
                        <tr key={row.id}>
                          <td>
                            <strong>{row.period}</strong>
                            <small>{row.reference}</small>
                          </td>
                          <td>{dateLabel(row.date)}</td>
                          <td>{row.method}</td>
                          <td className="tabular-nums">{amount(row.amount, currency)}</td>
                          <td>
                            <span className={`tenant-portal-rent-status is-${row.status.toLowerCase().replaceAll("_", "-")}`}>
                              {row.status === "RECORDED"
                                ? "Recorded"
                                : row.status === "CONFIRMED"
                                  ? "Manager Confirmed"
                                  : statusLabel(row.status)}
                            </span>
                          </td>
                          <td>
                            {row.receiptPaymentId && (
                              <button type="button" className="tenant-portal-view-receipt" onClick={() => row.receiptPaymentId && void viewReceipt(row.receiptPaymentId)}>
                                <FileText size={13} /> View Receipt
                              </button>
                            )}
                            {row.fileId ? (
                              <button type="button" onClick={() => row.fileId && void downloadFile(row.fileId)}>
                                <FileText size={13} /> {row.fileName || "View file"}
                              </button>
                            ) : !row.receiptPaymentId && (
                              <span className="tenant-portal-rent-no-file">
                                {row.status === "CONFIRMED" ? "Receipt after recording" : "—"}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="tenant-portal-empty">
                  <Banknote size={20} />
                  <strong>No payment history yet</strong>
                  <span>Rent payments and submitted payment proofs will appear here.</span>
                </div>
              )}
            </section>
          </section>
        )}

        {workspaceTab === "home" && (
          <section id="tenant-home-overview" className="tenant-portal-home-overview" aria-label="Home overview">
            {hasNextStep && (
              <section className="tenant-portal-next-step">
                <span className="tenant-portal-next-step-icon">
                  {awaitingSignOff.length > 0 ? <ClipboardCheck size={19} /> : <Banknote size={19} />}
                </span>
                <div>
                  <span className="tenant-portal-overline">Next step</span>
                  <strong>
                    {awaitingSignOff.length > 0
                      ? `Review & Sign Your ${inspectionTypeLabel(awaitingSignOff[0].type)} (${inspectionCodes.get(awaitingSignOff[0].id) ?? "Inspection"})`
                      : "Submit your rent payment proof"}
                  </strong>
                  <p>
                    {awaitingSignOff.length > 0
                      ? "Your property manager completed the walkthrough. Confirm the room conditions in one step."
                      : outstandingSummary}
                  </p>
                </div>
                <button
                  type="button"
                  className="tenant-portal-primary"
                  onClick={() => awaitingSignOff.length > 0
                    ? openInspection(awaitingSignOff[0])
                    : openPayments()}
                >
                  {awaitingSignOff.length > 0 ? "Review & Sign Off" : "Submit Payment Proof"}
                  <ArrowUpRight size={15} />
                </button>
              </section>
            )}

            <section className="tenant-portal-summary-grid" aria-label="Rental summary">
              <article className="tenant-portal-home-card">
                <div className="tenant-portal-home-card-heading">
                  <span className="tenant-portal-home-card-icon"><Building2 size={15} /></span>
                  <span className="tenant-portal-overline">Next rent</span>
                  <span className={`tenant-portal-summary-pill ${overdueCharges.length > 0 ? "is-overdue" : outstandingBalance > 0 ? "is-due" : "is-good"}`}>
                    {overdueCharges.length > 0 ? "Overdue" : outstandingBalance > 0 ? `Due ${dateLabel(nextDueDate)}` : currentCharge?.status === "PAID" ? "Paid" : "On track"}
                  </span>
                </div>
                <strong className="tenant-portal-home-card-value tabular-nums">{amount(lease?.rentAmount ?? tenancy.unit?.rentAmount, currency)}</strong>
                <p>{rentPeriodLabel(nextCharge?.period ?? currentPeriod)} billing period</p>
                <button type="button" className="is-primary" onClick={openPayments}>
                  <Banknote size={14} /> Submit Payment Proof
                </button>
              </article>

              <article className="tenant-portal-home-card">
                <div className="tenant-portal-home-card-heading">
                  <span className="tenant-portal-home-card-icon"><ClipboardCheck size={15} /></span>
                  <span className="tenant-portal-overline">Inspection</span>
                  <span className={`tenant-portal-summary-pill ${awaitingSignOff.length > 0 ? "is-due" : "is-good"}`}>
                    {awaitingSignOff.length > 0 ? `${awaitingSignOff.length} Pending` : upcomingInspections.length > 0 ? `${upcomingInspections.length} Upcoming` : "Clear"}
                  </span>
                </div>
                <strong className="tenant-portal-home-card-value">
                  {latestInspection
                    ? `${inspectionCodes.get(latestInspection.id) ?? "Inspection"} · ${inspectionTypeLabel(latestInspection.type)}`
                    : "No inspection scheduled"}
                </strong>
                <p>
                  {latestInspection
                    ? `${latestInspection.items.length} areas checked · ${inspectionStatus(latestInspection).label}`
                    : "Your reports will appear here"}
                </p>
                <button
                  type="button"
                  onClick={() => awaitingSignOff.length > 0
                    ? openInspection(awaitingSignOff[0])
                    : setWorkspaceTab("inspections")}
                >
                  <FileText size={14} /> {awaitingSignOff.length > 0 ? "Review Report" : "View Inspections"}
                </button>
              </article>

              <article className="tenant-portal-home-card">
                <div className="tenant-portal-home-card-heading">
                  <span className="tenant-portal-home-card-icon"><Wrench size={15} /></span>
                  <span className="tenant-portal-overline">Maintenance</span>
                  <span className="tenant-portal-summary-pill is-good">{activeRequests.length} Active</span>
                </div>
                <strong className="tenant-portal-home-card-value">
                  {activeRequests.length} Open Ticket{activeRequests.length === 1 ? "" : "s"}
                </strong>
                <p>
                  {assignedRequest
                    ? `Tech: ${assignedRequest.assignedPersonName || assignedRequest.assignedTo?.name}${(assignedRequest.assignedPersonPhone || assignedRequest.assignedTo?.phone) ? ` (${assignedRequest.assignedPersonPhone || assignedRequest.assignedTo?.phone})` : ""}`
                    : activeRequests.length > 0 ? "Awaiting technician assignment" : "No active repair requests"}
                </p>
                <button type="button" onClick={() => setDrawer("request")}>
                  <Plus size={14} /> Report an Issue
                </button>
              </article>

              <article className="tenant-portal-home-card">
                <div className="tenant-portal-home-card-heading">
                  <span className="tenant-portal-home-card-icon"><FileText size={15} /></span>
                  <span className="tenant-portal-overline">Active lease</span>
                  <span className="tenant-portal-summary-pill is-good">{lease ? statusLabel(lease.status) : "Unavailable"}</span>
                </div>
                <strong className="tenant-portal-home-card-value">
                  {lease ? `Lease ${lease.id.slice(0, 8).toUpperCase()}` : "No lease on file"}
                </strong>
                <p>
                  {lease
                    ? `Ends ${dateLabel(lease.endDate)} · Deposit held ${amount(tenancy.deposit?.heldBalance ?? "0", currency)}`
                    : "Contact your property manager for a lease copy"}
                </p>
                <button type="button" onClick={() => setLeaseOpen(true)}>
                  <FileText size={14} /> View Lease &amp; PDF
                </button>
              </article>
            </section>

            <section className="tenant-portal-home-panels" aria-label="Unit activity">
              <section className="tenant-portal-panel tenant-portal-home-repairs">
                <div className="tenant-portal-panel-header">
                  <h2><Wrench size={16} />Active Repairs &amp; Technician</h2>
                  <button type="button" onClick={() => setWorkspaceTab("maintenance")}>
                    View all <ArrowUpRight size={14} />
                  </button>
                </div>
                {activeRequests.length > 0 ? (
                  <div className="tenant-portal-home-repair-list">
                    {[...activeRequests]
                      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
                      .slice(0, 4)
                      .map((item) => {
                        const technicianName = item.assignedPersonName || item.assignedTo?.name;
                        const technicianPhone = item.assignedPersonPhone || item.assignedTo?.phone;
                        return (
                          <button
                            type="button"
                            className="tenant-portal-home-repair-row"
                            key={item.id}
                            onClick={() => { setActiveRequestId(item.id); setDrawer("request-detail"); }}
                          >
                            <span className="tenant-portal-home-row-icon"><Wrench size={15} /></span>
                            <span className="tenant-portal-home-row-copy">
                              <strong>{requestTitle(item)}</strong>
                              <small>
                                {technicianName
                                  ? `Tech: ${technicianName}${technicianPhone ? ` (${technicianPhone})` : ""}`
                                  : "Awaiting technician assignment"}
                              </small>
                            </span>
                            <span className={`tenant-portal-status is-${item.status.toLowerCase().replaceAll("_", "-")}`}>
                              {statusLabel(item.status)}
                            </span>
                          </button>
                        );
                      })}
                  </div>
                ) : (
                  <div className="tenant-portal-home-empty">No active repairs. Report an issue if you need help.</div>
                )}
              </section>

              <section className="tenant-portal-panel tenant-portal-home-activity">
                <div className="tenant-portal-panel-header">
                  <h2><CalendarDays size={16} />Recent Unit Activity</h2>
                  <button type="button" onClick={() => setDrawer("contact")}>
                    <span className="tenant-portal-sync-indicator" /> Message Manager
                  </button>
                </div>
                {recentUnitActivity.length > 0 ? (
                  <div className="tenant-portal-home-activity-list">
                    {recentUnitActivity.map((item) => {
                      const Icon = item.icon;
                      return (
                        <div className="tenant-portal-home-activity-row" key={`${item.id}-${item.label}`}>
                          <span className="tenant-portal-home-row-icon"><Icon size={15} /></span>
                          <strong>{item.label}</strong>
                          <time>{dateLabel(item.date)}</time>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="tenant-portal-home-empty">Recent inspections, payments, and request updates will appear here.</div>
                )}
              </section>
            </section>
          </section>
        )}

        {workspaceTab === "inspections" && (
          <section id="tenant-inspections-panel" className="tenant-portal-inspection-workspace" role="tabpanel" aria-label="Inspection reports">
            {awaitingSignOff.map((inspection) => {
              const code = inspectionCodes.get(inspection.id) ?? "INS-000";
              const inspector = inspection.inspectorName || inspection.inspector?.name || "Property manager";
              return (
                <article className="tenant-portal-action-banner" key={inspection.id}>
                  <span className="tenant-portal-action-banner-icon"><ClipboardCheck size={18} /></span>
                  <div>
                    <strong>Review &amp; Confirm Your {inspectionTypeLabel(inspection.type)}</strong>
                    <p>{code} · Conducted by {inspector} · {dateLabel(inspection.inspectedAt ?? inspection.scheduledAt)}</p>
                  </div>
                  <button type="button" className="tenant-portal-inspection-primary" onClick={() => openInspection(inspection)}>
                    Review &amp; Sign Off
                  </button>
                </article>
              );
            })}

            <section className="tenant-portal-panel tenant-portal-inspection-panel">
              <div className="tenant-portal-panel-header">
                <div>
                  <h2>Unit Inspection Reports</h2>
                  <span>{tenancyInspections.length} {tenancyInspections.length === 1 ? "Report" : "Reports"}</span>
                </div>
              </div>
              {tenancyInspections.length ? (
                <div className="tenant-portal-inspection-table-wrap">
                  <table className="tenant-portal-inspection-table">
                    <thead>
                      <tr>
                        <th scope="col">Report &amp; Type</th>
                        <th scope="col">Date</th>
                        <th scope="col">Inspector</th>
                        <th scope="col">Checklist Summary</th>
                        <th scope="col">Status</th>
                        <th scope="col">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...tenancyInspections]
                        .sort((left, right) => (right.inspectedAt ?? right.scheduledAt ?? right.createdAt)
                          .localeCompare(left.inspectedAt ?? left.scheduledAt ?? left.createdAt))
                        .map((inspection) => {
                          const code = inspectionCodes.get(inspection.id) ?? "INS-000";
                          const status = inspectionStatus(inspection);
                          const goodCount = inspection.items.filter((item) => item.condition === "GOOD").length;
                          const notedCount = inspection.items.length - goodCount;
                          const signed = Boolean(inspection.tenantAcknowledgedAt);
                          const pending = inspectionNeedsSignOff(inspection);
                          const inspector = inspection.inspectorName || inspection.inspector?.name || "Property manager";
                          return (
                            <tr key={inspection.id}>
                              <td>
                                <strong>{code} · {inspectionTypeLabel(inspection.type)}</strong>
                                <small>Lease {inspection.lease?.id.slice(0, 8) ?? "—"}</small>
                              </td>
                              <td>{dateLabel(inspection.inspectedAt ?? inspection.scheduledAt ?? inspection.createdAt)}</td>
                              <td>{inspector}</td>
                              <td className="tabular-nums">
                                {inspection.items.length ? `${goodCount} Good · ${notedCount} Noted` : "Awaiting walkthrough"}
                              </td>
                              <td><span className={`tenant-portal-inspection-status is-${status.tone}`}>{status.label}</span></td>
                              <td>
                                <button
                                  type="button"
                                  className={pending ? "tenant-portal-inspection-primary" : "tenant-portal-inspection-secondary"}
                                  onClick={() => openInspection(inspection)}
                                >
                                  {pending
                                    ? "Review & Sign Off"
                                    : signed
                                      ? "View Signed Report"
                                      : inspection.status === "DISPUTED"
                                        ? "Review Discrepancy"
                                        : "View Details"}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="tenant-portal-empty">
                  <ClipboardCheck size={20} />
                  <strong>No inspection reports yet</strong>
                  <span>Your property manager will share scheduled visits and completed reports here.</span>
                </div>
              )}
            </section>
          </section>
        )}

        {workspaceTab === "maintenance" && (
        <section id="tenant-maintenance-panel" className="tenant-portal-maintenance-workspace" role="tabpanel" aria-label="Maintenance requests">
          <section className="tenant-portal-maintenance-panel">
            <div className="tenant-portal-maintenance-heading">
              <div>
                <h2>My Maintenance Requests</h2>
              </div>
              <button type="button" className="tenant-portal-maintenance-report" onClick={openNewRequest}><Plus size={16} />Report Issue</button>
            </div>
            {requestList.length ? (
              <div className="tenant-portal-maintenance-table-wrap">
                <table className="tenant-portal-maintenance-table">
                  <thead>
                    <tr>
                      <th scope="col">Ticket &amp; Issue</th>
                      <th scope="col">Priority</th>
                      <th scope="col">Status</th>
                      <th scope="col">Assigned Technician</th>
                      <th scope="col">Cost &amp; Paid By</th>
                      <th scope="col">Manager Update</th>
                      <th scope="col">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {requestList.map((item) => {
                      const assignedName = item.assignedPersonName || item.assignedTo?.name || "";
                      const assignedPhone = item.assignedPersonPhone || item.assignedTo?.phone || "";
                      const priority = maintenancePriorityLabel(item.priority);
                      const status = maintenanceStatusLabel(item.status);
                      return (
                        <tr key={item.id}>
                          <td>
                            <button type="button" onClick={() => { setActiveRequestId(item.id); setDrawer("request-detail"); }}>
                              <strong>{maintenanceTicketCode(item)} • {requestTitle(item)}</strong>
                              <small>{item.category}</small>
                            </button>
                          </td>
                          <td>
                            <span className={`tenant-portal-maintenance-priority is-${priority.toLowerCase()}`}>{priority}</span>
                          </td>
                          <td>
                            <span className={`tenant-portal-maintenance-status is-${status.toLowerCase().replaceAll(" ", "-")}`}>{status}</span>
                          </td>
                          <td>
                            {assignedName ? (
                              <div className="tenant-portal-maintenance-technician">
                                <strong>{assignedName}</strong>
                                {assignedPhone && <small>{assignedPhone}</small>}
                              </div>
                            ) : (
                              <span className="tenant-portal-maintenance-unassigned">Assigning soon</span>
                            )}
                          </td>
                          <td>
                            {["RESOLVED", "COMPLETED"].includes(item.status)
                              ? (
                                <div className="tenant-portal-maintenance-cost">
                                  <strong className="tabular-nums">{amount(item.actualCost, currency)}</strong>
                                  <small className={item.actualCostPayer === "TENANT_CHARGEABLE" ? "is-chargeable" : "is-owner"}>
                                    {item.actualCostPayer === "TENANT_CHARGEABLE" ? "Tenant Chargeable" : "Owner Expense"}
                                  </small>
                                </div>
                              )
                              : <span className="tenant-portal-maintenance-unassigned">Pending completion</span>}
                          </td>
                          <td>
                            <p>{item.managerNote || "No manager update yet."}</p>
                          </td>
                          <td>
                            {item.status === "SUBMITTED" || item.status === "OPEN" ? (
                              <div className="tenant-portal-maintenance-actions">
                                <button
                                  type="button"
                                  aria-label={`Edit ${maintenanceTicketCode(item)}`}
                                  onClick={() => {
                                    setEditingRequestId(item.id);
                                    setDrawer("request");
                                  }}
                                >
                                  <Pencil size={14} />
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Delete ${maintenanceTicketCode(item)}`}
                                  onClick={() => void deleteRequest(item.id)}
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            ) : (
                              <span className="tenant-portal-maintenance-action-muted">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="tenant-portal-empty">
                <Wrench size={20} />
                <strong>No requests yet</strong>
                <span>Maintenance requests you submit will appear here.</span>
                <button type="button" onClick={() => setDrawer("request")}>Submit a request</button>
              </div>
            )}
          </section>
        </section>
        )}
      </main>

      <footer className="tenant-portal-footer">
        <span>PropEase Tenant Portal</span>
        <span>Secure rental information and requests</span>
      </footer>

      {drawer && (
        <div className={`tenant-portal-backdrop${drawer === "receipt" ? " is-receipt" : ""}`} onMouseDown={(event) => { if (event.currentTarget === event.target) setDrawer(null); }}>
          {drawer === "receipt" && (
            <section className="tenant-portal-receipt-modal" role="dialog" aria-modal="true" aria-labelledby="tenant-receipt-title">
              <header className="tenant-portal-receipt-header">
                <div>
                  <h2 id="tenant-receipt-title">Official Payment Voucher</h2>
                </div>
                <div>
                  <button
                    type="button"
                    className="tenant-portal-receipt-print"
                    aria-label="Print or save receipt as PDF"
                    title="Print or save receipt as PDF"
                    onClick={() => void downloadReceipt(receiptPreviewId)}
                  >
                    <Printer size={14} />
                    <Download size={14} />
                  </button>
                  <button type="button" className="tenant-portal-close" aria-label="Close receipt" onClick={() => setDrawer(null)}>
                    <X size={17} />
                  </button>
                </div>
              </header>
              {receiptPreview && (
                <div className="tenant-portal-receipt-preview">
                  <div className="tenant-portal-receipt-paper">
                    <div className="tenant-portal-receipt-brand">
                      <span>PE</span>
                      <div className="tenant-portal-receipt-brand-copy">
                        <strong>PROPEASE</strong>
                        <small>Payment Receipt</small>
                        <em>Organisation: {receiptPreview.organisation}</em>
                      </div>
                      <div className="tenant-portal-receipt-verification">
                        <b>Verified Record</b>
                        <time>{receiptPreview.receivedDate}</time>
                      </div>
                    </div>
                    <section className="tenant-portal-receipt-total">
                      <div>
                        <span>Total amount received</span>
                        <strong className="tabular-nums">{receiptPreview.amount}</strong>
                      </div>
                      <aside>
                        <b>{receiptPreview.method}</b>
                        <small>Ref: {receiptPreview.reference}</small>
                      </aside>
                    </section>
                    <section className="tenant-portal-receipt-details">
                      <h3>Receipt details</h3>
                      <dl>
                        <div><dt>Receipt ID</dt><dd className="is-mono">{receiptPreview.receiptId}</dd></div>
                        <div><dt>Organisation</dt><dd>{receiptPreview.organisation}</dd></div>
                        <div><dt>Tenant</dt><dd>{data.tenant.name}</dd></div>
                        <div><dt>Payment method</dt><dd>{receiptPreview.method}</dd></div>
                        <div><dt>Reference</dt><dd>{receiptPreview.reference}</dd></div>
                        <div><dt>Received timestamp</dt><dd>{receiptPreview.receivedAt}</dd></div>
                        <div><dt>Charge period note</dt><dd>{receiptPreview.periodNote}</dd></div>
                        <div><dt>Record status</dt><dd className="is-recorded">{receiptPreview.status === "Recorded" ? "Recorded by the property manager" : receiptPreview.status}</dd></div>
                      </dl>
                    </section>
                    <section className="tenant-portal-receipt-allocations">
                      <h3>Rent allocations</h3>
                      <table>
                        <thead>
                          <tr><th>Property / Unit</th><th>Billing period</th><th>Allocated</th></tr>
                        </thead>
                        <tbody>
                          {receiptPreview.allocations.length > 0 ? receiptPreview.allocations.map((allocation, index) => (
                            <tr key={`${allocation.period}-${index}`}>
                              <td>{tenancy.property.name} / {tenancy.unit?.unitNumber ?? tenancy.rentalSpaceLabel ?? "Rental space"}</td>
                              <td>{allocation.period}</td>
                              <td className="tabular-nums">{allocation.amount}</td>
                            </tr>
                          )                          ) : (
                            <tr><td colSpan={3}>No rent allocation recorded</td></tr>
                          )}
                        </tbody>
                      </table>
                    </section>
                    <section className="tenant-portal-receipt-credit">
                      <div><strong>Unapplied Advance Credit</strong><span>{receiptPreview.unappliedCredit} remains available for future rent charges.</span></div>
                      <b className="tabular-nums">{receiptPreview.unappliedCredit}</b>
                    </section>
                    <section className="tenant-portal-receipt-notice">
                      <Info size={13} />
                      <span><strong>Important:</strong> This receipt confirms a payment record entered by the property manager. It is not proof of bank, card, or mobile-money settlement.</span>
                    </section>
                  </div>
                </div>
              )}
            </section>
          )}

          {drawer === "payments" && (
            <section className="tenant-portal-drawer is-wide tenant-portal-payment-drawer" role="dialog" aria-modal="true" aria-labelledby="tenant-payment-report-title">
              <header className="tenant-portal-drawer-header">
                <div>
                  <h2 id="tenant-payment-report-title">
                    Record Rent Payment
                    <span className="tenant-portal-payment-drawer-badge">Tenant Report</span>
                  </h2>
                  <p>Submit payment details for {tenancy.property.name}. Your manager will review this report.</p>
                </div>
                <button type="button" className="tenant-portal-close" aria-label="Close payment report" onClick={() => setDrawer(null)}><X size={17} /></button>
              </header>
              <form className="tenant-portal-drawer-form tenant-portal-payment-report-form" onSubmit={(event) => void submitPaymentReport(event)}>
                <label>Amount paid ({currency})<input name="amount" type="number" min={currency === "RWF" ? "1" : "0.01"} step={currency === "RWF" ? "1" : "0.01"} value={paymentReportAmount} onChange={(event) => setPaymentReportAmount(event.currentTarget.value)} required /></label>
                <div className="tenant-portal-form-row">
                  <label>Payment date<input name="receivedAt" type="date" max={new Date().toISOString().slice(0, 10)} required /></label>
                  <label>Rent month<input name="rentPeriod" type="month" value={paymentReportPeriod} onChange={(event) => {
                    const period = event.currentTarget.value;
                    setPaymentReportPeriod(period);
                    setPaymentReportAmount(paymentAmountForPeriod(period));
                  }} required /></label>
                </div>
                <fieldset className="tenant-portal-payment-method-field">
                  <legend>Payment Method</legend>
                  <input type="hidden" name="method" value={paymentMethod} />
                  <div role="group" aria-label="Payment method" className="tenant-portal-payment-methods">
                    {[
                      { value: "MTN_MOMO", label: "MTN MoMo", Icon: Smartphone },
                      { value: "AIRTEL_MONEY", label: "Airtel Money", Icon: Smartphone },
                      { value: "BANK_TRANSFER", label: "Bank Transfer", Icon: Landmark },
                      { value: "CASH", label: "Cash", Icon: Banknote },
                      { value: "CARD", label: "Card", Icon: CreditCard },
                      { value: "OTHER", label: "Other", Icon: CircleHelp },
                    ].map(({ value, label, Icon }) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={paymentMethod === value}
                        className={paymentMethod === value ? "is-selected" : ""}
                        onClick={() => setPaymentMethod(value)}
                        disabled={busy}
                      >
                        <Icon size={16} aria-hidden="true" />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                </fieldset>
                <label>Transaction reference<input name="reference" maxLength={160} placeholder="Optional confirmation number" /></label>
                <label className="tenant-portal-upload">
                  <Paperclip size={16} />
                  <span>{paymentFile ? paymentFile.name : "Attach payment proof (optional)"}</span>
                  <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(event) => setPaymentFile(event.currentTarget.files?.[0] ?? null)} />
                </label>
                {existingPaymentReportForPeriod ? (
                  <div className="tenant-portal-info-note" role="status">
                    <Bell size={15} />
                    <span>
                      A {statusLabel(existingPaymentReportForPeriod.status).toLowerCase()} report already exists for {rentPeriodLabel(paymentReportPeriod)}. You cannot submit another report for this month.
                    </span>
                  </div>
                ) : (
                  <div className="tenant-portal-info-note"><Bell size={15} /><span>Your report stays pending until the property manager reviews it. It is not recorded as rent until they allocate it.</span></div>
                )}
                <div className="tenant-portal-form-actions tenant-portal-payment-report-footer">
                  <button type="button" className="tenant-portal-secondary" onClick={() => setDrawer(null)}>Cancel</button>
                  <button type="submit" className="tenant-portal-primary" disabled={busy || Boolean(existingPaymentReportForPeriod)}>{busy ? "Submitting…" : "Submit Payment Report"}</button>
                </div>
              </form>
            </section>
          )}

          {drawer === "request" && (
            <section className="tenant-portal-drawer" role="dialog" aria-modal="true" aria-labelledby="tenant-request-title">
              <header className="tenant-portal-drawer-header">
                <div>
                  <h2 id="tenant-request-title">{editingRequestId ? "Edit Maintenance Request" : "Submit a Maintenance Request"}</h2>
                  <p>{editingRequestId ? "Update the details before the manager starts work." : "Tell your property manager what needs repair."}</p>
                </div>
                <button type="button" className="tenant-portal-close" aria-label="Close request" onClick={() => setDrawer(null)}><X size={17} /></button>
              </header>
              <form
                className="tenant-portal-drawer-form"
                onSubmit={(event) => void (editingRequestId ? submitRequestEdit(event) : submitRequest(event))}
              >
                <label>Category
                  <select name="category" required defaultValue={editingRequest?.category ?? "General maintenance"}>
                    <option>Plumbing</option><option>Electrical and lighting</option><option>HVAC and heating</option><option>Appliance repair</option><option>Locks and security</option><option>General maintenance</option>
                  </select>
                </label>
                <label>Priority
                  <select name="priority" defaultValue={editingRequest?.priority ?? "NORMAL"}>
                    <option value="LOW">Low</option><option value="NORMAL">Normal</option><option value="HIGH">High</option><option value="URGENT">Urgent</option>
                  </select>
                </label>
                <label>Short title<input name="title" maxLength={160} required defaultValue={editingRequest ? requestTitle(editingRequest) : ""} placeholder="e.g. Kitchen sink faucet is leaking" /></label>
                <label>Description<textarea name="description" rows={4} minLength={5} maxLength={10000} required defaultValue={editingRequestDescription} placeholder="Describe the issue, where it is, and when it started." /></label>
                <label>Preferred date<input name="preferredDate" type="date" defaultValue={editingRequestPreferredDate} /></label>
                <label className="tenant-portal-upload">
                  <Paperclip size={16} />
                  <span>{requestFiles.length ? `${requestFiles.length} photo(s) selected` : "Attach photos (up to 6)"}</span>
                  <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(event) => setRequestFiles(Array.from(event.currentTarget.files ?? []).slice(0, 6))} />
                </label>
                <div className="tenant-portal-form-actions">
                  <button type="button" className="tenant-portal-secondary" onClick={() => setDrawer(null)}>Cancel</button>
                  <button type="submit" className="tenant-portal-primary" disabled={busy}>{busy ? "Submitting…" : "Submit Request"}</button>
                </div>
              </form>
            </section>
          )}

          {drawer === "request-detail" && activeRequest && (
            <section className="tenant-portal-drawer is-wide" role="dialog" aria-modal="true" aria-labelledby="tenant-request-detail-title">
              <header className="tenant-portal-drawer-header">
                <div>
                  <span className="tenant-portal-detail-kicker">{activeRequest.category} · {dateLabel(activeRequest.createdAt)}</span>
                  <h2 id="tenant-request-detail-title">{requestTitle(activeRequest)}</h2>
                </div>
                <button type="button" className="tenant-portal-close" aria-label="Close request details" onClick={() => setDrawer(null)}><X size={17} /></button>
              </header>
              <div className="tenant-portal-drawer-scroll">
                <div className="tenant-portal-detail-status">
                  <span>Current status</span><strong className={`tenant-portal-status is-${activeRequest.status.toLowerCase().replaceAll("_", "-")}`}>{statusLabel(activeRequest.status)}</strong>
                </div>
                <section className="tenant-portal-detail-description"><h3>Description</h3><p>{activeRequest.description.split("\n\n").slice(1).join("\n\n") || activeRequest.description}</p></section>
                {(activeRequest.assignedPersonName || activeRequest.assignedTo) && (() => {
                  const technicianName = activeRequest.assignedPersonName || activeRequest.assignedTo?.name || "Worker";
                  const technicianPhone = activeRequest.assignedPersonPhone || activeRequest.assignedTo?.phone || "";
                  const phoneLink = technicianPhone.replace(/[^\d+*#]/g, "");
                  return (
                    <>
                      <div className="tenant-portal-assigned-contact is-detail">
                        <span><UserRound size={14} /> Technician: <strong>{technicianName}</strong></span>
                        {phoneLink && <a href={`tel:${phoneLink}`}><Phone size={13} /> {technicianPhone}</a>}
                      </div>
                      {activeRequest.managerNote && (
                        <div className="tenant-portal-assigned-update">
                          <Info size={14} />
                          <p><strong>Update:</strong> {activeRequest.managerNote}</p>
                        </div>
                      )}
                    </>
                  );
                })()}
                {activeRequest.media.length > 0 && (
                  <section className="tenant-portal-detail-description"><h3>Attachments</h3>
                    <div className="tenant-portal-attachment-list">{activeRequest.media.map((item) => <button type="button" key={item.id} onClick={() => void downloadFile(item.fileId)}><Paperclip size={13} />{item.file.fileName}</button>)}</div>
                  </section>
                )}
                <section className="tenant-portal-thread">
                  <h3>Updates & Manager Messages</h3>
                  {activeRequest.activities.map((item) => (
                    <article key={item.id} className={`tenant-portal-message ${item.actorLabel === data.tenant.name ? "is-tenant" : ""}`}>
                      <div><strong>{item.actorLabel}</strong><time>{dateLabel(item.createdAt)}</time></div>
                      <p>{item.details || statusLabel(item.action)}</p>
                    </article>
                  ))}
                </section>
              </div>
              <form className="tenant-portal-reply-form" onSubmit={(event) => void sendRequestMessage(event)}>
                <label htmlFor="tenant-request-reply">Reply to your property manager</label>
                <div><input id="tenant-request-reply" value={message} onChange={(event) => setMessage(event.currentTarget.value)} maxLength={2000} required placeholder="Write a message…" /><button type="submit" disabled={busy} aria-label="Send reply"><Send size={15} /></button></div>
              </form>
            </section>
          )}

          {drawer === "inspection-detail" && activeInspection && (
            <section className="tenant-portal-drawer is-wide is-inspection-drawer" role="dialog" aria-modal="true" aria-labelledby="tenant-inspection-title">
              <header className="tenant-portal-drawer-header tenant-portal-inspection-drawer-header">
                <div className="tenant-portal-inspection-drawer-heading">
                  <div className="tenant-portal-inspection-drawer-kicker">
                    <span className="tenant-portal-inspection-report-id">
                      {inspectionCodes.get(activeInspection.id) ?? "INS-000"}
                    </span>
                    <span className="tenant-portal-inspection-type">{inspectionTypeLabel(activeInspection.type)}</span>
                    <span className={`tenant-portal-inspection-status is-${inspectionStatus(activeInspection).tone}`}>
                      {inspectionStatus(activeInspection).label}
                    </span>
                  </div>
                  <h2 id="tenant-inspection-title">Inspection Report</h2>
                  <p>{activeInspection.unit.property.name} · Unit {activeInspection.unit.unitNumber}</p>
                </div>
                <button type="button" className="tenant-portal-close" aria-label="Close inspection details" onClick={() => setDrawer(null)}><X size={17} /></button>
              </header>
              <div className="tenant-portal-drawer-scroll tenant-portal-inspection-review-scroll">
                <div className="tenant-portal-inspection-summary-pills" aria-label="Inspection summary">
                  <span className="is-good"><i />{activeInspection.items.filter((item) => item.condition === "GOOD").length} Good</span>
                  <span className="is-fair"><i />{activeInspection.items.filter((item) => item.condition === "FAIR").length} Fair</span>
                  <span className="is-repair"><i />{activeInspection.items.filter((item) => ["NEEDS_REPAIR", "DAMAGED", "NEEDS_ATTENTION"].includes(item.condition)).length} Needs Repair</span>
                  {activeInspection.tenantComments.some((comment) => comment.isDispute && !comment.resolvedAt) && (
                    <span className="is-flagged"><i />Flagged: {new Set(activeInspection.tenantComments.filter((comment) => comment.isDispute && !comment.resolvedAt).map((comment) => comment.inspectionItem?.id ?? comment.id)).size}</span>
                  )}
                  <div className="tenant-portal-review-progress">
                    <span>Tenant Review <strong>{activeInspection.tenantAcknowledgedAt ? activeInspection.items.length : new Set(activeInspection.tenantComments.filter((comment) => comment.inspectionItem?.id).map((comment) => comment.inspectionItem?.id)).size}/{activeInspection.items.length}</strong></span>
                    <i><b style={{ width: `${activeInspection.items.length ? (activeInspection.tenantAcknowledgedAt ? 100 : Math.min(100, new Set(activeInspection.tenantComments.filter((comment) => comment.inspectionItem?.id).map((comment) => comment.inspectionItem?.id)).size / activeInspection.items.length * 100)) : 0}%` }} /></i>
                  </div>
                </div>
                <section className="tenant-portal-inspection-context">
                  <strong>Tenant &amp; Lease</strong>
                  <div><span>Unit</span><b>Unit {activeInspection.unit.unitNumber}</b></div>
                  <div><span>Tenant</span><b>{data.tenant.name}</b></div>
                  <div><span>Lease ID</span><b>{activeInspection.lease?.id || "No active lease"}</b></div>
                  <div><span>Inspection Date</span><b>{dateTimeLabel(activeInspection.inspectedAt ?? activeInspection.scheduledAt)}</b></div>
                </section>
                <section className="tenant-portal-manager-note-card">
                  <div>
                    <span>Property Manager’s Note</span>
                    <time>{dateTimeLabel(activeInspection.inspectedAt ?? activeInspection.scheduledAt)}</time>
                  </div>
                  <p>{activeInspection.reportNotes || activeInspection.tenantNote || "No general walkthrough note was added."}</p>
                  {activeInspection.reviewNotes && <small><strong>Manager update:</strong> {activeInspection.reviewNotes}</small>}
                </section>
                <section className="tenant-portal-inspection-room-list">
                  <div className="tenant-portal-inspection-section-heading">
                    <h3>Room-by-Room Conditions</h3>
                    <span>{activeInspection.items.length} areas</span>
                  </div>
                  {activeInspection.items.length ? activeInspection.items.map((item) => {
                    const areaComments = activeInspection.tenantComments.filter(
                      (comment) => comment.inspectionItem?.id === item.id,
                    );
                    return (
                      <article className="tenant-portal-inspection-room" key={item.id}>
                        <div className="tenant-portal-inspection-room-heading">
                          <strong>{item.area}</strong>
                          <span className={`tenant-portal-condition is-${item.condition.toLowerCase().replaceAll("_", "-")}`}>
                            Manager: {statusLabel(item.condition)}
                          </span>
                        </div>
                        {item.notes && <p className="tenant-portal-manager-observation">{item.notes}</p>}
                        {activeInspection.media.filter((photo) => photo.caption === item.area && !photo.uploadedByTenantId).length > 0 && (
                          <div className="tenant-portal-manager-photos">
                            <span>Manager photos</span>
                            {activeInspection.media.filter((photo) => photo.caption === item.area && !photo.uploadedByTenantId).map((photo) => (
                              <button type="button" key={photo.id} onClick={() => void previewInspectionPhoto(photo.fileId, photo.file.fileName)}>
                                <Camera size={12} />{photo.file.fileName}
                              </button>
                            ))}
                          </div>
                        )}
                        {item.maintenanceRequest && (
                          <small className="tenant-portal-related-maintenance">
                            Related maintenance request: {statusLabel(item.maintenanceRequest.status)}
                          </small>
                        )}
                        {areaComments.map((comment) => (
                          <div className={`tenant-portal-area-response${comment.isDispute ? " is-dispute" : ""}`} key={comment.id}>
                            <span>{comment.isDispute ? "Your flagged discrepancy" : "Your comment"} · {dateLabel(comment.createdAt)}</span>
                            <p>{comment.comment}</p>
                            {comment.resolutionNote && <small><strong>Manager response:</strong> {comment.resolutionNote}</small>}
                            {comment.media.map((photo) => (
                              <button type="button" key={photo.id} onClick={() => void previewInspectionPhoto(photo.fileId, photo.file.fileName)}>
                                <Paperclip size={12} />{photo.file.fileName}
                              </button>
                            ))}
                          </div>
                        ))}
                        {inspectionCanRespond(activeInspection) ? (
                          <>
                            <div className="tenant-portal-area-actions">
                              <button type="button" className={inspectionItemStatuses[item.id] === "CONFIRMED" ? "is-selected" : ""} onClick={() => {
                                setInspectionItemStatuses((current) => ({ ...current, [item.id]: "CONFIRMED" }));
                                setInspectionItemComments((current) => ({ ...current, [item.id]: "" }));
                              }}><CheckCircle2 size={12} /> Confirm</button>
                              <button type="button" className={inspectionItemStatuses[item.id] === "FLAGGED" ? "is-selected is-flagged" : ""} onClick={() => setInspectionItemStatuses((current) => ({ ...current, [item.id]: "FLAGGED" }))}><Info size={12} /> Flag</button>
                              <label>
                                <Camera size={12} /> Add Photo
                                <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(event) => {
                                  const files = Array.from(event.currentTarget.files ?? []);
                                  const existing = inspectionItemFiles[item.id] ?? [];
                                  setInspectionItemFiles((current) => ({
                                    ...current,
                                    [item.id]: [...existing, ...files].slice(0, 6),
                                  }));
                                  event.currentTarget.value = "";
                                }} />
                              </label>
                            </div>
                            {inspectionItemStatuses[item.id] === "CONFIRMED" && <small className="tenant-portal-area-confirmed"><CheckCircle2 size={12} /> You confirmed this area</small>}
                            {inspectionItemStatuses[item.id] === "FLAGGED" && (
                              <label className="tenant-portal-area-comment">
                                <span>Describe the discrepancy (required)</span>
                                <textarea
                                  value={inspectionItemComments[item.id] ?? ""}
                                  maxLength={2_000}
                                  onChange={(event) => {
                                    const comment = event.currentTarget.value;
                                    setInspectionItemComments((current) => ({ ...current, [item.id]: comment }));
                                  }}
                                  placeholder={`What differs from the manager's baseline in ${item.area}?`}
                                />
                              </label>
                            )}
                            {(inspectionItemFiles[item.id] ?? []).length > 0 && (
                              <small className="tenant-portal-area-photo-count">{inspectionItemFiles[item.id].length} photo(s) attached to this area</small>
                            )}
                          </>
                        ) : areaComments.length === 0 ? (
                          <small className="tenant-portal-no-comment">No tenant comment added.</small>
                        ) : null}
                      </article>
                    );
                  }) : (
                    <div className="tenant-portal-empty">
                      <ClipboardCheck size={18} />
                      <strong>No room findings were recorded</strong>
                    </div>
                  )}
                </section>
                {activeInspection.media.length > 0 && (
                  <section className="tenant-portal-report-photos">
                    <h3>Report Photos</h3>
                    <div className="tenant-portal-attachment-list">
                      {activeInspection.media.map((item) => (
                        <button type="button" key={item.id} onClick={() => void previewInspectionPhoto(item.fileId, item.file.fileName)}>
                          <Paperclip size={13} />{item.caption || item.file.fileName}
                        </button>
                      ))}
                    </div>
                  </section>
                )}
                <section className="tenant-portal-inspection-remarks">
                  <h3>Overall Remarks</h3>
                  {activeInspection.tenantComments.filter((comment) => !comment.inspectionItem).map((comment) => (
                    <article className={`tenant-portal-area-response${comment.isDispute ? " is-dispute" : ""}`} key={comment.id}>
                      <span>{comment.isDispute ? "Your flagged discrepancy" : "Your comment"} · {dateLabel(comment.createdAt)}</span>
                      <p>{comment.comment}</p>
                      {comment.resolutionNote && <small><strong>Manager response:</strong> {comment.resolutionNote}</small>}
                      {comment.media.map((photo) => (
                        <button type="button" key={photo.id} onClick={() => void previewInspectionPhoto(photo.fileId, photo.file.fileName)}>
                          <Paperclip size={12} />{photo.file.fileName}
                        </button>
                      ))}
                    </article>
                  ))}
                  {inspectionCanRespond(activeInspection) ? (
                    <>
                      <label>
                        <span>Optional overall remarks</span>
                        <textarea
                          value={inspectionRemarks}
                          maxLength={2_000}
                          onChange={(event) => setInspectionRemarks(event.currentTarget.value)}
                          placeholder="Add an overall comment for the property manager (optional)..."
                        />
                      </label>
                      <label className="tenant-portal-upload">
                        <Paperclip size={16} />
                        <span>{inspectionFiles.length ? `${inspectionFiles.length} photo(s) selected` : "Attach supporting photos (up to 6, optional)"}</span>
                        <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(event) => setInspectionFiles(Array.from(event.currentTarget.files ?? []).slice(0, 6))} />
                      </label>
                    </>
                  ) : activeInspection.tenantComments.every((comment) => comment.inspectionItem) ? (
                    <p className="tenant-portal-no-comment">No overall remarks were added.</p>
                  ) : null}
                </section>
                <section className="tenant-portal-inspection-approval">
                  <h3>Approval Status</h3>
                  <div>
                    <article className={activeInspection.inspectedAt ? "is-approved" : "is-pending"}>
                      <span>Manager Approval</span>
                      <strong>{activeInspection.inspectedAt
                        ? `Approved by ${activeInspection.reviewedBy?.name || activeInspection.inspector?.name || activeInspection.inspectorName || "Property Manager"} · ${dateTimeLabel(activeInspection.reviewedAt || activeInspection.inspectedAt)}`
                        : "Pending submission"}</strong>
                    </article>
                    <article className={activeInspection.tenantAcknowledgedAt ? "is-approved" : "is-pending"}>
                      <span>Tenant Approval</span>
                      <strong>{activeInspection.tenantAcknowledgedAt
                        ? `Approved by ${data.tenant.name} · ${dateTimeLabel(activeInspection.tenantAcknowledgedAt)}`
                        : "Waiting for tenant"}</strong>
                    </article>
                  </div>
                </section>
                {activeInspection.tenantAcknowledgedAt ? (
                  <div className="tenant-portal-signed-note">
                    <CheckCircle2 size={16} />
                    <span>Approved by {data.tenant.name} on {dateTimeLabel(activeInspection.tenantAcknowledgedAt)}.</span>
                  </div>
                ) : activeInspection.status === "DISPUTED" ? (
                  <div className="tenant-portal-info-note">
                    <Info size={15} /><span>Your flagged items are with the property manager. You can approve the updated baseline after they respond.</span>
                  </div>
                ) : null}
              </div>
              <footer className="tenant-portal-drawer-footer tenant-portal-inspection-footer">
                <button type="button" className="tenant-portal-secondary" onClick={() => setDrawer(null)}>
                  {activeInspection.tenantAcknowledgedAt ? "Close Report" : "Cancel"}
                </button>
                {activeInspection.tenantAcknowledgedAt && (
                  <button type="button" className="tenant-portal-inspection-primary" onClick={() => window.print()}><Printer size={14} /> Print / Export PDF</button>
                )}
                {inspectionCanRespond(activeInspection) && (
                  <>
                    <button
                      type="button"
                      className="tenant-portal-inspection-primary"
                      disabled={busy || Object.entries(inspectionItemStatuses).some(([itemId, status]) =>
                        status === "FLAGGED" && !inspectionItemComments[itemId]?.trim(),
                      )}
                      onClick={() => void submitInspectionResponse(Object.values(inspectionItemStatuses).includes("FLAGGED") ? "FLAG_DISCREPANCY" : "APPROVE")}
                    >
                      {busy
                        ? "Submitting…"
                        : (() => {
                          const flagged = Object.values(inspectionItemStatuses).filter((status) => status === "FLAGGED").length;
                          return flagged ? `Submit Flagged Items (${flagged})` : "Approve Inspection";
                        })()}
                    </button>
                  </>
                )}
              </footer>
            </section>
          )}

          {drawer === "contact" && (
            <section className="tenant-portal-drawer" role="dialog" aria-modal="true" aria-labelledby="tenant-contact-title">
              <header className="tenant-portal-drawer-header">
                <div><h2 id="tenant-contact-title">Contact Property Manager</h2><p>{manager?.name ?? "Property manager"} · {tenancy.property.name}</p></div>
                <button type="button" className="tenant-portal-close" aria-label="Close contact form" onClick={() => setDrawer(null)}><X size={17} /></button>
              </header>
              <form className="tenant-portal-drawer-form" onSubmit={(event) => void sendManagerMessage(event)}>
                <label>Subject<input name="subject" required maxLength={160} placeholder="What can your manager help with?" /></label>
                <label>Message<textarea name="message" rows={5} required minLength={5} maxLength={5000} placeholder="Write your message…" /></label>
                <div className="tenant-portal-form-actions"><button type="button" className="tenant-portal-secondary" onClick={() => setDrawer(null)}>Cancel</button><button type="submit" className="tenant-portal-primary" disabled={busy}>{busy ? "Sending…" : "Send Message"}</button></div>
              </form>
            </section>
          )}
        </div>
      )}

      {leaseOpen && (
        <div className="tenant-portal-modal-backdrop" onMouseDown={(event) => { if (event.currentTarget === event.target) setLeaseOpen(false); }}>
          <section className="tenant-portal-lease-modal" role="dialog" aria-modal="true" aria-labelledby="tenant-lease-title">
            <header><span><FileText size={16} />Lease Agreement</span><button type="button" aria-label="Close lease" onClick={() => setLeaseOpen(false)}><X size={17} /></button></header>
            <div className="tenant-portal-lease-body">
              {lease ? (
                <>
                  <div className="tenant-portal-lease-document">
                    <div className="tenant-portal-lease-heading"><div><h2 id="tenant-lease-title">Lease Summary</h2><p>{tenancy.property.name} · {tenancy.unit?.unitNumber ?? tenancy.rentalSpaceLabel ?? "Rental space"}</p></div><span>{statusLabel(lease.status)}</span></div>
                    <dl>
                      <div><dt>Tenant</dt><dd>{data.tenant.name}</dd></div>
                      <div><dt>Property</dt><dd>{tenancy.property.address}</dd></div>
                      <div><dt>Lease term</dt><dd>{dateLabel(lease.startDate)} – {dateLabel(lease.endDate)}</dd></div>
                      <div><dt>Monthly rent</dt><dd>{amount(lease.rentAmount, currency)}</dd></div>
                      <div><dt>Rent due</dt><dd>Day {leaseActivationDay(lease.startDate) ?? "—"} of each month</dd></div>
                      <div><dt>Security deposit held</dt><dd>{amount(tenancy.deposit?.heldBalance ?? "0", currency)}</dd></div>
                    </dl>
                    {lease.terms !== null && lease.terms !== undefined && <section><h3>Lease terms</h3><pre>{JSON.stringify(lease.terms, null, 2)}</pre></section>}
                  </div>
                  <div className="tenant-portal-lease-files">
                    <h3>Lease documents</h3>
                    {lease.documents.length ? lease.documents.map((document) => (
                      <button key={document.id} type="button" onClick={() => void downloadFile(document.file.id)}><FileText size={15} /><span>{document.file.fileName}<small>Version {document.version}</small></span><ArrowUpRight size={14} /></button>
                    )) : <p>No lease document has been uploaded.</p>}
                  </div>
                </>
              ) : <div className="tenant-portal-empty"><FileText size={20} /><strong>No lease is available</strong><span>Contact your property manager for a copy.</span></div>}
            </div>
            <footer><button type="button" className="tenant-portal-secondary" onClick={() => setLeaseOpen(false)}>Close</button></footer>
          </section>
        </div>
      )}

      {settingsOpen && (
        <div className="tenant-portal-settings-backdrop" onMouseDown={(event) => { if (event.currentTarget === event.target) setSettingsOpen(false); }}>
          <section className="tenant-portal-settings-dialog" role="dialog" aria-modal="true" aria-labelledby="tenant-settings-title">
            <header>
              <div><span>ACCOUNT SETTINGS</span><h2 id="tenant-settings-title">Your account</h2></div>
              <button type="button" aria-label="Close account settings" onClick={() => setSettingsOpen(false)}><X size={18} /></button>
            </header>
            <nav aria-label="Account settings">
              <button type="button" className={settingsTab === "profile" ? "is-active" : ""} onClick={() => { setSettingsTab("profile"); setSettingsError(""); setSettingsSuccess(""); }}>
                <UserRound size={15} /> Profile
              </button>
              <button type="button" className={settingsTab === "security" ? "is-active" : ""} onClick={() => { setSettingsTab("security"); setSettingsError(""); setSettingsSuccess(""); }}>
                <LockKeyhole size={15} /> Password
              </button>
            </nav>
            {settingsError && <p className="tenant-portal-settings-message is-error" role="alert">{settingsError}</p>}
            {settingsSuccess && <p className="tenant-portal-settings-message is-success" role="status">{settingsSuccess}</p>}
            {settingsTab === "profile" ? (
              <form className="tenant-portal-settings-form" onSubmit={(event) => void saveProfile(event)}>
                <div className="tenant-portal-settings-photo">
                  <span>
                    {(profilePhotoPreview || profilePhotoUrl)
                      ? <img src={profilePhotoPreview || profilePhotoUrl} alt="Profile preview" />
                      : data.tenant.name.split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase()}
                  </span>
                  <label>
                    <Camera size={14} /> Add profile photo
                    <input type="file" accept="image/jpeg,image/png,image/webp" onChange={selectProfilePhoto} />
                  </label>
                  <small>JPG, PNG or WebP · Max 5 MB</small>
                </div>
                <label>Full name<input required minLength={2} maxLength={160} value={profileForm.name} onChange={(event) => setProfileForm((current) => ({ ...current, name: event.target.value }))} /></label>
                <label>Email address<input required type="email" maxLength={320} value={profileForm.email} onChange={(event) => setProfileForm((current) => ({ ...current, email: event.target.value }))} /></label>
                <label>Phone number<input type="tel" maxLength={32} value={profileForm.phone} onChange={(event) => setProfileForm((current) => ({ ...current, phone: event.target.value }))} /></label>
                <footer><button type="button" className="tenant-portal-secondary" onClick={() => setSettingsOpen(false)}>Close</button><button type="submit" className="tenant-portal-primary" disabled={busy}>{busy ? "Saving…" : "Save profile"}</button></footer>
              </form>
            ) : (
              <form className="tenant-portal-settings-form" onSubmit={(event) => void savePassword(event)}>
                <p className="tenant-portal-settings-hint">Choose a new password with at least 12 characters. Your current session will remain active.</p>
                <label>Current password<input required type="password" autoComplete="current-password" value={passwordForm.currentPassword} onChange={(event) => setPasswordForm((current) => ({ ...current, currentPassword: event.target.value }))} /></label>
                <label>New password<input required type="password" minLength={12} maxLength={128} autoComplete="new-password" value={passwordForm.newPassword} onChange={(event) => setPasswordForm((current) => ({ ...current, newPassword: event.target.value }))} /></label>
                <label>Confirm new password<input required type="password" minLength={12} maxLength={128} autoComplete="new-password" value={passwordForm.confirmPassword} onChange={(event) => setPasswordForm((current) => ({ ...current, confirmPassword: event.target.value }))} /></label>
                <footer><button type="button" className="tenant-portal-secondary" onClick={() => setSettingsOpen(false)}>Close</button><button type="submit" className="tenant-portal-primary" disabled={busy}>{busy ? "Updating…" : "Update password"}</button></footer>
              </form>
            )}
          </section>
        </div>
      )}
      {photoPreview && (
        <div className="maintenance-photo-preview-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setPhotoPreview(null);
        }}>
          <div className="maintenance-photo-preview tenant-portal-inspection-photo-preview" role="dialog" aria-modal="true" aria-label={`Inspection photo preview: ${photoPreview.fileName}`}>
            <button type="button" aria-label="Close photo preview" onClick={() => setPhotoPreview(null)}><X size={18} /></button>
            <img src={photoPreview.url} alt={photoPreview.fileName} />
          </div>
        </div>
      )}
    </div>
  );
}
