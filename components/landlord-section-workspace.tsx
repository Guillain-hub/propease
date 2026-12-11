"use client";

import { useRouter } from "next/navigation";
import { dashboardEndpointLabel, reportDashboardPerformance } from "@/components/dashboard-performance";
import { FormEvent, Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  ArrowDownToLine,
  Bath,
  Banknote,
  BellRing,
  BedDouble,
  Building2,
  CalendarDays,
  Check,
  ClipboardCheck,
  CircleDollarSign,
  CircleAlert,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Droplets,
  Eye,
  EyeOff,
  FileText,
  Home,
  Info,
  Landmark,
  KeyRound,
  LoaderCircle,
  MapPin,
  Ruler,
  SlidersHorizontal,
  Pencil,
  Phone,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings,
  Sparkles,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
  UserRound,
  Users,
  X,
  Wrench,
  Zap,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  defaultLeaseAgreementValues,
  getLeaseAgreementStageIssues,
  LeaseAgreementFields,
  leaseAgreementValuesFromSnapshot,
  serializeLeaseAgreementValues,
} from "./lease-agreement-fields";
import type { LeaseAgreementDocumentData } from "./lease-agreement-document";
import { LeaseAgreementDocumentReader } from "./lease-agreement-document-reader";
import type { LeaseAgreementFormValues } from "./lease-agreement-fields";
import { MaintenanceWorkspace } from "@/components/maintenance-workspace";
import { SettingsPage } from "@/components/settings-page";
import type { CreateMaintenanceInput } from "@/components/maintenance-workspace";
import { UnitInspectionsWorkspace } from "@/components/unit-inspections-workspace";
import { leaseActivationDay, nextMonthlyPaymentDate } from "@/utils/rent-payment-date";

type SectionName =
  | "Properties"
  | "Units"
  | "Tenants"
  | "Leases"
  | "Inspections"
  | "Rent & Deposits"
  | "Expenses"
  | "Utilities"
  | "Maintenance"
  | "Notices"
  | "Reports"
  | "Team"
  | "Subscription"
  | "Settings";
type PortfolioRentStatus =
  | "PAID"
  | "PARTIAL"
  | "UNPAID"
  | "OVERDUE"
  | "NOT_DUE"
  | "DUE_TODAY"
  | "NOT_CHARGED"
  | "NO_TENANTS";
type PortfolioRow = {
  property: ValueRecord;
  propertyId: string;
  leases: ValueRecord[];
  activeLeaseCount: number;
  pendingLeaseCount: number;
  inspectionRows: ValueRecord[];
  scheduledInspectionCount: number;
  completedInspectionCount: number;
  utilityBillCount: number;
  rentStatus: PortfolioRentStatus;
  rentStatusDetail: string | null;
  missingLeaseTenancies: number;
  units: number;
  occupied: number;
  vacant: number;
  occupancy: number;
  tenants: number;
  expected: bigint;
  collected: bigint;
  outstanding: bigint;
  arrears: bigint;
  expenses: bigint;
  overdue: number;
  openMaintenance: number;
  expiredLeases: number;
  expiringLeases: number;
  missingInspections: number;
  attentionItems: PropertyAttentionItem[];
  actionItems: PropertyAttentionItem[];
};
type PropertyQuickFilter = "all" | "outstanding" | "vacant" | "expiring";
type ClientPortfolioSummary = {
  owner: ValueRecord;
  properties: PortfolioRow[];
  units: number;
  occupied: number;
  outstanding: bigint;
  paymentStatus:
    | "UP_TO_DATE"
    | "PAYMENT_DUE"
    | "OVERDUE"
    | "NOT_CHARGED"
    | "NO_ACTIVE_TENANTS"
    | "NO_PROPERTIES";
};
type RentMode = "charges" | "payments" | "deposits";
type PropertyActionTab =
  | "overview"
  | "activity"
  | "ledger"
  | "leases"
  | "payments"
  | "inspections"
  | "maintenance"
  | "notifications";
type PropertyWorkspaceTab = Exclude<PropertyActionTab, "ledger">;
function propertyTabForAttentionSection(section: string): PropertyWorkspaceTab {
  switch (section) {
    case "Leases":
      return "leases";
    case "Maintenance":
      return "maintenance";
    case "Inspections":
      return "inspections";
    case "Rent & Deposits":
      return "payments";
    default:
      return "overview";
  }
}
function attentionSummary(items: PropertyAttentionItem[]): string {
  if (!items.length) return "";
  // Lead with the most urgent item (overdue rent, etc.) rather than whichever came first.
  const lead = items.find((item) => item.tone === "urgent") ?? items[0];
  return items.length > 1 ? `${lead.title} +${items.length - 1} more` : lead.title;
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

type PropertyAttentionItem = {
  id: string;
  title: string;
  detail: string;
  section: string;
  unitId?: string;
  paymentReportId?: string;
  tone?: "urgent";
};
type PropertyActivityItem = {
  id: string;
  kind: "inspection" | "lease" | "maintenance" | "payment";
  title: string;
  detail: string;
  status?: string;
  timestamp: string;
};
type UnitLedgerDetails = {
  unit: ValueRecord;
  unitId: string;
  tenancy: ValueRecord | null;
  activeTenancy: ValueRecord | null;
  upcomingTenancy: ValueRecord | null;
  occupied: boolean;
  vacant: boolean;
  tenantName: string;
  tenantProfilePhotoFileId: string;
  tenantPhone: string;
  leaseStatus: string;
  leaseEndDate: string;
  expiring: boolean;
  rentAmount: bigint;
  balance: bigint;
  priorArrears: bigint;
  rentStatus: PortfolioRentStatus;
  rentStatusDetail: string | null;
  depositHeld: bigint;
  depositRequired: bigint;
  openMaintenance: ValueRecord[];
};
type PropertyActionState =
  | { type: "add-unit"; propertyId: string }
  | {
      type: "manage-property";
      propertyId: string;
      unitId?: string;
      initialTab?: PropertyWorkspaceTab;
    }
  | { type: "assign"; propertyId: string; unitId?: string }
  | {
      type: "rent";
      propertyId: string;
      unitId: string;
      paymentReportId?: string;
      rerecordPaymentId?: string;
    }
  | {
      type: "manage";
      propertyId: string;
      unitId: string;
      initialTab?: PropertyActionTab;
    };
const propertyActionFromSearch = (search: string): PropertyActionState | null => {
  const params = new URLSearchParams(search);
  const type = params.get("propertyAction");
  const propertyId = params.get("propertyId");
  const unitId = params.get("unitId");
  const tab = params.get("tab");
  const paymentReportId = params.get("paymentReportId") ?? undefined;
  const rerecordPaymentId = params.get("rerecordPaymentId") ?? undefined;
  if (!propertyId) return null;

  if (type === "add-unit") return { type, propertyId };
  if (type === "manage-property" || type === "manage") {
    const validTabs: PropertyActionTab[] = [
      "overview",
      "activity",
      "leases",
      "payments",
      "inspections",
      "maintenance",
      "notifications",
    ];
    const requestedTab = tab === "repairs" ? "maintenance" : tab;
    const initialTab = validTabs.includes(requestedTab as PropertyActionTab)
      ? (requestedTab as PropertyWorkspaceTab)
      : "overview";
    return {
      type: "manage-property",
      propertyId,
      ...(unitId ? { unitId } : {}),
      ...(tab ? { initialTab } : {}),
    };
  }
  if (type === "assign") {
    return { type, propertyId, ...(unitId ? { unitId } : {}) };
  }
  if (type === "rent") {
    return unitId
      ? {
          type,
          propertyId,
          unitId,
          ...(paymentReportId ? { paymentReportId } : {}),
          ...(rerecordPaymentId ? { rerecordPaymentId } : {}),
        }
      : null;
  }
  return null;
};
const propertyActionRouteKey = (action: PropertyActionState | null) =>
  action ? JSON.stringify(action) : "";

type ValueRecord = Record<string, unknown>;
type Choice = { value: string; label: string };
type Field = {
  name: string;
  label: string;
  type?: "date" | "datetime-local" | "number" | "email" | "textarea" | "multi" | "image" | "section";
  step?: string;
  min?: string;
  max?: string;
  required?: boolean;
  disabled?: boolean;
  options?: Choice[];
  placeholder?: string;
};
const propertyUnitFormKey = (unitId: string, field: string) =>
  `property-unit:${unitId}:${field}`;
type ApiError = { message?: string | string[] };
type SectionIcon = LucideIcon;
type TextRequest = {
  title: string;
  description: string;
  label: string;
  initialValue?: string;
  type?: "text" | "date" | "number";
  required?: boolean;
  multiline?: boolean;
};

const sectionIcons: Record<SectionName, SectionIcon> = {
  Properties: Building2,
  Units: KeyRound,
  Tenants: Users,
  Leases: FileText,
  Inspections: ClipboardCheck,
  "Rent & Deposits": CircleDollarSign,
  Expenses: Receipt,
  Utilities: Droplets,
  Maintenance: Wrench,
  Notices: FileText,
  Reports: FileText,
  Team: Users,
  Subscription: CircleDollarSign,
  Settings: FileText,
};

const apiBaseUrl = (
  process.env.NEXT_PUBLIC_API_URL ?? "/api/v1"
).replace(/\/+$/, "");
let refreshInFlight: Promise<boolean> | null = null;
const inFlightGetRequests = new Map<string, Promise<unknown>>();

function refreshSession(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = fetch(`${apiBaseUrl}/auth/refresh`, {
      method: "POST",
      credentials: "include",
    })
      .then((response) => response.ok)
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

function record(value: unknown): ValueRecord {
  return value !== null && typeof value === "object"
    ? (value as ValueRecord)
    : {};
}

function stringValue(value: unknown, fallback = "—"): string {
  if (typeof value === "string" && value.length > 0) return value;
  if (typeof value === "number") return String(value);
  return fallback;
}

function restoreStringFields<T extends Record<string, string>>(
  current: T,
  saved: ValueRecord,
): T {
  const restored = { ...current };
  for (const [key, value] of Object.entries(saved)) {
    if (Object.prototype.hasOwnProperty.call(current, key) && typeof value === "string") {
      Object.assign(restored, { [key]: value });
    }
  }
  return restored;
}

function leaseStatusLabel(status: string): string {
  if (status === "PENDING_TENANT_REVIEW") return "Awaiting tenant response";
  if (status === "CHANGES_REQUESTED") return "Changes requested";
  const words = status.replaceAll("_", " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function leaseActivityTitle(status: string): string {
  const titles: Record<string, string> = {
    ACTIVE: "Lease activated",
    TENANT_ACCEPTED: "Lease accepted by tenant",
    TENANT_DECLINED: "Lease declined by tenant",
    PENDING_TENANT_REVIEW: "Lease sent to tenant",
    CHANGES_REQUESTED: "Tenant requested lease changes",
    EXPIRED: "Lease expired",
    TERMINATED: "Lease terminated",
    DRAFT: "Lease drafted",
  };
  return titles[status] ?? `Lease ${leaseStatusLabel(status).toLowerCase()}`;
}

function nested(value: unknown, ...keys: string[]): unknown {
  return keys.reduce<unknown>((current, key) => record(current)[key], value);
}

function rowsFor(data: ValueRecord, key: string, collection?: string): ValueRecord[] {
  const value = collection ? record(data[key])[collection] : data[key];
  return Array.isArray(value) ? value.map(record) : [];
}

function recordSearchValues(value: unknown, key = ""): string[] {
  if (/(^id$|Id$)/i.test(key)) return [];
  if (typeof value === "string" || typeof value === "number") {
    return [String(value)];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => recordSearchValues(item));
  }
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([childKey, childValue]) =>
      recordSearchValues(childValue, childKey),
    );
  }
  return [];
}

function relatedProperty(row: ValueRecord): ValueRecord {
  return record(
    nested(row, "property") ??
      nested(row, "unit", "property") ??
      nested(row, "tenancy", "unit", "property"),
  );
}

function amountMinorUnits(value: unknown): bigint {
  const text = typeof value === "bigint" ? null : String(value ?? "0").trim();
  if (typeof value === "bigint") return value;
  const match = /^(-?)(\d+)(?:\.(\d{0,2}))?$/.exec(text ?? "");
  if (!match) throw new Error("A monetary amount from the API is invalid.");
  const minor = BigInt(match[2]) * BigInt(100) + BigInt((match[3] ?? "").padEnd(2, "0") || "0");
  return match[1] === "-" ? -minor : minor;
}

function tryAmountMinorUnits(value: string): bigint | null {
  if (!/^-?\d+(?:\.\d{0,2})?$/.test(value.trim())) return null;
  return amountMinorUnits(value);
}

function minorUnitsInput(value: bigint, currency: string): string {
  if (currency === "RWF" && value % BigInt(100) === BigInt(0)) return (value / BigInt(100)).toString();
  const negative = value < BigInt(0);
  const absolute = negative ? -value : value;
  const whole = absolute / BigInt(100);
  const fraction = String(absolute % BigInt(100)).padStart(2, "0");
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}

function formatAmount(value: unknown, currency: string): string {
  const amount = amountMinorUnits(value);
  const negative = amount < BigInt(0);
  const absolute = negative ? -amount : amount;
  const whole = new Intl.NumberFormat("en").format(absolute / BigInt(100));
  const remainder = absolute % BigInt(100);
  const fraction = remainder === BigInt(0)
    ? ""
    : `.${String(remainder).padStart(2, "0").replace(/0+$/, "")}`;
  const formatted = `${negative ? "-" : ""}${whole}${fraction}`;
  return currency === "RWF" ? `RWF ${formatted}` : `${formatted} ${currency}`;
}

function propertyIdFrom(row: ValueRecord): string {
  return stringValue(
    nested(row, "property", "id") ??
      row.propertyId ??
      nested(row, "unit", "property", "id") ??
      nested(row, "tenancy", "property", "id") ??
      nested(row, "tenancy", "propertyId") ??
      nested(row, "tenancy", "unit", "property", "id"),
    "",
  );
}

function propertyScopedData(
  section: SectionName,
  data: ValueRecord,
  propertyId?: string,
  unitId?: string,
): ValueRecord {
  if (!propertyId) return data;

  const scoped: ValueRecord = { ...data };
  const propertyRows = rowsFor(data, "properties").filter((row) => row.id === propertyId);
  const unitRows = rowsFor(data, "units").filter(
    (row) =>
      propertyIdFrom(row) === propertyId &&
      (!unitId || stringValue(row.id, "") === unitId),
  );
  const unitIds = new Set(unitRows.map((row) => stringValue(row.id, "")));
  const tenancyRows = rowsFor(data, "tenancies").filter(
    (row) =>
      propertyIdFrom(row) === propertyId &&
      (!unitId || unitIds.has(stringValue(nested(row, "unit", "id"), ""))),
  );
  const tenancyIds = new Set(tenancyRows.map((row) => stringValue(row.id, "")));
  const tenantIds = new Set(
    tenancyRows.map((row) => stringValue(nested(row, "tenant", "id"), "")),
  );

  if (Array.isArray(data.properties)) scoped.properties = propertyRows;
  if (Array.isArray(data.units)) scoped.units = unitRows;
  if (Array.isArray(data.tenancies)) scoped.tenancies = tenancyRows;
  if (Array.isArray(data.tenants)) {
    scoped.tenants = rowsFor(data, "tenants").filter(
      (row) =>
        tenantIds.has(stringValue(row.id, "")) ||
        (!unitId && rowsFor(row, "tenancies").length === 0),
    );
  }
  if (Array.isArray(data.leases)) {
    scoped.leases = rowsFor(data, "leases").filter((row) =>
      tenancyIds.has(stringValue(nested(row, "tenancy", "id"), "")),
    );
  }
  if (Array.isArray(data.inspections)) {
    scoped.inspections = rowsFor(data, "inspections").filter((row) =>
      unitIds.has(stringValue(nested(row, "unit", "id"), "")),
    );
  }
  if (Array.isArray(data.charges)) {
    scoped.charges = rowsFor(data, "charges").filter((row) =>
      tenancyIds.has(stringValue(nested(row, "tenancy", "id"), "")),
    );
  }
  if (Array.isArray(data.deposits)) {
    scoped.deposits = rowsFor(data, "deposits").filter((row) =>
      tenancyIds.has(stringValue(nested(row, "tenancy", "id"), "")),
    );
  }
  if (Array.isArray(data.payments)) {
    scoped.payments = rowsFor(data, "payments").filter((row) =>
      rowsFor(row, "allocations").some(
        (allocation) =>
          unitId
            ? stringValue(nested(allocation, "rentCharge", "tenancy", "unit", "id"), "") === unitId
            : stringValue(
                nested(allocation, "rentCharge", "tenancy", "unit", "propertyId"),
                "",
              ) === propertyId,
      ),
    );
  }
  if (Array.isArray(data.expenses)) {
    scoped.expenses = rowsFor(data, "expenses").filter(
      (row) =>
        propertyIdFrom(row) === propertyId &&
        (!unitId ||
          !nested(row, "unit", "id") ||
          stringValue(nested(row, "unit", "id"), "") === unitId),
    );
  }
  if (Array.isArray(data.utilityBills)) {
    scoped.utilityBills = rowsFor(data, "utilityBills").filter(
      (row) =>
        propertyIdFrom(row) === propertyId &&
        (!unitId ||
          !rowsFor(row, "allocations").length ||
          rowsFor(row, "allocations").some(
            (allocation) => stringValue(nested(allocation, "unit", "id"), "") === unitId,
          )),
    );
  }
  if (Array.isArray(data.requests)) {
    scoped.requests = rowsFor(data, "requests").filter((row) =>
      unitIds.has(stringValue(nested(row, "unit", "id"), "")),
    );
  }
  if (Array.isArray(data.notices)) {
    scoped.notices = rowsFor(data, "notices").filter((row) =>
      tenancyIds.has(stringValue(nested(row, "tenancy", "id"), "")),
    );
  }

  return scoped;
}

function dateLabel(value: unknown): string {
  if (typeof value !== "string" || !value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? value
    : new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(parsed);
}

function auditActionLabel(value: unknown): string {
  const action = stringValue(value, "Activity");
  const knownLabels: Record<string, string> = {
    "account.profile_updated": "Profile updated",
    "account.password_updated": "Password updated",
    "organisation.settings_updated": "Organisation settings updated",
    "organisation.landlord_profile_updated": "Landlord profile updated",
  };
  return knownLabels[action] ??
    action.replace(/[._-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function isSettingsSection(section: SectionName): boolean {
  return section === "Settings";
}

type SettingsView = "profile" | "account" | "payment" | "audit";
type SettingsEditCard = "profile" | "security" | "payment" | "owner";
type SettingsPaymentMode = "owner" | "management";

const settingsNavigationGroups = [
  {
    title: "Personal",
    items: [
      { id: "profile", label: "Profile", keywords: "name email phone identity", icon: UserRound },
      { id: "account", label: "Account", keywords: "name password credentials", icon: Settings },
    ],
  },
  {
    title: "Workspace",
    items: [
      { id: "payment", label: "Payment", keywords: "rent bank account landlord", icon: CircleDollarSign },
      { id: "audit", label: "Audit log", keywords: "activity history events", icon: Activity },
    ],
  },
] as const;

const settingsAuditCategories = [
  "Property & Units",
  "Team & Invitations",
  "Documents",
  "Billing & Rent",
  "Inspections",
  "Maintenance",
  "Workspace",
] as const;

function settingsAuditCategory(log: ValueRecord): (typeof settingsAuditCategories)[number] {
  const action = stringValue(log.action, "").toLowerCase();
  const entity = stringValue(log.entityType, "").toLowerCase();
  const value = `${action} ${entity}`;
  if (/team|invitation|member/.test(value)) return "Team & Invitations";
  if (/document|lease_agreement|snapshot/.test(value)) return "Documents";
  if (/payment|rent|charge|subscription|invoice|expense|deposit|billing/.test(value)) {
    return "Billing & Rent";
  }
  if (/inspection/.test(value)) return "Inspections";
  if (/maintenance|repair|request/.test(value)) return "Maintenance";
  if (/property|unit|owner/.test(value)) return "Property & Units";
  return "Workspace";
}

type LeaseWizardValues = {
  startDate: string;
  endDate: string;
  rentAmount: string;
  depositAmount: string;
  dueDay: string;
  paymentFrequency: string;
};

type SavedLandlordProfile = {
  landlordLegalName: string;
  landlordId: string;
  landlordIdPlace: string;
  landlordTel: string;
  landlordApprovalEmail: string;
  landlordPaymentMethod: string;
  landlordBankName: string;
  landlordBankAccount: string;
  landlordBankAccountOwner: string;
};

const leaseWizardStageLabels = [
  "Parties & ID",
  "Term, Rent, Banking & Deposit",
  "Utilities & Rules",
  "Notices & Inspection",
];

function validDateInput(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(new Date(`${value}T00:00:00`).getTime());
}

function validLeaseAmount(value: string, currency: string) {
  if (!value) return false;
  const amount = Number(value);
  const step = currency === "RWF" ? 1 : 0.01;
  return Number.isFinite(amount) &&
    amount >= 0 &&
    Math.abs(amount / step - Math.round(amount / step)) < 1e-8;
}

function getLeaseWizardStageIssues(
  stage: number,
  lease: LeaseWizardValues,
  agreement: LeaseAgreementFormValues,
  currency: string,
  managementMode = false,
) {
  const agreementIssues = getLeaseAgreementStageIssues(
    stage,
    agreement,
    managementMode,
  );
  if (stage !== 1) return agreementIssues;
  return [
    ...agreementIssues,
    ...(validDateInput(lease.startDate) ? [] : ["Lease start"]),
    ...(validDateInput(lease.endDate) ? [] : ["Lease end"]),
    ...(validLeaseAmount(lease.rentAmount, agreement.currency || currency) ? [] : ["Monthly rent"]),
    ...(validLeaseAmount(lease.depositAmount, agreement.currency || currency) ? [] : ["Security deposit"]),
    ...(Number.isInteger(Number(lease.dueDay)) && Number(lease.dueDay) >= 1 && Number(lease.dueDay) <= 31
      ? []
      : ["Monthly rent due day"]),
    ...(["MONTHLY", "QUARTERLY", "SEMI_ANNUALLY", "ANNUALLY"].includes(lease.paymentFrequency)
      ? []
      : ["Payment frequency"]),
  ];
}

function dateAfterMonths(value: string, months: number) {
  if (!validDateInput(value)) return "";
  const [year, month, day] = value.split("-").map(Number);
  const monthIndex = month - 1 + months;
  const targetYear = year + Math.floor(monthIndex / 12);
  const targetMonth = monthIndex % 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return `${targetYear}-${String(targetMonth + 1).padStart(2, "0")}-${String(Math.min(day, lastDay)).padStart(2, "0")}`;
}

function dateTimeLabel(value: unknown): string {
  if (typeof value !== "string" || !value) return "Not scheduled";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? "Not scheduled"
    : new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(parsed);
}

function dateTimeLocalInput(value = new Date()): string {
  const local = new Date(value.getTime() - value.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function rentPeriodLabel(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}$/.test(value)) {
    return stringValue(value, "Rent charge");
  }
  const [year, month] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("en", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

function rentPeriodDateRange(value: string): { start: string; end: string } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  return {
    start: `${value}-01`,
    end: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10),
  };
}

function rentDueDateLabel(value: string): string {
  const date = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return value;
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00.000Z`));
}

function portfolioRentStatus(
  charges: ValueRecord[],
  tenancyCount: number,
  today: string,
): { status: PortfolioRentStatus; detail: string | null } {
  const validCharges = charges.filter((charge) => charge.status !== "VOID");
  if (tenancyCount === 0) return { status: "NO_TENANTS", detail: null };
  if (!validCharges.length) return { status: "NOT_CHARGED", detail: null };

  const balance = validCharges.reduce(
    (sum, charge) => sum + amountMinorUnits(charge.balance),
    BigInt(0),
  );
  const paidAmount = validCharges.reduce((sum, charge) => {
    const paid = amountMinorUnits(charge.amount) - amountMinorUnits(charge.balance);
    return sum + (paid > BigInt(0) ? paid : BigInt(0));
  }, BigInt(0));
  const chargedTenancyIds = new Set(
    validCharges.map((charge) => stringValue(nested(charge, "tenancy", "id"), "")),
  );

  if (balance <= BigInt(0)) {
    if (chargedTenancyIds.size < tenancyCount) {
      return {
        status: paidAmount > BigInt(0) ? "PARTIAL" : "NOT_CHARGED",
        detail: null,
      };
    }
    return { status: "PAID", detail: null };
  }

  const outstandingCharges = validCharges.filter(
    (charge) => amountMinorUnits(charge.balance) > BigInt(0),
  );
  const dueDates = outstandingCharges.map((charge) =>
    stringValue(charge.dueDate, "").slice(0, 10),
  );
  if (dueDates.some((dueDate) => /^\d{4}-\d{2}-\d{2}$/.test(dueDate) && dueDate < today)) {
    return { status: "OVERDUE", detail: null };
  }
  if (dueDates.some((dueDate) => dueDate === today)) {
    return { status: "DUE_TODAY", detail: null };
  }

  const nextDueDate = dueDates
    .filter((dueDate) => /^\d{4}-\d{2}-\d{2}$/.test(dueDate) && dueDate > today)
    .sort()[0];
  if (nextDueDate) {
    return {
      status: "NOT_DUE",
      detail: `Next due ${rentDueDateLabel(nextDueDate)}`,
    };
  }
  return {
    status: paidAmount > BigInt(0) ? "PARTIAL" : "UNPAID",
    detail: null,
  };
}

function rentPeriodsBetween(startPeriod: string, endPeriod: string): string[] {
  if (!/^\d{4}-\d{2}$/.test(endPeriod)) return [];
  const first = /^\d{4}-\d{2}$/.test(startPeriod) ? startPeriod : endPeriod;
  const [startYear, startMonth] = first.split("-").map(Number);
  const [endYear, endMonth] = endPeriod.split("-").map(Number);
  let year = startYear;
  let month = startMonth;
  const periods: string[] = [];
  while (year < endYear || (year === endYear && month <= endMonth)) {
    periods.push(`${year}-${String(month).padStart(2, "0")}`);
    month += 1;
    if (month > 12) {
      year += 1;
      month = 1;
    }
  }
  return periods;
}

function unallocatedPaymentAmount(payment: ValueRecord): bigint {
  const allocated = rowsFor(payment, "allocations").reduce(
    (total, allocation) => total + amountMinorUnits(allocation.allocatedAmount),
    BigInt(0),
  );
  const amount = amountMinorUnits(payment.amount);
  return amount > allocated ? amount - allocated : BigInt(0);
}

function apiRequest<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  const key = `${method}:${path}`;
  if (method === "GET") {
    const existing = inFlightGetRequests.get(key);
    if (existing) return existing as Promise<T>;
  }

  const startedAt = performance.now();
  const endpoint = dashboardEndpointLabel(path);
  reportDashboardPerformance("workspace-api-request-start", { method, endpoint });
  const request = (async () => {
    let status: number | undefined;
    const fetchRequest = () =>
      fetch(`${apiBaseUrl}${path}`, {
        ...init,
        credentials: "include",
        headers: {
          ...(init?.body ? { "Content-Type": "application/json" } : {}),
          ...init?.headers,
        },
      });
    try {
      let response = await fetchRequest();
      status = response.status;
      if (response.status === 401 && path !== "/auth/refresh") {
        const refreshed = await refreshSession();
        if (refreshed) {
          response = await fetchRequest();
          status = response.status;
        } else {
          if (typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
            window.location.assign("/login?sessionExpired=1");
          }
          throw new Error("Your session has expired. Please sign in again.");
        }
      }
      if (!response.ok) {
        const body = (await response.json().catch(() => undefined)) as
          | ApiError
          | undefined;
        const message = Array.isArray(body?.message)
          ? body.message.join(". ")
          : body?.message;
        throw new Error(message || `Request failed (${response.status})`);
      }
      const body = (await response.json()) as T;
      reportDashboardPerformance("workspace-api-request-finish", {
        method,
        endpoint,
        status,
        durationMs: Math.round(performance.now() - startedAt),
      });
      return body;
    } catch (requestError) {
      reportDashboardPerformance("workspace-api-request-finish", {
        method,
        endpoint,
        status: status ?? 0,
        failed: true,
        durationMs: Math.round(performance.now() - startedAt),
      });
      throw requestError;
    }
  })();

  if (method === "GET") {
    inFlightGetRequests.set(key, request);
    const clearRequest = () => {
      if (inFlightGetRequests.get(key) === request) {
        inFlightGetRequests.delete(key);
      }
    };
    void request.then(clearRequest, clearRequest);
  }
  return request;
}

function selectOptions(rows: ValueRecord[], label: (row: ValueRecord) => string): Choice[] {
  return rows.flatMap((row) =>
    typeof row.id === "string"
      ? [{ value: row.id, label: label(row) }]
      : [],
  );
}

function tenantOccupancy(row: ValueRecord): {
  status: "current" | "upcoming" | "unassigned";
  label: string;
  propertyId: string;
} {
  const tenancies = rowsFor(row, "tenancies");
  const current = tenancies.find((tenancy) => tenancy.status === "ACTIVE");
  const upcoming = tenancies.find((tenancy) => tenancy.status === "UPCOMING");
  const tenancy = current ?? upcoming;
  const propertyName = stringValue(nested(tenancy, "unit", "property", "name"), "");
  const unitNumber = stringValue(nested(tenancy, "unit", "unitNumber"), "");
  const propertyId = stringValue(nested(tenancy, "unit", "property", "id"), "");

  if (current) {
    return {
      status: "current",
      label: `${propertyName} · ${unitNumber}`,
      propertyId,
    };
  }
  if (upcoming) {
    return {
      status: "upcoming",
      label: `Not yet · ${propertyName} · ${unitNumber}`,
      propertyId,
    };
  }
  return { status: "unassigned", label: "Not yet assigned", propertyId: "" };
}

function uploadFileField(label: string): Field {
  return { name: "file", label };
}

export function LandlordSectionWorkspace({
  section,
  organisationId,
  organisationType,
  currency,
  role,
  userId,
  profileImageUrl: initialProfileImageUrl,
  profileImageError: profileImageLoadError,
  onProfileImageUrlChange,
  onUpdated,
  propertyFilterId,
  unitFilterId,
  initialPropertySearch,
  portfolioPropertyId,
  onPortfolioPropertyChange,
  unitDetailsOnly = false,
  initialPropertyId,
  onPropertyRouteChange,
}: {
  section: SectionName;
  organisationId: string;
  organisationType: "LANDLORD" | "PROPERTY_MANAGEMENT_COMPANY";
  currency: string;
  role: string;
  userId: string;
  profileImageUrl: string | null;
  profileImageError: string | null;
  onProfileImageUrlChange: (url: string | null) => void;
  onUpdated: () => void;
  propertyFilterId?: string;
  unitFilterId?: string;
  initialPropertySearch?: string;
  portfolioPropertyId?: string;
  onPortfolioPropertyChange?: (propertyId: string) => void;
  unitDetailsOnly?: boolean;
  initialPropertyId?: string;
  onPropertyRouteChange?: (propertyId: string | undefined) => void;
}) {
  const router = useRouter();
  const [data, setData] = useState<ValueRecord>({});
  const [form, setForm] = useState<Record<string, string>>({});
  const [accountProfile, setAccountProfile] = useState<ValueRecord>({});
  const [profileImageUrl, setProfileImageUrl] = useState<string | null>(null);
  const [profileImageError, setProfileImageError] = useState<string | null>(null);
  const [profileForm, setProfileForm] = useState({
    name: "",
    email: "",
    phone: "",
    idOrPassportNumber: "",
    idPlaceOfIssue: "",
  });
  const [passwordForm, setPasswordForm] = useState({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });
  const [showSettingsPasswords, setShowSettingsPasswords] = useState(false);
  const [passwordValidationError, setPasswordValidationError] = useState<string | null>(null);

  useEffect(() => {
    setProfileImageUrl(initialProfileImageUrl);
  }, [initialProfileImageUrl]);
  const [auditSearch, setAuditSearch] = useState("");
  const [auditCategory, setAuditCategory] = useState("all");
  const [auditPage, setAuditPage] = useState(1);
  const [settingsView, setSettingsView] = useState<SettingsView>("profile");
  const [settingsSearch, setSettingsSearch] = useState("");
  const [editingSettingsCard, setEditingSettingsCard] =
    useState<SettingsEditCard | null>(null);
  const [settingsPaymentMode, setSettingsPaymentMode] =
    useState<SettingsPaymentMode>(
      organisationType === "PROPERTY_MANAGEMENT_COMPANY" ? "management" : "owner",
    );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [paymentReviewStep, setPaymentReviewStep] = useState<0 | 1>(0);
  const [teamMemberToRemove, setTeamMemberToRemove] = useState<ValueRecord | null>(null);
  const [recordToArchive, setRecordToArchive] = useState<{
    kind: "tenant" | "unit";
    row: ValueRecord;
  } | null>(null);
  const [archivingRecord, setArchivingRecord] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [rentMode, setRentMode] = useState<RentMode>(() =>
    role === "ACCOUNTANT" ? "payments" : "charges",
  );
  const [tenantMode, setTenantMode] = useState<"tenants" | "tenancies">("tenants");
  const [teamDirectoryView, setTeamDirectoryView] = useState<"team" | "tenants">("team");
  const [propertyView, setPropertyView] = useState<"properties" | "owners" | "client-properties">("properties");
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadedDataKeys, setLoadedDataKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const [failedDataKeys, setFailedDataKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const [saving, setSaving] = useState(false);
  const [removingTeamMember, setRemovingTeamMember] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [propertySetupOpen, setPropertySetupOpen] = useState(false);
  const [propertyAction, setPropertyAction] = useState<PropertyActionState | null>(() =>
    initialPropertyId ? { type: "manage-property", propertyId: initialPropertyId } : null,
  );
  const propertyActionRouteReady = useRef(false);
  const propertyActionRouteKeyRef = useRef("");
  const [paymentReconciliationSelection, setPaymentReconciliationSelection] =
    useState<ValueRecord | null>(null);
  const [attentionReadState, setAttentionReadState] = useState<{
    key: string;
    ids: Set<string>;
  }>({ key: "", ids: new Set() });
  const [attentionReadError, setAttentionReadError] = useState<string | null>(null);
  const [tenantLeaseOnboardingOpen, setTenantLeaseOnboardingOpen] = useState(false);
  const [tenantLeaseOnboardingUnitId, setTenantLeaseOnboardingUnitId] = useState<string | null>(null);
  const [tenantLeaseAssignmentTenant, setTenantLeaseAssignmentTenant] = useState<ValueRecord | null>(null);
  const [leaseCreationOpen, setLeaseCreationOpen] = useState(false);
  const [leaseResendSelection, setLeaseResendSelection] = useState<ValueRecord | null>(null);
  const [leaseRequestSelection, setLeaseRequestSelection] = useState<ValueRecord | null>(null);
  const [leaseAmendmentSelection, setLeaseAmendmentSelection] = useState<ValueRecord | null>(null);
  const [createdTenants, setCreatedTenants] = useState<ValueRecord[]>([]);
  const [propertySearch, setPropertySearch] = useState(initialPropertySearch ?? "");
  const [propertyTypeFilter, setPropertyTypeFilter] = useState("all");
  const [occupancyFilter, setOccupancyFilter] = useState("all");
  const [propertyStatusFilter, setPropertyStatusFilter] = useState("all");
  const [propertyQuickFilter, setPropertyQuickFilter] =
    useState<PropertyQuickFilter>("all");
  const [expandedPropertyIds, setExpandedPropertyIds] = useState<
    Record<string, boolean>
  >({});
  const [rentPeriod, setRentPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [expensePeriod, setExpensePeriod] = useState(new Date().toISOString().slice(0, 7));
  const [propertyPage, setPropertyPage] = useState(1);
  const [showAdditionalFilters, setShowAdditionalFilters] = useState(false);
  const formDialogRef = useRef<HTMLDivElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const savingRef = useRef(saving);
  savingRef.current = saving;
  const loadedDataKeyRef = useRef<string | null>(null);
  const loggedProgressMilestonesRef = useRef(new Set<string>());
  const [textRequest, setTextRequest] = useState<TextRequest | null>(null);
  const textRequestResolver = useRef<((value: string | null) => void) | null>(null);
  const reportProgressMilestone = useCallback((
    event: string,
    details: Record<string, string | number | boolean> = {},
  ) => {
    const milestoneKey = [
      section,
      propertyFilterId ?? "",
      unitFilterId ?? "",
      refreshKey,
      event,
    ].join(":");
    if (loggedProgressMilestonesRef.current.has(milestoneKey)) return;
    loggedProgressMilestonesRef.current.add(milestoneKey);
    reportDashboardPerformance(event, { section, ...details });
  }, [section, propertyFilterId, unitFilterId, refreshKey]);

  useEffect(() => {
    if (!propertyActionRouteReady.current) return;
    const nextKey = propertyActionRouteKey(propertyAction);
    if (nextKey === propertyActionRouteKeyRef.current) return;

    const url = new URL(window.location.href);
    if (propertyAction?.type === "manage-property" && !propertyAction.unitId) {
      const propertyPath = `/dashboard/properties/${encodeURIComponent(propertyAction.propertyId)}`;
      const propertyUrl = new URL(propertyPath, window.location.origin);
      if (propertyAction.initialTab) {
        propertyUrl.searchParams.set("tab", propertyAction.initialTab);
      }
      const currentState =
        window.history.state && typeof window.history.state === "object"
          ? window.history.state
          : {};
      window.history.pushState(
        { ...currentState, propeasePropertyWorkspace: true },
        "",
        `${propertyUrl.pathname}${propertyUrl.search}`,
      );
      propertyActionRouteKeyRef.current = nextKey;
      onPropertyRouteChange?.(propertyAction.propertyId);
      return;
    }

    if (propertyAction) {
      url.searchParams.set("propertyAction", propertyAction.type);
      url.searchParams.set("propertyId", propertyAction.propertyId);
      if ("unitId" in propertyAction && propertyAction.unitId) {
        url.searchParams.set("unitId", propertyAction.unitId);
      } else {
        url.searchParams.delete("unitId");
      }
      if (propertyAction.type === "rent" && propertyAction.paymentReportId) {
        url.searchParams.set("paymentReportId", propertyAction.paymentReportId);
      } else {
        url.searchParams.delete("paymentReportId");
      }
      if (propertyAction.type === "rent" && propertyAction.rerecordPaymentId) {
        url.searchParams.set("rerecordPaymentId", propertyAction.rerecordPaymentId);
      } else {
        url.searchParams.delete("rerecordPaymentId");
      }
      if ("initialTab" in propertyAction && propertyAction.initialTab) {
        url.searchParams.set("tab", propertyAction.initialTab);
      } else {
        url.searchParams.delete("tab");
      }
    } else {
      url.searchParams.delete("propertyAction");
      url.searchParams.delete("propertyId");
      url.searchParams.delete("unitId");
      url.searchParams.delete("paymentReportId");
      url.searchParams.delete("rerecordPaymentId");
      url.searchParams.delete("tab");
    }

    const currentState =
      window.history.state && typeof window.history.state === "object"
        ? window.history.state
        : {};
    window.history.pushState(
      { ...currentState, propeasePropertyWorkspace: Boolean(propertyAction) },
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
    propertyActionRouteKeyRef.current = nextKey;
  }, [propertyAction, router]);

  useEffect(() => {
    const restorePropertyAction = () => {
      const propertyPathMatch = window.location.pathname.match(
        /^\/dashboard\/properties\/([^/]+)$/,
      );
      const routePropertyId = propertyPathMatch
        ? decodeURIComponent(propertyPathMatch[1])
        : undefined;
      const tab = new URLSearchParams(window.location.search).get("tab");
      const action = propertyActionFromSearch(window.location.search) ??
        (routePropertyId
          ? {
              type: "manage-property" as const,
              propertyId: routePropertyId,
              ...(tab === "notifications"
                ? { initialTab: "notifications" as const }
                : {}),
            }
          : null);
      propertyActionRouteKeyRef.current = propertyActionRouteKey(action);
      setPropertyAction(action);
      onPropertyRouteChange?.(
        action?.type === "manage-property" ? action.propertyId : undefined,
      );
    };

    restorePropertyAction();
    propertyActionRouteReady.current = true;
    window.addEventListener("popstate", restorePropertyAction);
    return () => window.removeEventListener("popstate", restorePropertyAction);
  }, [onPropertyRouteChange]);

  function closePropertyAction() {
    if (window.location.pathname.startsWith("/dashboard/properties/")) {
      const historyState =
        window.history.state && typeof window.history.state === "object"
          ? window.history.state
          : {};
      if ("propeasePropertyWorkspace" in historyState) {
        propertyActionRouteKeyRef.current = "";
        setPropertyAction(null);
        onPropertyRouteChange?.(undefined);
        window.history.back();
      } else {
        router.push("/dashboard");
      }
      return;
    }

    const historyState =
      window.history.state && typeof window.history.state === "object"
        ? window.history.state
        : {};
    if (historyState.propeasePropertyWorkspace) {
      window.history.back();
      return;
    }

    const url = new URL(window.location.href);
    url.searchParams.delete("propertyAction");
    url.searchParams.delete("propertyId");
    url.searchParams.delete("unitId");
    url.searchParams.delete("tab");
    window.history.replaceState(
      historyState,
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
    propertyActionRouteKeyRef.current = "";
    setPropertyAction(null);
  }

  const base = `/organisations/${organisationId}/landlord`;
  const canManagePropertyOwners =
    organisationType === "PROPERTY_MANAGEMENT_COMPANY" &&
    ["OWNER", "ADMIN"].includes(role);
  const attentionReadStorageKey = `propease:read-property-notifications:${organisationId}:${userId}`;
  const attentionReadIds = useMemo(
    () => attentionReadState.key === attentionReadStorageKey
      ? attentionReadState.ids
      : new Set<string>(),
    [attentionReadState, attentionReadStorageKey],
  );

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(attentionReadStorageKey);
      const parsed: unknown = saved ? JSON.parse(saved) : [];
      if (!Array.isArray(parsed) || !parsed.every((id) => typeof id === "string")) {
        throw new Error("Saved notification state is invalid.");
      }
      setAttentionReadState({ key: attentionReadStorageKey, ids: new Set(parsed) });
      setAttentionReadError(null);
    } catch {
      setAttentionReadState({ key: attentionReadStorageKey, ids: new Set() });
      setAttentionReadError("Notification read status could not be loaded from this browser.");
    }
  }, [attentionReadStorageKey]);

  function markAttentionRead(itemId: string) {
    const ids = new Set(
      attentionReadState.key === attentionReadStorageKey
        ? attentionReadState.ids
        : [],
    );
    ids.add(itemId);
    try {
      window.localStorage.setItem(attentionReadStorageKey, JSON.stringify([...ids]));
      setAttentionReadState({ key: attentionReadStorageKey, ids });
      setAttentionReadError(null);
    } catch {
      setAttentionReadError("This notification could not be marked as read in this browser.");
    }
  }

  useEffect(() => {
    if (section !== "Properties") return;
    setPropertySearch(initialPropertySearch ?? "");
    setPropertyPage(1);
  }, [initialPropertySearch, section]);

  useEffect(() => {
    if (section === "Properties") setPropertyPage(1);
  }, [portfolioPropertyId, section]);

  const load = useCallback(async (signal: AbortSignal) => {
    const dataKey = [base, section, propertyFilterId ?? "", unitFilterId ?? ""].join(":");
    const progressivelyLoadProperties =
      section === "Properties" &&
      !propertyFilterId &&
      !unitFilterId &&
      !unitDetailsOnly &&
      role !== "MAINTENANCE_STAFF";
    if (loadedDataKeyRef.current !== dataKey) {
      setLoadedDataKeys(new Set());
      setFailedDataKeys(new Set());
    }
    setLoading(loadedDataKeyRef.current !== dataKey);
    setError(null);
    setLoadError(null);
    try {
      const endpoints: Record<SectionName, Array<[string, string, string?]>> = {
        Properties: role === "MAINTENANCE_STAFF"
          ? [["maintenance", "requests", "requests"]]
          : [
          ["properties", "properties", "properties"],
          ["units", "units", "units"],
          ["tenancies", "tenancies", "tenancies"],
          ["tenants", "tenants", "tenants"],
          ["leases", "leases", "leases"],
          ["inspections", "inspections", "inspections"],
          ["rent/charges", "charges", "charges"],
          ["rent/payments", "payments", "payments"],
          ["rent/payment-reports", "paymentReports", "reports"],
          ["rent/deposits", "deposits", "deposits"],
          ["expenses", "expenses", "expenses"],
          ["utilities", "utilityBills", "utilityBills"],
          ["maintenance", "requests", "requests"],
          ["notices", "notices", "notices"],
          ...(canManagePropertyOwners
            ? [["property-owners", "propertyOwners", "owners"] as [string, string, string]]
            : []),
          ["team", "members", "members"],
          ],
        Units: [["units", "units", "units"], ["properties", "properties", "properties"]],
        Tenants: [["tenants", "tenants", "tenants"], ["tenancies", "tenancies", "tenancies"], ["units", "units", "units"]],
        Leases: [["leases", "leases", "leases"], ["tenancies", "tenancies", "tenancies"], ["tenants", "tenants", "tenants"], ["rent/deposits", "deposits", "deposits"]],
        Inspections: [["inspections", "inspections", "inspections"], ["units", "units", "units"], ["tenancies", "tenancies", "tenancies"], ["team", "members", "members"]],
        "Rent & Deposits": role === "ACCOUNTANT"
          ? [["rent/payments", "payments", "payments"]]
          : [["rent/charges", "charges", "charges"], ["rent/payments", "payments", "payments"], ["rent/deposits", "deposits", "deposits"], ["tenants", "tenants", "tenants"], ["tenancies", "tenancies", "tenancies"]],
        Expenses: [["expenses", "expenses", "expenses"], ["properties", "properties", "properties"]],
        Utilities: [["utilities", "utilityBills", "utilityBills"], ["properties", "properties", "properties"], ["units", "units", "units"]],
        Maintenance: role === "MAINTENANCE_STAFF"
          ? [["maintenance", "requests", "requests"]]
          : [["maintenance", "requests", "requests"], ["units", "units", "units"], ["tenants", "tenants", "tenants"], ["team", "members", "members"]],
        Notices: [["notices", "notices", "notices"], ["tenancies", "tenancies", "tenancies"]],
        Reports: [
          ["reports/financial", "report"],
          ...(canManagePropertyOwners
            ? [["property-owners", "propertyOwners", "owners"] as [string, string, string]]
            : []),
        ],
        Team: [
          ["team", "members", "members"],
          ["properties", "properties", "properties"],
          ["tenants", "tenants", "tenants"],
        ],
        Subscription: [["subscription", "subscription"]],
        Settings: [["settings", "settings"]],
      };
      const entries = endpoints[section];
      reportDashboardPerformance("workspace-load-start", {
        section,
        requestCount: entries.length,
      });
      const [fetchedResults, accountResponse] = await Promise.all([
        Promise.all(
          entries.map(async ([path, key, collection]) => {
            try {
              const value = await apiRequest<ValueRecord>(
                `${base}${path ? `/${path}` : ""}`,
              );
              const fetched: Array<readonly [string, unknown]> = [
                [key, collection ? rowsFor(value, collection) : value],
              ];
              if (path === "inspections") {
                fetched.push(["inspectionNotifications", rowsFor(value, "notifications")]);
              }
              if (progressivelyLoadProperties && !signal.aborted) {
                setData((current) => ({
                  ...current,
                  ...Object.fromEntries(fetched),
                }));
                setLoadedDataKeys((current) => new Set([...current, key]));
                setFailedDataKeys((current) => {
                  const next = new Set(current);
                  next.delete(key);
                  return next;
                });
                if (key === "properties") {
                  setLoading(false);
                  reportDashboardPerformance("property-names-data-available", {
                    propertyCount: rowsFor(value, "properties").length,
                  });
                }
              }
              return fetched;
            } catch (requestError) {
              if (progressivelyLoadProperties && !signal.aborted) {
                setFailedDataKeys((current) => new Set([...current, key]));
              }
              throw requestError;
            }
          }),
        ),
        section === "Settings"
          ? apiRequest<{ user: ValueRecord }>("/auth/me")
          : Promise.resolve(null),
      ]);
      const results: Array<readonly [string, unknown]> = fetchedResults.flat();
      if (signal.aborted) return;
      const next = propertyScopedData(
        section,
        Object.fromEntries(results) as ValueRecord,
        propertyFilterId,
        unitFilterId,
      );
      setData(next);
      if (progressivelyLoadProperties) {
        setLoadedDataKeys((current) =>
          new Set([...current, ...results.map(([key]) => key)]),
        );
      }
      loadedDataKeyRef.current = dataKey;
      reportDashboardPerformance("workspace-data-committed", {
        section,
        endpointCount: results.length,
      });
      if (section === "Settings") {
        const organisation = record(next.settings).organisation;
        const settings = record(organisation);
        const account = record(accountResponse?.user);
        setAccountProfile(account);
        setProfileForm({
          name: stringValue(account.name, ""),
          email: stringValue(account.email, ""),
          phone: stringValue(account.phone, ""),
          idOrPassportNumber: stringValue(
            account.idOrPassportNumber,
            organisationType === "LANDLORD" ? stringValue(settings.landlordId, "") : "",
          ),
          idPlaceOfIssue: stringValue(
            account.idPlaceOfIssue,
            organisationType === "LANDLORD" ? stringValue(settings.landlordIdPlace, "") : "",
          ),
        });
        setForm({
          name: stringValue(settings.name, ""),
          country: stringValue(settings.country, "RW"),
          currency: stringValue(settings.currency, "RWF"),
          landlordLegalName: stringValue(settings.landlordLegalName, ""),
          landlordId: stringValue(settings.landlordId, ""),
          landlordIdPlace: stringValue(settings.landlordIdPlace, ""),
          landlordTel: stringValue(settings.landlordTel, ""),
          landlordApprovalEmail: stringValue(settings.landlordApprovalEmail, ""),
          landlordPaymentMethod: stringValue(settings.landlordPaymentMethod, ""),
          landlordBankName: stringValue(settings.landlordBankName, ""),
          landlordBankAccount: stringValue(settings.landlordBankAccount, ""),
          landlordBankAccountOwner: stringValue(settings.landlordBankAccountOwner, ""),
        });
      }
    } catch (requestError) {
      if (signal.aborted) return;
      reportDashboardPerformance("workspace-load-failed", { section });
      setLoadError(
        requestError instanceof TypeError
          ? "Couldn't reach the PropEase API. Make sure it is running and try again."
          : requestError instanceof Error
            ? requestError.message
            : "We couldn't load this section.",
      );
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [base, section, refreshKey, role, organisationType, propertyFilterId, unitFilterId, unitDetailsOnly]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    if (!error && !success) return;
    const timeout = window.setTimeout(() => {
      setError(null);
      setSuccess(null);
    }, 5000);
    return () => window.clearTimeout(timeout);
  }, [error, success]);

  useEffect(() => {
    setEditingId(null);
    setFormOpen(false);
    setForm({});
    setPaymentReviewStep(0);
    setPropertySetupOpen(false);
  }, [section]);

  useEffect(() => {
    if (!formOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    formDialogRef.current
      ?.querySelector<HTMLElement>(".landlord-field input:not([type='file']), .landlord-field select, .landlord-field textarea")
      ?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !savingRef.current) {
        setFormOpen(false);
        return;
      }
      if (event.key === "Tab") {
        const focusable = formDialogRef.current?.querySelectorAll<HTMLElement>(
          "button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])",
        );
        if (!focusable?.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
      addButtonRef.current?.focus();
    };
  }, [formOpen]);

  const properties = rowsFor(data, "properties");
  const hasLoadedData = (key: string) => loadedDataKeys.has(key);
  const progressivelyRenderedProperties =
    section === "Properties" &&
    !propertyFilterId &&
    !unitFilterId &&
    !unitDetailsOnly &&
    role !== "MAINTENANCE_STAFF" &&
    propertyView === "properties";
  const propertyUnitsReady = hasLoadedData("units");
  const tenantRecordsReady =
    hasLoadedData("tenancies") && hasLoadedData("tenants");
  const propertyFinanceReady =
    propertyUnitsReady &&
    hasLoadedData("tenancies") &&
    hasLoadedData("leases") &&
    hasLoadedData("charges");
  const occupancySummaryReady =
    hasLoadedData("units") && hasLoadedData("tenancies");
  const rentSummaryReady =
    propertyUnitsReady &&
    hasLoadedData("tenancies") &&
    hasLoadedData("leases") &&
    hasLoadedData("charges");
  const operationsSummaryReady =
    propertyUnitsReady &&
    hasLoadedData("tenancies") &&
    hasLoadedData("requests") &&
    hasLoadedData("leases");
  const propertyAlertsReady = [
    "units",
    "tenancies",
    "leases",
    "charges",
    "deposits",
    "paymentReports",
    "requests",
    "inspections",
  ].every(hasLoadedData);
  const propertyFiltersReady = [
    "units",
    "tenancies",
    "leases",
    "charges",
    "deposits",
    "paymentReports",
    "requests",
    "inspections",
  ].every(hasLoadedData);
  const propertyLedgerReady = [
    "properties",
    "units",
    "tenancies",
    "tenants",
    "leases",
    "charges",
    "payments",
    "deposits",
    "inspections",
    "requests",
    "paymentReports",
    "expenses",
    "utilityBills",
  ].every(hasLoadedData);
  const showWorkspaceSkeleton =
    (loading && !progressivelyRenderedProperties) ||
    (section === "Properties" &&
      propertyView === "owners" &&
      (!hasLoadedData("propertyOwners") || !propertyFiltersReady)) ||
    (section === "Properties" &&
      propertyView === "client-properties" &&
      !propertyFiltersReady);
  const progressPlaceholder = (
    ready: boolean,
    label: string,
    requiredKeys: string[],
  ) => {
    if (ready) return null;
    const failed = requiredKeys.some((key) => failedDataKeys.has(key));
    return (
      <span
        className={`property-ledger-progress-placeholder${failed ? " is-error" : ""}`}
        role={failed ? "status" : undefined}
        aria-label={failed ? `${label} unavailable` : `Loading ${label}`}
      >
        {failed ? "Unavailable" : ""}
      </span>
    );
  };

  useEffect(() => {
    if (section !== "Properties" || !progressivelyRenderedProperties) return;
    if (loading && !hasLoadedData("properties")) {
      reportProgressMilestone("property-list-loading-state-visible");
    }
    if (hasLoadedData("properties")) {
      reportProgressMilestone("property-information-rendered", {
        propertyCount: properties.length,
      });
    }
    if (occupancySummaryReady) {
      reportProgressMilestone("occupancy-data-rendered");
    }
    if (tenantRecordsReady) {
      reportProgressMilestone("tenant-information-rendered");
    }
    if (rentSummaryReady) {
      reportProgressMilestone("rent-statistics-rendered");
    }
    if (operationsSummaryReady) {
      reportProgressMilestone("operations-statistics-rendered");
    }
    if (propertyAlertsReady) {
      reportProgressMilestone("property-alerts-rendered");
    }
    if (propertyLedgerReady) {
      reportProgressMilestone("property-ledger-fully-rendered");
    }
    if (hasLoadedData("properties")) {
      reportProgressMilestone("property-list-placeholder-removed");
    }
    if (failedDataKeys.has("properties") && !loading) {
      reportProgressMilestone("property-list-error-rendered");
    }
  }, [
    section,
    progressivelyRenderedProperties,
    loading,
    loadedDataKeys,
    failedDataKeys,
    properties.length,
    occupancySummaryReady,
    tenantRecordsReady,
    rentSummaryReady,
    operationsSummaryReady,
    propertyAlertsReady,
    propertyLedgerReady,
    reportProgressMilestone,
  ]);
  const units = rowsFor(data, "units");
  const availableUnitCount = units.filter((unit) => unit.status === "AVAILABLE").length;
  const tenants = rowsFor(data, "tenants");
  const teamMembers = rowsFor(data, "members").map((member) => ({
    ...member,
    profilePhotoFileId: tenants.find((tenant) => tenant.userId === member.userId)?.profilePhotoFileId,
  }));
  const tenancies = rowsFor(data, "tenancies");
  const leases = rowsFor(data, "leases");
  const charges = rowsFor(data, "charges");
  const currentRentMonth = new Date().toISOString().slice(0, 7);
  const rentMonthPeriods = [
    currentRentMonth,
    rentPeriod,
    ...charges.map((charge) => stringValue(charge.period, "")),
    ...rowsFor(data, "payments").map((payment) =>
      stringValue(payment.receivedAt, "").slice(0, 7),
    ),
  ].filter((period) => rentPeriodDateRange(period));
  const sortedRentMonthPeriods = [...new Set(rentMonthPeriods)].sort();
  const rentMonthOptions = rentPeriodsBetween(
    sortedRentMonthPeriods[0] ?? currentRentMonth,
    sortedRentMonthPeriods[sortedRentMonthPeriods.length - 1] ?? currentRentMonth,
  ).sort((left, right) => right.localeCompare(left));
  const deposits = rowsFor(data, "deposits");
  const portfolioRows = useMemo<PortfolioRow[]>(() => {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    const soon = new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const currentMonth = now.toISOString().slice(0, 7);
    const selectedRentPeriod = rentPeriod || currentMonth;
    const selectedRentRange = rentPeriodDateRange(selectedRentPeriod) ??
      rentPeriodDateRange(currentMonth)!;
    const selectedExpenseMonth = expensePeriod || currentMonth;
    const inspectionRows = rowsFor(data, "inspections");
    const maintenanceRows = rowsFor(data, "requests");
    const leaseRows = rowsFor(data, "leases");
    const expenseRows = rowsFor(data, "expenses");

    return properties
      .filter((property) =>
        propertyView !== "properties" ||
        !portfolioPropertyId ||
        stringValue(property.id, "") === portfolioPropertyId,
      )
      .map((property) => {
      const propertyId = stringValue(property.id, "");
      const propertyUnits = units.filter(
        (unit) => propertyIdFrom(unit) === propertyId && unit.status !== "ARCHIVED",
      );
      const unitIds = new Set(propertyUnits.map((unit) => stringValue(unit.id, "")));
      const activeTenancies = tenancies.filter(
        (tenancy) =>
          propertyIdFrom(tenancy) === propertyId &&
          tenancy.status === "ACTIVE" &&
          (!propertyUnits.length || unitIds.has(stringValue(nested(tenancy, "unit", "id"), ""))),
      );
      const propertyTenancyIds = new Set(
        tenancies
          .filter((tenancy) => propertyIdFrom(tenancy) === propertyId)
          .map((tenancy) => stringValue(tenancy.id, "")),
      );
      const propertyTenancies = tenancies.filter(
        (tenancy) =>
          propertyIdFrom(tenancy) === propertyId &&
          (!propertyUnits.length ||
            unitIds.has(stringValue(nested(tenancy, "unit", "id"), ""))),
      );
      const periodTenancies = selectedRentPeriod === currentMonth
        ? activeTenancies
        : propertyTenancies.filter((tenancy) => {
            const moveInDate = stringValue(tenancy.moveInDate, "").slice(0, 10);
            const moveOutDate = stringValue(tenancy.moveOutDate, "").slice(0, 10);
            return (
              moveInDate <= selectedRentRange.end &&
              (!moveOutDate || moveOutDate >= selectedRentRange.start)
            );
          });
      const periodTenancyIds = new Set(
        periodTenancies.map((tenancy) => stringValue(tenancy.id, "")),
      );
      const propertyLeases = leaseRows.filter((lease) =>
        propertyTenancyIds.has(stringValue(nested(lease, "tenancy", "id"), "")),
      );
      const leaseTenancy = (lease: ValueRecord) =>
        tenancies.find((tenancy) => stringValue(tenancy.id, "") === stringValue(nested(lease, "tenancy", "id"), ""));
      const leaseUnitId = (lease: ValueRecord) =>
        stringValue(nested(lease, "tenancy", "unit", "id") ?? nested(leaseTenancy(lease), "unit", "id"), "");
      const propertyInspections = inspectionRows.filter((inspection) =>
        unitIds.has(stringValue(nested(inspection, "unit", "id"), "")),
      );
      const propertyUtilityBills = rowsFor(data, "utilityBills").filter(
        (bill) =>
          propertyIdFrom(bill) === propertyId &&
          stringValue(bill.period, "") === selectedExpenseMonth &&
          !bill.reversedAt,
      );
      const leasedTenancyIds = new Set(
        propertyLeases.map((lease) => stringValue(nested(lease, "tenancy", "id"), "")),
      );
      const missingLeaseTenancies = tenancies.filter(
        (tenancy) =>
          propertyIdFrom(tenancy) === propertyId &&
          ["ACTIVE", "UPCOMING"].includes(stringValue(tenancy.status, "")) &&
          !leasedTenancyIds.has(stringValue(tenancy.id, "")),
      ).length;
      const activeTenantIds = new Set(
        activeTenancies.map((tenancy) => stringValue(nested(tenancy, "tenant", "id"), "")),
      );
      const activeUnitIds = new Set(
        tenancies
          .filter((tenancy) => propertyIdFrom(tenancy) === propertyId && tenancy.status === "ACTIVE")
          .map((tenancy) => stringValue(nested(tenancy, "unit", "id"), ""))
          .filter(Boolean),
      );
      const reservedUnitIds = new Set(
        tenancies
          .filter((tenancy) => propertyIdFrom(tenancy) === propertyId && tenancy.status === "UPCOMING")
          .map((tenancy) => stringValue(nested(tenancy, "unit", "id"), ""))
          .filter(Boolean),
      );
      const occupied = propertyUnits.filter(
        (unit) => unit.status === "OCCUPIED" || activeUnitIds.has(stringValue(unit.id, "")),
      ).length;
      const vacant = propertyUnits.filter(
        (unit) =>
          unit.status === "AVAILABLE" &&
          !activeUnitIds.has(stringValue(unit.id, "")) &&
          !reservedUnitIds.has(stringValue(unit.id, "")),
      ).length;
      const periodCharges = charges.filter(
        (charge) =>
          periodTenancyIds.has(stringValue(nested(charge, "tenancy", "id"), "")) &&
          stringValue(charge.period, "") === selectedRentPeriod &&
          charge.status !== "VOID",
      );
      const rentStatusResult = portfolioRentStatus(
        periodCharges,
        periodTenancies.length,
        today,
      );
      const rentStatus = rentStatusResult.status;
      // Rent paid toward this month's charges, whenever it was received. Counting
      // payments by received date mixed late payments for earlier months (and
      // advance payments) into the wrong month.
      const collected = periodCharges.reduce((sum, charge) => {
        const paid = amountMinorUnits(charge.amount) - amountMinorUnits(charge.balance);
        return paid > BigInt(0) ? sum + paid : sum;
      }, BigInt(0));
      const outstanding = periodCharges.reduce(
        (sum, charge) => sum + amountMinorUnits(charge.balance),
        BigInt(0),
      );
      // Everything still owed on this property across all months, so unpaid
      // rent from earlier months does not vanish when a new month starts.
      const arrears = charges
        .filter(
          (charge) =>
            charge.status !== "VOID" &&
            propertyTenancyIds.has(stringValue(nested(charge, "tenancy", "id"), "")),
        )
        .reduce((sum, charge) => sum + amountMinorUnits(charge.balance), BigInt(0));
      const expected = periodTenancies.reduce(
        (sum, tenancy) => {
          const tenancyId = stringValue(tenancy.id, "");
          const periodCharge = periodCharges.find(
            (charge) =>
              stringValue(nested(charge, "tenancy", "id"), "") === tenancyId,
          );
          const currentLease = leaseRows
            .filter(
              (lease) =>
                nested(lease, "tenancy", "id") === tenancy.id &&
                ["ACTIVE", "EXPIRED", "TERMINATED"].includes(stringValue(lease.status, "")) &&
                stringValue(lease.startDate, "").slice(0, 10) <= selectedRentRange.end &&
                stringValue(lease.endDate, "").slice(0, 10) >= selectedRentRange.start,
              )
            .sort((left, right) =>
              stringValue(right.startDate, "").localeCompare(stringValue(left.startDate, "")),
            )[0];
          const unit = propertyUnits.find((item) => item.id === nested(tenancy, "unit", "id"));
          return sum + amountMinorUnits(
            periodCharge?.amount ?? currentLease?.rentAmount ?? unit?.rentAmount,
          );
        },
        BigInt(0),
      );
      const expenses = expenseRows
        .filter(
          (expense) =>
            propertyIdFrom(expense) === propertyId &&
            stringValue(expense.date, "").slice(0, 7) === selectedExpenseMonth &&
            !expense.reversedAt,
        )
        .reduce((sum, expense) => sum + amountMinorUnits(expense.amount), BigInt(0));
      const overdue = charges.filter(
        (charge) =>
          periodTenancyIds.has(stringValue(nested(charge, "tenancy", "id"), "")) &&
          stringValue(charge.period, "") === selectedRentPeriod &&
          charge.status !== "VOID" &&
          amountMinorUnits(charge.balance) > BigInt(0) &&
          stringValue(charge.dueDate, "").slice(0, 10) < today,
      ).length;
      const openMaintenance = maintenanceRows.filter(
        (request) =>
          unitIds.has(stringValue(nested(request, "unit", "id"), "")) &&
          !["COMPLETED", "REJECTED"].includes(stringValue(request.status, "")),
      ).length;
      const expiringLeases = leaseRows.filter((lease) => {
        const endDate = stringValue(lease.endDate, "").slice(0, 10);
        const startDate = stringValue(lease.startDate, "").slice(0, 10);
        return (
          propertyTenancyIds.has(stringValue(nested(lease, "tenancy", "id"), "")) &&
          lease.status === "ACTIVE" &&
          startDate <= today &&
          endDate >= today &&
          endDate <= soon
        );
      }).length;
      const expiredLeases = leaseRows.filter(
        (lease) =>
          propertyTenancyIds.has(stringValue(nested(lease, "tenancy", "id"), "")) &&
          lease.status === "ACTIVE" &&
          stringValue(lease.endDate, "").slice(0, 10) < today,
      ).length;
      const moveInInspectedTenancies = new Set(
        inspectionRows
          .filter(
            (inspection) =>
              inspection.type === "MOVE_IN" && inspection.status === "COMPLETED",
          )
          .map((inspection) => stringValue(nested(inspection, "tenancy", "id"), "")),
      );
      const moveInInspectionTenancies = new Set(
        inspectionRows
          .filter(
            (inspection) =>
              inspection.type === "MOVE_IN" && inspection.status !== "CANCELLED",
          )
          .map((inspection) => stringValue(nested(inspection, "tenancy", "id"), "")),
      );
      const missingInspections = activeTenancies.filter((tenancy) =>
        !moveInInspectedTenancies.has(stringValue(tenancy.id, "")),
      ).length;
      const attentionItems: PropertyAttentionItem[] = [];
      const addAttention = (
        id: string,
        title: string,
        detail: string,
        section: string,
        unitId?: string,
        tone?: PropertyAttentionItem["tone"],
        paymentReportId?: string,
      ) => {
        attentionItems.push({
          id,
          title,
          detail,
          section,
          ...(unitId ? { unitId } : {}),
          ...(paymentReportId ? { paymentReportId } : {}),
          ...(tone ? { tone } : {}),
        });
      };
      for (const unit of propertyUnits) {
        const unitId = stringValue(unit.id, "");
        if (unit.status === "AVAILABLE" && !activeUnitIds.has(unitId) && !reservedUnitIds.has(unitId)) {
          addAttention(
            `vacant-${stringValue(unit.id)}`,
            `Unit ${stringValue(unit.unitNumber)} is vacant`,
            "Add a tenant and prepare a lease.",
            "Units",
            stringValue(unit.id),
          );
        }
      }
      for (const lease of propertyLeases) {
        const tenancy = leaseTenancy(lease);
        const unitId = leaseUnitId(lease);
        const tenantName = stringValue(
          nested(lease, "tenancy", "tenant", "legalName") ?? nested(tenancy, "tenant", "legalName"),
          "Tenant",
        );
        const unitNumber = stringValue(
          nested(lease, "tenancy", "unit", "unitNumber") ?? nested(tenancy, "unit", "unitNumber"),
          "—",
        );
        const status = stringValue(lease.status, "");
        if (status === "PENDING_TENANT_REVIEW") {
          addAttention(
            `lease-review-${stringValue(lease.id)}`,
            "Lease awaiting tenant response",
            `${tenantName} · ${unitNumber}`,
            "Leases",
            unitId,
          );
        } else if (status === "CHANGES_REQUESTED") {
          const changeNote = stringValue(
            nested(lease, "tenantLeaseOnboarding", "responseNote"),
            "",
          ).trim();
          const generation = stringValue(
            nested(lease, "tenantLeaseOnboarding", "generation"),
            "1",
          );
          const changeDetail = changeNote
            ? `${tenantName} · Requested: ${changeNote}`
            : `${tenantName} · Review and resend the lease.`;
          addAttention(
            `lease-changes-${stringValue(lease.id)}-${generation}`,
            "Tenant requested lease changes",
            changeDetail,
            "Leases",
            unitId,
            "urgent",
          );
        } else if (status === "TENANT_ACCEPTED") {
          addAttention(
            `lease-accepted-${stringValue(lease.id)}`,
            "Lease accepted",
            `${tenantName} · Prepare for lease activation.`,
            "Leases",
            unitId,
          );
        } else if (status === "TENANT_DECLINED") {
          addAttention(
            `lease-declined-${stringValue(lease.id)}`,
            "Tenant declined the lease",
            `${tenantName} · Review next steps.`,
            "Leases",
            unitId,
          );
        } else if (status === "DRAFT") {
          addAttention(
            `lease-draft-${stringValue(lease.id)}`,
            "Lease draft needs review",
            `${tenantName} · Finish and send the lease.`,
            "Leases",
            unitId,
          );
        }
      }
      for (const charge of charges) {
        const tenancyId = stringValue(nested(charge, "tenancy", "id"), "");
        if (
          !propertyTenancyIds.has(tenancyId) ||
          charge.status === "VOID" ||
          amountMinorUnits(charge.balance) <= BigInt(0)
        ) continue;
        const dueDate = stringValue(charge.dueDate, "").slice(0, 10);
        const unitId = stringValue(nested(charge, "tenancy", "unit", "id"), "");
        const overdueCharge = charge.status === "OVERDUE" || Boolean(dueDate && dueDate < today);
        addAttention(
          `rent-${stringValue(charge.id)}`,
          overdueCharge ? "Overdue rent" : "Outstanding rent",
          `${stringValue(nested(charge, "tenancy", "tenant", "legalName"), "Tenant")} · ${formatAmount(charge.balance, currency)}`,
          "Rent & Deposits",
          unitId,
          overdueCharge ? "urgent" : undefined,
        );
      }
      for (const deposit of deposits) {
        const tenancyId = stringValue(nested(deposit, "tenancy", "id"), "");
        if (!propertyTenancyIds.has(tenancyId)) continue;
        const tenancy = tenancies.find(
          (item) =>
            stringValue(item.id, "") === tenancyId &&
            propertyIdFrom(item) === propertyId,
        );
        const lease = propertyLeases.find(
          (item) => stringValue(nested(item, "tenancy", "id"), "") === tenancyId,
        );
        const depositStatus = stringValue(deposit.status, "");
        const required = amountMinorUnits(deposit.requiredAmount);
        const received = amountMinorUnits(deposit.receivedAmount);
        const unitId = stringValue(nested(tenancy, "unit", "id"), "");
        const tenantName = stringValue(nested(tenancy, "tenant", "legalName"), "Tenant");
        if (
          ["TENANT_ACCEPTED", "ACTIVE"].includes(stringValue(lease?.status, "")) &&
          ["NOT_RECEIVED", "PARTIALLY_RECEIVED"].includes(depositStatus) &&
          required > received
        ) {
          addAttention(
            `deposit-outstanding-${stringValue(deposit.id)}`,
            "Security deposit outstanding",
            `${tenantName} · ${formatAmount(required - received, currency)} remaining.`,
            "Rent & Deposits",
            unitId,
          );
        } else if (
          ["ENDED", "TERMINATED"].includes(stringValue(tenancy?.status, "")) &&
          ["HELD", "PARTIALLY_REFUNDED"].includes(depositStatus) &&
          amountMinorUnits(deposit.heldBalance) > BigInt(0)
        ) {
          addAttention(
            `deposit-refund-${stringValue(deposit.id)}`,
            "Deposit refund or deductions pending",
            `${tenantName} · Review the held balance of ${formatAmount(deposit.heldBalance, currency)}.`,
            "Rent & Deposits",
            unitId,
          );
        }
      }
      for (const report of rowsFor(data, "paymentReports")) {
        if (report.status !== "PENDING") continue;
        const tenancyId = stringValue(nested(report, "tenancy", "id"), "");
        const reportId = stringValue(report.id, "");
        if (!reportId || !propertyTenancyIds.has(tenancyId)) continue;
        const reportTenancy = tenancies.find(
          (tenancy) => stringValue(tenancy.id, "") === tenancyId,
        );
        const unitId = stringValue(
          nested(report, "tenancy", "unit", "id") ?? nested(reportTenancy, "unit", "id"),
          "",
        );
        const tenantName = stringValue(
          nested(report, "tenant", "legalName") ??
            nested(report, "tenancy", "tenant", "legalName") ??
            nested(reportTenancy, "tenant", "legalName"),
          "Tenant",
        );
        const receivedAt = stringValue(report.receivedAt, "");
        addAttention(
          `tenant-payment-report-${reportId}`,
          "Tenant payment report needs allocation",
          `${tenantName} · ${formatAmount(report.amount, currency)}${receivedAt ? ` · ${dateLabel(receivedAt)}` : ""}`,
          "Rent & Deposits",
          unitId,
          undefined,
          reportId,
        );
      }
      for (const request of maintenanceRows) {
        const unitId = stringValue(nested(request, "unit", "id"), "");
        if (!unitIds.has(unitId) || ["COMPLETED", "REJECTED"].includes(stringValue(request.status, ""))) continue;
        addAttention(
          `maintenance-${stringValue(request.id)}`,
          "Maintenance request needs attention",
          `${stringValue(nested(request, "unit", "unitNumber"), "Unit")} · ${stringValue(request.description, stringValue(request.category, "Open request"))}`,
          "Maintenance",
          unitId,
        );
      }
      for (const inspection of propertyInspections) {
        if (inspection.status !== "SCHEDULED") continue;
        const unitId = stringValue(nested(inspection, "unit", "id"), "");
        addAttention(
          `inspection-${stringValue(inspection.id)}`,
          "Inspection due",
          `Unit ${stringValue(nested(inspection, "unit", "unitNumber"), "—")} · ${dateLabel(inspection.inspectedAt)}`,
          "Inspections",
          unitId,
        );
      }
      for (const tenancy of activeTenancies) {
        if (moveInInspectionTenancies.has(stringValue(tenancy.id, ""))) continue;
        const unitId = stringValue(nested(tenancy, "unit", "id"), "");
        addAttention(
          `move-in-inspection-${stringValue(tenancy.id)}`,
          "Move-in inspection required",
          `${stringValue(nested(tenancy, "tenant", "legalName"), "Tenant")} · Unit ${stringValue(nested(tenancy, "unit", "unitNumber"), "—")}`,
          "Inspections",
          unitId,
        );
      }
      for (const lease of propertyLeases) {
        const endDate = stringValue(lease.endDate, "").slice(0, 10);
        const startDate = stringValue(lease.startDate, "").slice(0, 10);
        if (
          lease.status !== "ACTIVE" ||
          startDate > today ||
          endDate < today ||
          endDate > soon
        ) continue;
        addAttention(
          `lease-expiring-${stringValue(lease.id)}`,
          "Lease expires soon",
          `${stringValue(nested(lease, "tenancy", "tenant", "legalName"), "Tenant")} · ${dateLabel(lease.endDate)}`,
          "Leases",
          leaseUnitId(lease),
        );
      }
      const unreadAttentionItems = attentionItems.filter(
        (item) => !attentionReadIds.has(item.id),
      );

      return {
        property,
        propertyId,
        leases: propertyLeases,
        activeLeaseCount: propertyLeases.filter(
          (lease) =>
            lease.status === "ACTIVE" &&
            stringValue(lease.startDate, "").slice(0, 10) <= today &&
            stringValue(lease.endDate, "").slice(0, 10) >= today,
        ).length,
        pendingLeaseCount: propertyLeases.filter((lease) =>
          ["DRAFT", "PENDING_TENANT_REVIEW", "CHANGES_REQUESTED", "TENANT_ACCEPTED", "TENANT_DECLINED"].includes(
            stringValue(lease.status, ""),
          ),
        ).length,
        inspectionRows: propertyInspections,
        scheduledInspectionCount: propertyInspections.filter(
          (inspection) => inspection.status === "SCHEDULED",
        ).length,
        completedInspectionCount: propertyInspections.filter(
          (inspection) => inspection.status === "COMPLETED",
        ).length,
        utilityBillCount: propertyUtilityBills.length,
        rentStatus,
        rentStatusDetail: rentStatusResult.detail,
        missingLeaseTenancies,
        units: propertyUnits.length,
        occupied,
        vacant,
        occupancy: propertyUnits.length ? Math.round((occupied / propertyUnits.length) * 100) : 0,
        tenants: activeTenantIds.size,
        expected,
        collected,
        outstanding,
        arrears,
        expenses,
        overdue,
        openMaintenance,
        expiredLeases,
        expiringLeases,
        missingInspections,
        attentionItems: unreadAttentionItems,
        actionItems: attentionItems,
      };
      });
  }, [properties, units, tenancies, charges, data, expensePeriod, rentPeriod, portfolioPropertyId, attentionReadIds, propertyView]);
  const clientSummaries = useMemo<ClientPortfolioSummary[]>(() => {
    return rowsFor(data, "propertyOwners").map((owner) => {
      const ownerId = stringValue(owner.id, "");
      const ownerProperties = portfolioRows.filter(
        (row) =>
          stringValue(
            nested(row.property, "propertyOwner", "id") ?? row.property.propertyOwnerId,
            "",
          ) === ownerId,
      );
      const units = ownerProperties.reduce((sum, row) => sum + row.units, 0);
      const occupied = ownerProperties.reduce((sum, row) => sum + row.occupied, 0);
      const outstanding = ownerProperties.reduce(
        (sum, row) => sum + row.outstanding,
        BigInt(0),
      );
      const paymentStatus: ClientPortfolioSummary["paymentStatus"] =
        ownerProperties.length === 0
          ? "NO_PROPERTIES"
          : ownerProperties.some(
                (row) => row.rentStatus === "OVERDUE" && row.outstanding > BigInt(0),
              )
            ? "OVERDUE"
            : outstanding > BigInt(0)
              ? "PAYMENT_DUE"
              : ownerProperties.some((row) => row.rentStatus === "NOT_CHARGED")
                ? "NOT_CHARGED"
                : occupied === 0
                  ? "NO_ACTIVE_TENANTS"
                  : "UP_TO_DATE";
      return { owner, properties: ownerProperties, units, occupied, outstanding, paymentStatus };
    });
  }, [data, portfolioRows]);
  const selectedClient = clientSummaries.find(
    (summary) => stringValue(summary.owner.id, "") === selectedClientId,
  ) ?? null;
  const filteredPropertyRows = useMemo(() => {
    const query = propertySearch.trim().toLowerCase();
    return portfolioRows.filter((row) => {
      const property = row.property;
      const propertyNameAndAddress =
        `${stringValue(property.name, "")} ${stringValue(property.address, "")}`
          .toLowerCase();
      const propertyMatchesQuery = !query || propertyNameAndAddress.includes(query);
      const unitOrTenantMatchesQuery =
        Boolean(query) &&
        units.some((unit) => {
          if (
            propertyIdFrom(unit) !== row.propertyId ||
            unit.status === "ARCHIVED"
          ) {
            return false;
          }
          const unitId = stringValue(unit.id, "");
          const unitTenants = tenancies
            .filter(
              (tenancy) =>
                stringValue(nested(tenancy, "unit", "id"), "") === unitId,
            )
            .map((tenancy) => stringValue(nested(tenancy, "tenant", "legalName"), ""));
          return `${stringValue(unit.unitNumber, "")} ${unitTenants.join(" ")}`
            .toLowerCase()
            .includes(query);
        });
      const matchesSearch =
        propertyMatchesQuery || unitOrTenantMatchesQuery;
      const matchesType =
        propertyTypeFilter === "all" || property.type === propertyTypeFilter;
      const matchesOccupancy =
        occupancyFilter === "all" ||
        (occupancyFilter === "occupied" ? row.occupied > 0 : row.vacant > 0);
      const matchesStatus =
        propertyStatusFilter === "all" || property.status === propertyStatusFilter;
      const matchesQuickFilter =
        propertyQuickFilter === "all" ||
        (propertyQuickFilter === "outstanding" &&
          (row.outstanding > BigInt(0) ||
            row.arrears > BigInt(0) ||
            ["OVERDUE", "PARTIAL", "UNPAID"].includes(row.rentStatus))) ||
        (propertyQuickFilter === "vacant" && row.vacant > 0) ||
        (propertyQuickFilter === "expiring" && row.expiringLeases > 0);
      return (
        matchesSearch &&
        matchesType &&
        matchesOccupancy &&
        matchesStatus &&
        matchesQuickFilter
      );
    });
  }, [
    portfolioRows,
    propertySearch,
    propertyTypeFilter,
    occupancyFilter,
    propertyStatusFilter,
    propertyQuickFilter,
    units,
    tenancies,
  ]);
  const pageSize = 10;
  const pageCount = Math.max(1, Math.ceil(filteredPropertyRows.length / pageSize));
  const visiblePropertyRows = filteredPropertyRows.slice(
    (propertyPage - 1) * pageSize,
    propertyPage * pageSize,
  );
  const portfolioTotals = portfolioRows.reduce(
    (totals, row) => ({
      units: totals.units + row.units,
      occupied: totals.occupied + row.occupied,
      expected: totals.expected + row.expected,
      collected: totals.collected + row.collected,
      outstanding: totals.outstanding + row.outstanding,
      arrears: totals.arrears + row.arrears,
      maintenance: totals.maintenance + row.openMaintenance,
      expiring: totals.expiring + row.expiringLeases,
    }),
    {
      units: 0,
      occupied: 0,
      expected: BigInt(0),
      collected: BigInt(0),
      outstanding: BigInt(0),
      arrears: BigInt(0),
      maintenance: 0,
      expiring: 0,
    },
  );
  const occupancyRate = portfolioTotals.units
    ? Math.round((portfolioTotals.occupied / portfolioTotals.units) * 100)
    : 0;
  const collectionRate = portfolioTotals.expected > BigInt(0)
    ? Math.min(
        100,
        Number((portfolioTotals.collected * BigInt(100)) / portfolioTotals.expected),
      )
    : 0;
  const visibleMultiUnitIds = visiblePropertyRows
    .filter((row) => row.units > 1)
    .map((row) => row.propertyId);
  const allVisibleMultiUnitsExpanded =
    visibleMultiUnitIds.length > 0 &&
    visibleMultiUnitIds.every((propertyId) => expandedPropertyIds[propertyId]);

  useEffect(() => {
    if (propertyPage > pageCount) setPropertyPage(pageCount);
  }, [pageCount, propertyPage]);

  const fields: Field[] = useMemo(() => {
    const amountStep = currency === "RWF" ? "1" : "0.01";
    const propertyOptions = selectOptions(properties, (row) => stringValue(row.name));
    const propertyOwnerOptions = selectOptions(
      rowsFor(data, "propertyOwners"),
      (row) => stringValue(row.name),
    );
    const unitOptions = selectOptions(units, (row) =>
      `${stringValue(nested(row, "property", "name"))} · ${stringValue(row.unitNumber)}`,
    );
    const availableUnitOptions = selectOptions(
      units.filter((row) => row.status === "AVAILABLE"),
      (row) =>
        `${stringValue(nested(row, "property", "name"))} · ${stringValue(row.unitNumber)}`,
    );
    const tenantChoices = Array.from(
      new Map(
        [...tenants, ...createdTenants]
          .filter((tenant) => typeof tenant.id === "string")
          .map((tenant) => [stringValue(tenant.id, ""), tenant] as const),
      ).values(),
    );
    const tenantOptions = selectOptions(tenantChoices, (row) => stringValue(row.legalName));
    const leaseTenancies = tenancies.filter(
      (row) =>
        (row.status === "ACTIVE" || row.status === "UPCOMING") &&
        (!form.tenantId || nested(row, "tenant", "id") === form.tenantId),
    );
    const tenancyOptions = selectOptions(tenancies, (row) =>
      `${stringValue(nested(row, "tenant", "legalName"))} · ${stringValue(nested(row, "unit", "property", "name"))} / ${stringValue(nested(row, "unit", "unitNumber"))}`,
    );
    const leaseTenancyOptions = selectOptions(leaseTenancies, (row) =>
      `${stringValue(nested(row, "unit", "property", "name"))} / ${stringValue(nested(row, "unit", "unitNumber"))} · ${dateLabel(row.moveInDate)}`,
    );
    const inspectionTenancies = tenancies.filter(
      (row) => !form.unitId || nested(row, "unit", "id") === form.unitId,
    );
    const inspectionTenancyOptions = selectOptions(inspectionTenancies, (row) =>
      `${stringValue(nested(row, "tenant", "legalName"))} · ${stringValue(row.status).replaceAll("_", " ")} · ${dateLabel(row.moveInDate)}`,
    );
    const inspectionInspectorOptions = rowsFor(data, "members")
      .filter((member) =>
        member.status === "ACTIVE" &&
        ["OWNER", "ADMIN", "MANAGER", "MAINTENANCE_STAFF"].includes(stringValue(member.role)) &&
        typeof member.userId === "string",
      )
      .map((member) => ({
        value: stringValue(member.userId),
        label: stringValue(nested(member, "user", "name"), stringValue(nested(member, "user", "email"))),
      }));
    const chargeOptions = selectOptions(
      charges.filter((charge) =>
        charge.status !== "VOID" &&
        amountMinorUnits(charge.balance) > BigInt(0) &&
        (!form.tenantId || nested(charge, "tenancy", "tenant", "id") === form.tenantId),
      ),
      (row) =>
        `${stringValue(nested(row, "tenancy", "tenant", "legalName"))} · ${stringValue(row.period)} · balance ${formatAmount(row.balance, currency)}`,
    );
    const editingPropertyType = stringValue(
      form.type ?? properties.find((property) => stringValue(property.id, "") === editingId)?.type,
    ).toUpperCase();
    switch (section) {
      case "Properties":
        if (propertyView === "owners") {
          return [
            { name: "name", label: organisationType === "PROPERTY_MANAGEMENT_COMPANY" ? "Client name" : "Owner name", required: true },
            { name: "email", label: "Email address", type: "email" },
            { name: "phone", label: "Phone number" },
          ];
        }
        return [
          { name: "property-details-heading", label: "Property details", type: "section" },
          { name: "name", label: "Property name", required: true },
          { name: "type", label: "Property type", required: true, options: [
            { value: "APARTMENT_BUILDING", label: "Apartment building" },
            { value: "HOUSE", label: "House" },
            { value: "COMMERCIAL", label: "Commercial" },
            { value: "MIXED_USE", label: "Mixed use" },
            { value: "OTHER", label: "Other" },
          ] },
          { name: "address", label: "Address", required: true },
          ...(["OWNER", "ADMIN"].includes(role)
            ? [{ name: "propertyOwnerId", label: "Property owner", options: propertyOwnerOptions }]
            : []),
          ...(editingId
            ? [{ name: "status", label: "Status", options: [
                { value: "ACTIVE", label: "Active" },
                { value: "ARCHIVED", label: "Archived" },
              ] }]
            : []),
          { name: "description", label: "Description", type: "textarea" },
          ...(editingId
            ? [{ name: "photoFileId", label: "Property profile image", type: "image" as const }]
            : []),
          ...(editingId
            ? units
                .filter((unit) => propertyIdFrom(unit) === editingId)
                .flatMap((unit, index): Field[] => {
                  const unitId = stringValue(unit.id, "");
                  if (!unitId) return [];
                  const unitLabel = stringValue(unit.unitNumber, `Unit ${index + 1}`);
                  const hasCurrentTenancy = tenancies.some(
                    (tenancy) =>
                      stringValue(nested(tenancy, "unit", "id"), "") === unitId &&
                      ["ACTIVE", "UPCOMING"].includes(stringValue(tenancy.status, "")),
                  );
                  const status = stringValue(unit.status, "AVAILABLE");
                  const unitFieldLabel = `${unitLabel} ·`;
                  const isHouse = editingPropertyType === "HOUSE";
                  return [
                    { name: propertyUnitFormKey(unitId, "section"), label: `${unitLabel} — Details`, type: "section" },
                    { name: propertyUnitFormKey(unitId, "unitNumber"), label: `${unitFieldLabel} Unit name / number`, required: true },
                    { name: propertyUnitFormKey(unitId, "floor"), label: `${unitFieldLabel} Floor` },
                    { name: propertyUnitFormKey(unitId, "bedrooms"), label: `${unitFieldLabel} Bedrooms`, type: "number", step: "1", max: "100", required: isHouse },
                    { name: propertyUnitFormKey(unitId, "bathrooms"), label: `${unitFieldLabel} Bathrooms`, type: "number", step: "1", max: "100", required: isHouse },
                    { name: propertyUnitFormKey(unitId, "sizeSqm"), label: `${unitFieldLabel} Area (m²)`, type: "number", step: "0.01", min: "0.01", required: isHouse },
                    { name: propertyUnitFormKey(unitId, "rentAmount"), label: `${unitFieldLabel} Monthly rent (${currency})`, type: "number", step: amountStep, min: currency === "RWF" ? "1" : "0.01", required: !hasCurrentTenancy, disabled: hasCurrentTenancy },
                    { name: propertyUnitFormKey(unitId, "depositAmount"), label: `${unitFieldLabel} Required deposit (${currency})`, type: "number", step: amountStep, min: "0", required: !hasCurrentTenancy, disabled: hasCurrentTenancy },
                    { name: propertyUnitFormKey(unitId, "utilityArrangement"), label: `${unitFieldLabel} Utility arrangement` },
                    {
                      name: propertyUnitFormKey(unitId, "status"),
                      label: `${unitFieldLabel} Availability`,
                      options: [
                        { value: "AVAILABLE", label: "Available" },
                        { value: "UNAVAILABLE", label: "Unavailable" },
                        { value: "ARCHIVED", label: "Archived" },
                        ...(status === "OCCUPIED" ? [{ value: "OCCUPIED", label: "Occupied" }] : []),
                      ],
                      disabled: hasCurrentTenancy || status === "OCCUPIED",
                    },
                  ];
                })
            : []),
        ];
      case "Units":
        return [
          { name: "propertyId", label: "Property", required: true, options: propertyOptions },
          { name: "unitNumber", label: "Unit number", required: true },
          { name: "floor", label: "Floor" },
          { name: "bedrooms", label: "Bedrooms", type: "number", step: "1" },
          { name: "bathrooms", label: "Bathrooms", type: "number", step: "1" },
          { name: "sizeSqm", label: "Area (m²)", type: "number" },
          { name: "rentAmount", label: `Monthly rent (${currency})`, type: "number", step: amountStep, required: true },
          { name: "depositAmount", label: `Required deposit (${currency})`, type: "number", step: amountStep, required: true },
          { name: "utilityArrangement", label: "Utility arrangement" },
          { name: "status", label: "Availability", options: [
            { value: "AVAILABLE", label: "Available" },
            { value: "UNAVAILABLE", label: "Unavailable" },
            { value: "ARCHIVED", label: "Archived" },
          ] },
        ];
      case "Tenants":
        if (tenantMode === "tenancies") {
          return [
            { name: "tenantId", label: "Tenant", required: true, options: tenantOptions },
            { name: "unitId", label: "Available unit", required: true, options: availableUnitOptions },
            { name: "moveInDate", label: "Move-in date", type: "date", required: true },
            { name: "moveOutDate", label: "Move-out date (optional)", type: "date" },
          ];
        }
        return [
          { name: "legalName", label: "Tenant full name", required: true },
          { name: "phone", label: "Phone" },
          { name: "email", label: "Email", type: "email" },
          { name: "emergencyContactName", label: "Emergency contact name" },
          { name: "emergencyContactPhone", label: "Emergency contact phone" },
        ];
      case "Leases":
        return [
          { name: "tenantId", label: "Tenant", required: true, options: tenantOptions },
          {
            name: "tenancyId",
            label: "Tenancy and unit",
            required: true,
            disabled: !form.tenantId || leaseTenancyOptions.length === 0,
            options: leaseTenancyOptions,
          },
          { name: "startDate", label: "Lease activation date", type: "date", required: true },
          { name: "endDate", label: "End date", type: "date", required: true },
          { name: "rentAmount", label: `Monthly rent (${currency})`, type: "number", step: amountStep, required: true },
          { name: "status", label: "Status", options: [
            { value: "DRAFT", label: "Draft" },
            { value: "ACTIVE", label: "Active (signed)" },
          ] },
          { name: "signedAt", label: "Signed date", type: "date" },
          uploadFileField("Agreement PDF (optional)"),
        ];
      case "Inspections":
        return [
          { name: "unitId", label: "Unit", required: true, options: unitOptions },
          {
            name: "tenancyId",
            label: "Tenant / tenancy",
            disabled: !form.unitId || inspectionTenancyOptions.length === 0,
            options: inspectionTenancyOptions,
          },
          { name: "type", label: "Inspection type", required: true, options: [
            { value: "MOVE_IN", label: "Move-in" },
            { value: "ROUTINE", label: "Routine" },
            { value: "MOVE_OUT", label: "Move-out" },
            { value: "OTHER", label: "Other" },
          ] },
          { name: "inspectedAt", label: "Inspection date and time", type: "datetime-local", required: true },
          { name: "inspectorId", label: "Inspector", options: inspectionInspectorOptions },
        ];
      case "Rent & Deposits":
        if (rentMode === "charges") {
          return [
            { name: "tenancyId", label: "Tenancy", required: true, options: tenancyOptions },
            { name: "period", label: "Rent period (YYYY-MM)", required: true, placeholder: "2026-11" },
            { name: "dueDate", label: "Due date", type: "date", required: true },
            { name: "amount", label: `Rent charge (${currency})`, type: "number", step: amountStep, required: true },
          ];
        }
        if (rentMode === "payments") {
          return [
            { name: "tenantId", label: "Tenant", required: true, options: tenantOptions },
            { name: "amount", label: `Amount received (${currency})`, type: "number", step: amountStep, required: true },
            { name: "method", label: "Payment method", required: true, options: [
              { value: "CASH", label: "Cash" },
              { value: "BANK_TRANSFER", label: "Bank transfer" },
              { value: "MTN_MOMO", label: "MTN MoMo" },
              { value: "AIRTEL_MONEY", label: "Airtel Money" },
              { value: "OTHER", label: "Other" },
            ] },
            { name: "reference", label: "Reference (optional)" },
            { name: "receivedAt", label: "Date received", type: "date", required: true },
            { name: "rentChargeId", label: "Rent charge / month", required: true, options: chargeOptions },
            { name: "allocationAmount", label: `Amount applied to selected month (${currency})`, type: "number", step: amountStep, required: true },
          ];
        }
        return [
          { name: "depositId", label: "Tenancy deposit", required: true, options: selectOptions(deposits, (row) =>
            `${stringValue(nested(row, "tenancy", "tenant", "legalName"))} · ${stringValue(nested(row, "tenancy", "unit", "unitNumber"))} · held ${stringValue(row.heldBalance)}`,
          ) },
          { name: "type", label: "Transaction", required: true, options: [
            { value: "RECEIPT", label: "Deposit received" },
            { value: "REFUND", label: "Refund" },
            { value: "DEDUCTION", label: "Deduction" },
            { value: "ADJUSTMENT", label: "Adjustment" },
          ] },
          { name: "amount", label: `Amount (${currency})`, type: "number", step: amountStep, required: true },
          { name: "date", label: "Date", type: "date", required: true },
          { name: "reason", label: "Reason", required: true },
        ];
      case "Expenses":
        return [
          { name: "propertyId", label: "Property", required: true, options: propertyOptions },
          { name: "category", label: "Category", required: true, placeholder: "Repairs, insurance, tax..." },
          { name: "amount", label: `Amount (${currency})`, type: "number", step: amountStep, required: true },
          { name: "date", label: "Date", type: "date", required: true },
          { name: "supplier", label: "Supplier" },
          uploadFileField("Receipt or evidence (optional)"),
        ];
      case "Utilities":
        return [
          { name: "propertyId", label: "Property", required: true, options: propertyOptions },
          { name: "utilityType", label: "Utility", required: true, placeholder: "Water, electricity..." },
          { name: "period", label: "Billing period (YYYY-MM)", required: true, placeholder: "2026-11" },
          { name: "totalAmount", label: `Total bill (${currency})`, type: "number", step: amountStep, required: true },
          { name: "unitIds", label: "Allocate across units", type: "multi", options: units
            .filter((unit) => !form.propertyId || nested(unit, "property", "id") === form.propertyId)
            .map((unit) => ({ value: stringValue(unit.id, ""), label: stringValue(unit.unitNumber) })) },
          { name: "calculationMethod", label: "Allocation method", required: true, placeholder: "Equal split, meter, floor area..." },
          uploadFileField("Utility bill evidence (optional)"),
        ];
      case "Maintenance":
        return [
          { name: "unitId", label: "Unit", required: true, options: unitOptions },
          { name: "tenantId", label: "Tenant (optional)", options: tenantOptions },
          { name: "category", label: "Category", required: true, placeholder: "Plumbing, electrical..." },
          { name: "priority", label: "Priority", required: true, options: [
            { value: "LOW", label: "Low" },
            { value: "NORMAL", label: "Normal" },
            { value: "HIGH", label: "High" },
            { value: "URGENT", label: "Urgent" },
          ] },
          { name: "description", label: "Description", type: "textarea", required: true },
        ];
      case "Notices":
        return [
          { name: "tenancyId", label: "Tenancy", required: true, options: tenancyOptions },
          { name: "type", label: "Notice type", required: true, options: [
            { value: "RENT_REMINDER", label: "Rent reminder" },
            { value: "LATE_RENT", label: "Late rent" },
            { value: "LEASE_RENEWAL", label: "Lease renewal" },
            { value: "TERMINATION", label: "Termination" },
            { value: "GENERAL", label: "General" },
            { value: "OTHER", label: "Other" },
          ] },
          { name: "issueDate", label: "Issue date", type: "date", required: true },
          { name: "effectiveDate", label: "Effective date", type: "date" },
          { name: "recipient", label: "Recipient email", type: "email" },
          { name: "deliveryMethod", label: "Intended delivery method", placeholder: "Email, hand delivery..." },
          { name: "reason", label: "Notice details", type: "textarea", required: true },
        ];
      case "Team":
        return [
          ...(!editingId
            ? [{ name: "email", label: "Collaborator email", type: "email" as const, required: true }]
            : []),
          { name: "role", label: "Role", required: true, options: [
            ...(role === "OWNER" ? [{ value: "ADMIN", label: "Admin" }] : []),
            ...(role === "OWNER" || role === "ADMIN" ? [{ value: "MANAGER", label: "Manager" }] : []),
            ...(role === "OWNER" || role === "ADMIN" ? [{ value: "ACCOUNTANT", label: "Accountant" }, { value: "MAINTENANCE_STAFF", label: "Maintenance staff" }] : []),
          ] },
          ...(form.role === "MANAGER"
            ? [{
                name: "propertyIds",
                label: "Assigned properties",
                type: "multi" as const,
                required: true,
                options: propertyOptions,
              }]
            : []),
        ];
      default:
        return [];
    }
  }, [section, properties, units, tenants, createdTenants, tenancies, charges, deposits, currency, rentMode, tenantMode, data, form, role, editingId]);
  const isRentPaymentDialog = section === "Rent & Deposits" && rentMode === "payments" && !editingId;
  const isPropertyEditPage =
    formOpen && section === "Properties" && editingId !== null;
  const paymentReviewCharge = charges.find(
    (charge) => stringValue(charge.id, "") === form.rentChargeId,
  );
  const paymentReviewAmount = paymentReviewStep === 1 ? amountMinorUnits(form.amount) : BigInt(0);
  const paymentReviewOpenBalance = paymentReviewCharge
    ? amountMinorUnits(paymentReviewCharge.balance)
    : BigInt(0);
  const paymentReviewAllocation = paymentReviewStep === 1 && form.allocationAmount
    ? amountMinorUnits(form.allocationAmount)
    : BigInt(0);
  const paymentReviewRemaining = paymentReviewOpenBalance > paymentReviewAllocation
    ? paymentReviewOpenBalance - paymentReviewAllocation
    : BigInt(0);
  const paymentReviewAdvance = paymentReviewAmount - paymentReviewAllocation;
  const paymentChannelLabel = fields
    .find((field) => field.name === "method")
    ?.options?.find((option) => option.value === form.method)?.label ?? form.method;

  function updateField(name: string, value: string) {
    if (section === "Inspections" && name === "unitId") {
      const unitTenancies = tenancies.filter((tenancy) => nested(tenancy, "unit", "id") === value);
      const currentTenancy = unitTenancies.find((tenancy) => tenancy.status === "ACTIVE")
        ?? unitTenancies.find((tenancy) => tenancy.status === "UPCOMING");
      setForm((current) => ({
        ...current,
        unitId: value,
        tenancyId: currentTenancy ? stringValue(currentTenancy.id, "") : "",
      }));
      return;
    }
    if (
      section === "Rent & Deposits" &&
      rentMode === "payments" &&
      name === "tenantId"
    ) {
      const openCharge = charges
        .filter((charge) =>
          nested(charge, "tenancy", "tenant", "id") === value &&
          charge.status !== "VOID" &&
          amountMinorUnits(charge.balance) > BigInt(0),
        )
        .sort((left, right) =>
          stringValue(left.dueDate, "").localeCompare(stringValue(right.dueDate, "")),
        )[0];
      const chargeId = stringValue(openCharge?.id, "");
      const amount = openCharge
        ? minorUnitsInput(amountMinorUnits(openCharge.balance), currency)
        : "";
      setForm((current) => ({
        ...current,
        tenantId: value,
        rentChargeId: chargeId,
        amount,
        allocationAmount: amount,
      }));
      return;
    }
    if (
      section === "Rent & Deposits" &&
      rentMode === "payments" &&
      (name === "amount" || name === "rentChargeId")
    ) {
      const chargeId = name === "rentChargeId" ? value : form.rentChargeId;
      const selectedCharge = charges.find(
        (charge) => stringValue(charge.id, "") === chargeId,
      );
      const amountValue = name === "amount"
        ? value
        : selectedCharge
          ? minorUnitsInput(amountMinorUnits(selectedCharge.balance), currency)
          : "";
      const paymentAmount = tryAmountMinorUnits(amountValue ?? "");
      const chargeBalance = selectedCharge ? amountMinorUnits(selectedCharge.balance) : BigInt(0);
      const allocation = paymentAmount === null
        ? ""
        : minorUnitsInput(paymentAmount < chargeBalance ? paymentAmount : chargeBalance, currency);
      setForm((current) => ({
        ...current,
        [name]: value,
        ...(name === "rentChargeId" ? { amount: amountValue } : {}),
        allocationAmount: allocation,
      }));
      return;
    }
    setForm((current) => ({
      ...current,
      [name]: value,
      ...(name === "tenantId" ? { tenancyId: "" } : {}),
    }));
  }

  function openForm(initialValues: Record<string, string> = {}) {
    setEditingId(null);
    const today = new Date().toISOString().slice(0, 10);
    const selectedUnit = units.find(
      (unit) => stringValue(unit.id, "") === unitFilterId,
    );
    const selectedTenancy = tenancies.find(
      (tenancy) =>
        stringValue(nested(tenancy, "unit", "id"), "") === unitFilterId &&
        ["ACTIVE", "UPCOMING"].includes(stringValue(tenancy.status, "")),
    );
    const defaults: Record<string, string> = {};
    if (propertyFilterId && ["Units", "Expenses", "Utilities"].includes(section)) {
      defaults.propertyId = propertyFilterId;
    }
    if (section === "Utilities" && propertyFilterId) {
      defaults.unitIds = units
        .filter((unit) => propertyIdFrom(unit) === propertyFilterId)
        .map((unit) => stringValue(unit.id, ""))
        .filter(Boolean)
        .join(",");
    }
    if (section === "Tenants" && tenantMode === "tenancies") {
      if (selectedUnit?.status === "AVAILABLE" && unitFilterId) defaults.unitId = unitFilterId;
      defaults.moveInDate = today;
    }
    if (section === "Inspections") {
      if (unitFilterId) defaults.unitId = unitFilterId;
      defaults.inspectedAt = dateTimeLocalInput();
    }
    if (section === "Maintenance" && unitFilterId) {
      defaults.unitId = unitFilterId;
      const activeTenancy = tenancies.find(
        (tenancy) =>
          stringValue(nested(tenancy, "unit", "id"), "") === unitFilterId &&
          tenancy.status === "ACTIVE",
      );
      if (activeTenancy) defaults.tenantId = stringValue(nested(activeTenancy, "tenant", "id"), "");
    }
    if (section === "Leases" && selectedTenancy) {
      defaults.tenantId = stringValue(nested(selectedTenancy, "tenant", "id"), "");
      defaults.tenancyId = stringValue(selectedTenancy.id, "");
    }
    if (section === "Notices" && selectedTenancy) {
      defaults.tenancyId = stringValue(selectedTenancy.id, "");
      defaults.issueDate = today;
    }
    if (section === "Rent & Deposits" && selectedTenancy) {
      if (rentMode === "charges") defaults.tenancyId = stringValue(selectedTenancy.id, "");
      if (rentMode === "payments") {
        defaults.tenantId = stringValue(nested(selectedTenancy, "tenant", "id"), "");
        defaults.receivedAt = today;
        const openCharge = charges
          .filter((charge) =>
            nested(charge, "tenancy", "id") === selectedTenancy.id &&
            charge.status !== "VOID" &&
            amountMinorUnits(charge.balance) > BigInt(0),
          )
          .sort((left, right) => stringValue(left.dueDate, "").localeCompare(stringValue(right.dueDate, "")))[0];
        if (openCharge) {
          defaults.rentChargeId = stringValue(openCharge.id, "");
          defaults.amount = minorUnitsInput(
            amountMinorUnits(openCharge.balance),
            currency,
          );
          defaults.allocationAmount = defaults.amount;
        }
      }
    }
    setForm({ ...defaults, ...initialValues });
    setPaymentReviewStep(0);
    setSelectedFile(null);
    setError(null);
    setSuccess(null);
    setFormOpen(true);
  }

  function closeForm() {
    if (saving) return;
    setFormOpen(false);
    setPaymentReviewStep(0);
    setEditingId(null);
    setForm({});
    setSelectedFile(null);
    setError(null);
  }

  function requestText(request: TextRequest): Promise<string | null> {
    return new Promise((resolve) => {
      textRequestResolver.current?.(null);
      textRequestResolver.current = resolve;
      setTextRequest(request);
    });
  }

  function resolveTextRequest(value: string | null) {
    const resolve = textRequestResolver.current;
    textRequestResolver.current = null;
    setTextRequest(null);
    resolve?.(value);
  }

  function editRecord(row: ValueRecord) {
    const recordId =
      section === "Team" && typeof row.userId === "string"
        ? row.userId
        : row.id;
    if (typeof recordId !== "string") return;
    const values: Record<string, unknown> = section === "Properties"
      ? {
          name: row.name,
          type: row.type,
          address: row.address,
          ...(canManagePropertyOwners
            ? { propertyOwnerId: nested(row, "propertyOwner", "id") }
            : {}),
          description: row.description,
          photoFileId: row.photoFileId,
          status: row.status,
        }
      : section === "Team"
        ? {
            role: row.role,
            propertyIds: rowsFor(record(row.user), "propertyAssignments")
              .map((assignment) => nested(assignment, "property", "id"))
              .filter((id): id is string => typeof id === "string"),
          }
      : section === "Units"
        ? {
            propertyId: nested(row, "property", "id"),
            unitNumber: row.unitNumber,
            floor: row.floor,
            bedrooms: row.bedrooms,
            bathrooms: row.bathrooms,
            sizeSqm: row.sizeSqm,
            rentAmount: row.rentAmount,
            depositAmount: row.depositAmount,
            utilityArrangement: row.utilityArrangement,
            status: row.status,
          }
        : {
            legalName: row.legalName,
            phone: row.phone,
            email: row.email,
            emergencyContactName: row.emergencyContactName,
            emergencyContactPhone: row.emergencyContactPhone,
          };
    const unitValues: Record<string, unknown> = {};
    if (section === "Properties") {
        for (const unit of units.filter((item) => propertyIdFrom(item) === recordId)) {
          const unitId = stringValue(unit.id, "");
          if (!unitId) continue;
          for (const key of [
            "unitNumber",
            "floor",
            "bedrooms",
            "bathrooms",
            "sizeSqm",
            "rentAmount",
            "depositAmount",
            "utilityArrangement",
            "status",
          ]) {
            unitValues[propertyUnitFormKey(unitId, key)] = unit[key];
          }
        }
    }
    setEditingId(recordId);
    setForm(Object.fromEntries(
        Object.entries({ ...values, ...unitValues }).map(([key, value]) => [
        key,
        value === null || value === undefined ? "" : String(value),
      ]),
    ));
    setSelectedFile(null);
    setError(null);
    setSuccess(null);
    setFormOpen(true);
  }

  function assignUnitToTenant(row: ValueRecord) {
    if (typeof row.id === "string") setTenantLeaseAssignmentTenant(row);
  }

  async function uploadFile(file: File): Promise<string> {
    if (file.size < 1 || file.size > 20 * 1024 * 1024) {
      throw new Error("Files must be between 1 byte and 20 MB.");
    }
    const { fileId, uploadUrl } = await apiRequest<{
      fileId: string;
      uploadUrl: string;
    }>(`/organisations/${organisationId}/files/upload-url`, {
      method: "POST",
      body: JSON.stringify({
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
      }),
    });
    const uploaded = await fetch(uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": file.type },
      body: file,
    });
    if (!uploaded.ok) throw new Error("The file upload did not complete.");
    await apiRequest(`/organisations/${organisationId}/files/${fileId}/complete`, {
      method: "POST",
    });
    return fileId;
  }

  async function uploadAndLink(file: File, linkPath: string, linkBody: ValueRecord) {
    const fileId = await uploadFile(file);
    await apiRequest(`${base}/${linkPath}`, {
      method: "POST",
      body: JSON.stringify({ fileId, ...linkBody }),
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      section === "Rent & Deposits" &&
      rentMode === "payments" &&
      !editingId &&
      paymentReviewStep === 0
    ) {
      const receivedAmount = tryAmountMinorUnits(form.amount ?? "");
      if (!form.tenantId || !form.method || !form.receivedAt || !form.rentChargeId || receivedAmount === null || receivedAmount <= BigInt(0)) {
        setError("Select a tenant and rent month, then enter a positive amount, payment channel and received date.");
        return;
      }
      if (currency === "RWF" && receivedAmount % BigInt(100) !== BigInt(0)) {
        setError("RWF payments must be entered as whole francs.");
        return;
      }
      const allocationAmount = tryAmountMinorUnits(form.allocationAmount ?? "");
      const selectedCharge = charges.find((charge) => stringValue(charge.id, "") === form.rentChargeId);
      if (
        allocationAmount === null ||
        allocationAmount <= BigInt(0) ||
        allocationAmount > receivedAmount ||
        !selectedCharge ||
        allocationAmount > amountMinorUnits(selectedCharge.balance)
      ) {
        setError("The allocation must be positive and cannot exceed the payment or selected month balance.");
        return;
      }
      if (currency === "RWF" && allocationAmount % BigInt(100) !== BigInt(0)) {
        setError("RWF allocations must be entered as whole francs.");
        return;
      }
      setError(null);
      setPaymentReviewStep(1);
      return;
    }
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      let path = "";
      let payload: ValueRecord = {};
      let label = "Record saved";
      let routeId = "";
      switch (section) {
        case "Properties":
          if (propertyView === "owners") {
            path = "property-owners";
            payload = Object.fromEntries(Object.entries(form).filter(([, value]) => value !== ""));
            label = organisationType === "PROPERTY_MANAGEMENT_COMPANY" ? "Client saved" : "Property owner saved";
          } else {
            path = "properties";
            const propertyFields = Object.fromEntries(
              Object.entries(form).filter(
                ([key]) => !key.startsWith("property-unit:"),
              ),
            );
            payload = canManagePropertyOwners
              ? { ...propertyFields, propertyOwnerId: form.propertyOwnerId || null }
              : { ...propertyFields };
            label = "Property added";
          }
          break;
        case "Units":
          path = `properties/${form.propertyId}/units`;
          payload = { ...form };
          delete payload.propertyId;
          for (const key of ["floor", "bedrooms", "bathrooms", "sizeSqm", "utilityArrangement"]) {
            if (!payload[key]) delete payload[key];
          }
          for (const key of ["bedrooms", "bathrooms"]) {
            if (payload[key]) payload[key] = Number(payload[key]);
          }
          label = "Unit added";
          break;
        case "Tenants":
          if (tenantMode === "tenancies") {
            path = "tenancies";
            payload = Object.fromEntries(Object.entries(form).filter(([, value]) => value !== ""));
            label = "Tenancy created";
          } else {
            path = "tenants";
            payload = Object.fromEntries(Object.entries(form).filter(([, value]) => value !== ""));
            label = "Tenant added";
          }
          break;
        case "Leases": {
          const dueDay = leaseActivationDay(form.startDate);
          if (!dueDay) {
            throw new Error("Enter a valid lease activation date to set the rent due day.");
          }
          path = "leases";
          payload = {
            tenancyId: form.tenancyId,
            startDate: form.startDate,
            endDate: form.endDate,
            rentAmount: form.rentAmount,
            dueDay,
            status: form.status || "DRAFT",
            ...(form.signedAt ? { signedAt: `${form.signedAt}T00:00:00.000Z` } : {}),
          };
          label = "Lease created";
          break;
        }
        case "Inspections": {
          path = "inspections";
          payload = {
            unitId: form.unitId,
            ...(form.tenancyId ? { tenancyId: form.tenancyId } : {}),
            type: form.type,
            scheduledAt: new Date(form.inspectedAt).toISOString(),
            ...(form.inspectorId ? { inspectorId: form.inspectorId } : {}),
            items: [],
          };
          label = "Inspection scheduled";
          break;
        }
        case "Rent & Deposits":
          if (rentMode === "charges") {
            path = "rent/charges";
            payload = { tenancyId: form.tenancyId, period: form.period, dueDate: form.dueDate, amount: form.amount };
            label = "Rent charge created";
          } else if (rentMode === "payments") {
            path = "rent/payments";
            payload = {
              tenantId: form.tenantId,
              amount: form.amount,
              method: form.method,
              ...(form.reference ? { reference: form.reference } : {}),
              receivedAt: `${form.receivedAt}T00:00:00.000Z`,
              allocations:
                form.rentChargeId && form.allocationAmount
                  ? [{ rentChargeId: form.rentChargeId, amount: form.allocationAmount }]
                  : [],
            };
            label = "User-recorded rent payment saved";
          } else {
            path = `rent/deposits/${form.depositId}/transactions`;
            payload = { type: form.type, amount: form.amount, date: form.date, reason: form.reason };
            label = "Deposit transaction recorded";
          }
          break;
        case "Expenses":
          path = "expenses";
          payload = Object.fromEntries(Object.entries(form).filter(([, value]) => value !== ""));
          label = "Expense recorded";
          break;
        case "Utilities": {
          path = "utilities";
          const selectedUnitIds = (form.unitIds ?? "").split(",").filter(Boolean);
          if (selectedUnitIds.length === 0) {
            throw new Error("Choose at least one unit to allocate the utility bill.");
          }
          const parsedTotal = tryAmountMinorUnits(form.totalAmount);
          if (parsedTotal === null || parsedTotal <= BigInt(0)) {
            throw new Error("Enter a valid utility bill total.");
          }
          if (currency === "RWF" && parsedTotal % BigInt(100) !== BigInt(0)) {
            throw new Error("RWF utility bills must be entered as whole francs.");
          }
          const totalUnits = currency === "RWF" ? parsedTotal / BigInt(100) : parsedTotal;
          const divisor = BigInt(selectedUnitIds.length);
          const baseUnits = totalUnits / divisor;
          const remainder = totalUnits % divisor;
          payload = {
            propertyId: form.propertyId,
            utilityType: form.utilityType,
            period: form.period,
            totalAmount: form.totalAmount,
            allocations: selectedUnitIds.map((unitId, index) => {
              const share = baseUnits + (BigInt(index) < remainder ? BigInt(1) : BigInt(0));
              return {
                unitId,
                amount: currency === "RWF" ? share.toString() : minorUnitsInput(share, currency),
                calculationMethod: form.calculationMethod,
              };
            }),
          };
          label = "Utility bill and allocations recorded";
          break;
        }
        case "Maintenance":
          path = "maintenance";
          payload = Object.fromEntries(Object.entries(form).filter(([, value]) => value !== ""));
          label = "Maintenance request created";
          break;
        case "Notices":
          path = "notices";
          payload = Object.fromEntries(Object.entries(form).filter(([, value]) => value !== ""));
          label = "Notice saved as draft";
          break;
        case "Team":
          path = editingId ? `team/${editingId}` : "team";
          payload = editingId
            ? {
                role: form.role,
                ...(form.role === "MANAGER"
                  ? { propertyIds: form.propertyIds.split(",").filter(Boolean) }
                  : {}),
              }
            : {
                email: form.email,
                role: form.role,
                ...(form.role === "MANAGER"
                  ? { propertyIds: form.propertyIds.split(",").filter(Boolean) }
                  : {}),
              };
          label = editingId
            ? "Team member updated"
            : "Invitation submitted to the email provider. Ask the collaborator to check spam if it doesn't arrive.";
          break;
        case "Settings":
          path = "settings";
          payload = { ...form };
          label = "Organisation settings updated";
          break;
        default:
          return;
      }

      if (section === "Properties" && editingId) {
        if (selectedFile) {
          payload.photoFileId = await uploadFile(selectedFile);
        } else if (form.photoFileId === "") {
          payload.photoFileId = null;
        }
      }

      if (editingId) {
        if (section === "Team") {
          label = "Team member updated";
        } else {
        const collection = section === "Properties"
          ? "properties"
          : section === "Units"
            ? "units"
            : "tenants";
        path = `${collection}/${editingId}`;
        label = `${section === "Properties" ? propertyView === "owners"
          ? organisationType === "PROPERTY_MANAGEMENT_COMPANY" ? "Client" : "Property owner"
          : "Property" : section === "Units" ? "Unit" : "Tenant"} updated`;
        }
      }

      const result = await apiRequest<ValueRecord>(`${base}/${path}`, {
        method: editingId || section === "Settings" ? "PATCH" : "POST",
        body: JSON.stringify(payload),
      });
      if (section === "Properties" && editingId) {
        const updatedUnitLabels: string[] = [];
        for (const unit of units.filter((item) => propertyIdFrom(item) === editingId)) {
          const unitId = stringValue(unit.id, "");
          if (!unitId) continue;
          const unitPayload: ValueRecord = {};
          const readUnitField = (field: string) =>
            form[propertyUnitFormKey(unitId, field)] ?? "";
          const updateTextField = (field: string) => {
            const value = readUnitField(field).trim();
            if (value !== stringValue(unit[field], "")) unitPayload[field] = value;
          };
          updateTextField("unitNumber");
          updateTextField("floor");
          updateTextField("utilityArrangement");

          for (const field of ["bedrooms", "bathrooms"]) {
            const value = readUnitField(field).trim();
            const previousValue = stringValue(unit[field], "");
            if (value === previousValue) continue;
            unitPayload[field] = value === "" ? null : Number(value);
          }

          const sizeSqm = readUnitField("sizeSqm").trim();
          if (sizeSqm && sizeSqm !== stringValue(unit.sizeSqm, "")) {
            unitPayload.sizeSqm = sizeSqm;
          }

          const hasCurrentTenancy = tenancies.some(
            (tenancy) =>
              stringValue(nested(tenancy, "unit", "id"), "") === unitId &&
              ["ACTIVE", "UPCOMING"].includes(stringValue(tenancy.status, "")),
          );
          if (!hasCurrentTenancy) {
            for (const field of ["rentAmount", "depositAmount"]) {
              const value = readUnitField(field).trim();
              if (value && value !== stringValue(unit[field], "")) {
                unitPayload[field] = value;
              }
            }
            const status = readUnitField("status");
            if (status && status !== stringValue(unit.status, "")) {
              unitPayload.status = status;
            }
          }

          if (Object.keys(unitPayload).length === 0) continue;
          try {
            await apiRequest(`${base}/units/${unitId}`, {
              method: "PATCH",
              body: JSON.stringify(unitPayload),
            });
            updatedUnitLabels.push(stringValue(unit.unitNumber, "Rental unit"));
          } catch (unitError) {
            setRefreshKey((key) => key + 1);
            onUpdated();
            const savedUnits = updatedUnitLabels.length
              ? ` Updates for ${updatedUnitLabels.join(", ")} were also saved.`
              : "";
            const reason = unitError instanceof Error
              ? unitError.message
              : "The unit details could not be updated.";
            throw new Error(
              `Property details were saved.${savedUnits} ${stringValue(unit.unitNumber, "Rental unit")} could not be updated: ${reason}`,
            );
          }
        }
      }
      const resultKey = section === "Team" ? "member"
        : section === "Rent & Deposits" && rentMode === "charges" ? "charge"
        : section === "Rent & Deposits" && rentMode === "payments" ? "payment"
          : section === "Properties" ? "property"
            : section === "Units" ? "unit"
              : section === "Tenants" ? tenantMode === "tenancies" ? "tenancy" : "tenant"
                : section === "Leases" ? "lease"
                  : section === "Inspections" ? "inspection"
                    : section === "Expenses" ? "expense"
                      : section === "Utilities" ? "utilityBill"
                        : section === "Maintenance" ? "request"
                          : section === "Notices" ? "notice" : "";
      const created = record(result[resultKey]);
      if (typeof created.id === "string") routeId = created.id;
      if (
        section === "Tenants" &&
        tenantMode === "tenants" &&
        !editingId &&
        typeof created.id === "string"
      ) {
        setCreatedTenants((current) =>
          current.some((tenant) => tenant.id === created.id)
            ? current
            : [...current, created],
        );
      }

      if (selectedFile && section === "Leases" && routeId) {
        await uploadAndLink(selectedFile, `leases/${routeId}/documents`, {
          documentStatus: form.status === "ACTIVE" ? "SIGNED" : "PENDING",
        });
      }
      if (selectedFile && section === "Inspections" && routeId) {
        await uploadAndLink(selectedFile, `inspections/${routeId}/media`, {
          caption: selectedFile.name,
        });
      }
      if (selectedFile && section === "Expenses" && routeId) {
        await uploadAndLink(selectedFile, `expenses/${routeId}/evidence`, {});
      }
      if (selectedFile && section === "Utilities" && routeId) {
        await uploadAndLink(selectedFile, `utilities/${routeId}/evidence`, {});
      }

      setSuccess(label);
      setForm(section === "Settings" ? form : {});
      setEditingId(null);
      setSelectedFile(null);
      setFormOpen(false);
      setPaymentReviewStep(0);
      setRefreshKey((key) => key + 1);
      onUpdated();
      if (section === "Rent & Deposits" && rentMode === "payments" && routeId) {
        void downloadReceipt(routeId);
      }
    } catch (requestError) {
      setError(
        requestError instanceof TypeError
          ? "Couldn't reach the PropEase API. Check the API connection and try again."
          : requestError instanceof Error
            ? requestError.message
            : "The change could not be saved.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function removeTeamMember(row: ValueRecord) {
    const memberId =
      typeof row.userId === "string" ? row.userId : row.id;
    if (typeof memberId !== "string") return;
    const name = stringValue(nested(row, "user", "name"), stringValue(nested(row, "user", "email"), "this team member"));
    setRemovingTeamMember(true);
    setError(null);
    setSuccess(null);
    try {
      await apiRequest(`${base}/team/${memberId}`, { method: "DELETE" });
      setSuccess(`${name} removed from the workspace`);
      setTeamMemberToRemove(null);
      setRefreshKey((key) => key + 1);
      onUpdated();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The team member could not be removed.");
    } finally {
      setRemovingTeamMember(false);
    }
  }

  async function choosePlan(planSlug: string, billingCycle: string) {
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      await apiRequest(`${base}/subscription/select`, {
        method: "POST",
        body: JSON.stringify({ planSlug, billingCycle }),
      });
      setSuccess("Invoice created. Your selected plan takes effect after payment verification.");
      setRefreshKey((key) => key + 1);
      onUpdated();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The plan could not be selected.");
    } finally {
      setSaving(false);
    }
  }

  async function submitSubscriptionPayment(
    invoiceId: string,
    payment: { method: string; reference: string; amount: string; proof: File },
  ) {
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const proofFileId = await uploadFile(payment.proof);
      await apiRequest(`${base}/subscription/invoices/${invoiceId}/payments`, {
        method: "POST",
        body: JSON.stringify({
          method: payment.method,
          reference: payment.reference,
          amount: payment.amount,
          proofFileId,
        }),
      });
      setSuccess("Payment proof submitted for administrator verification.");
      setRefreshKey((key) => key + 1);
      onUpdated();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The payment proof could not be submitted.");
    } finally {
      setSaving(false);
    }
  }

  async function updateMaintenance(
    row: ValueRecord,
    status: string,
    changes: ValueRecord = {},
    invoice?: File,
    photos: File[] = [],
  ): Promise<string | null> {
    if (typeof row.id !== "string") return "Maintenance request is missing its ID.";
    setError(null);
    try {
      const invoiceFileId = invoice ? await uploadFile(invoice) : undefined;
      const completionPhotoFileIds = status === "COMPLETION_REPORTED" && photos.length
        ? await Promise.all(photos.map((file) => uploadFile(file)))
        : [];
      await apiRequest(`${base}/maintenance/${row.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          status,
          ...changes,
          ...(invoiceFileId ? { invoiceFileId } : {}),
          ...(completionPhotoFileIds.length ? { completionPhotoFileIds } : {}),
        }),
      });
      setSuccess(
        typeof changes.assignedPersonName === "string" && changes.assignedPersonName.trim()
          ? "Worker assigned; the contact details and note are now visible in the tenant portal."
          : "Maintenance status updated",
      );
      setRefreshKey((key) => key + 1);
      onUpdated();
      return null;
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : "Status update failed.";
      setError(message);
      return message;
    }
  }

  async function submitInspectionReport(
    inspection: ValueRecord,
    report: { reportNotes: string; items: ValueRecord[]; photos: File[] },
  ): Promise<boolean> {
    if (typeof inspection.id !== "string") return false;
    setError(null);
    try {
      const photoFileIds = await Promise.all(report.photos.map((file) => uploadFile(file)));
      await apiRequest(`${base}/inspections/${inspection.id}/report`, {
        method: "PATCH",
        body: JSON.stringify({
          reportNotes: report.reportNotes,
          items: report.items,
          ...(photoFileIds.length ? { photoFileIds } : {}),
        }),
      });
      setSuccess("Inspection report submitted for tenant review");
      setRefreshKey((key) => key + 1);
      onUpdated();
      return true;
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Inspection report could not be submitted.");
      return false;
    }
  }

  async function saveInspectionDraft(
    inspection: ValueRecord,
    report: { reportNotes: string; items: ValueRecord[]; photos: File[] },
  ): Promise<boolean> {
    if (typeof inspection.id !== "string") return false;
    setError(null);
    try {
      const photoFileIds = await Promise.all(report.photos.map((file) => uploadFile(file)));
      await apiRequest(`${base}/inspections/${inspection.id}/draft`, {
        method: "PATCH",
        body: JSON.stringify({
          reportNotes: report.reportNotes,
          items: report.items,
          ...(photoFileIds.length ? { photoFileIds } : {}),
        }),
      });
      setSuccess("Inspection draft saved");
      setRefreshKey((key) => key + 1);
      onUpdated();
      return true;
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Inspection draft could not be saved.");
      return false;
    }
  }

  async function scheduleInspection(
    inspection: ValueRecord,
    scheduledAt: string,
    inspectorId: string,
  ): Promise<boolean> {
    if (typeof inspection.id !== "string") return false;
    setError(null);
    try {
      await apiRequest(`${base}/inspections/${inspection.id}/schedule`, {
        method: "PATCH",
        body: JSON.stringify({
          scheduledAt: new Date(scheduledAt).toISOString(),
          ...(inspectorId ? { inspectorId } : {}),
        }),
      });
      setSuccess("Inspection scheduled and tenant notified");
      setRefreshKey((key) => key + 1);
      onUpdated();
      return true;
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Inspection could not be scheduled.");
      return false;
    }
  }

  async function reviewInspection(inspection: ValueRecord, reviewNotes: string) {
    if (typeof inspection.id !== "string") return;
    setError(null);
    try {
      await apiRequest(`${base}/inspections/${inspection.id}/review`, {
        method: "PATCH",
        body: JSON.stringify({ reviewNotes }),
      });
      setSuccess("Inspection report reviewed and completed");
      setRefreshKey((key) => key + 1);
      onUpdated();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Inspection report could not be reviewed.");
    }
  }

  async function startInspection(inspection: ValueRecord) {
    if (typeof inspection.id !== "string") return;
    setError(null);
    try {
      await apiRequest(`${base}/inspections/${inspection.id}/start`, { method: "POST" });
      setSuccess("Inspection started. Record findings and photos when ready.");
      setRefreshKey((key) => key + 1);
      onUpdated();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Inspection could not be started.");
    }
  }

  async function createMaintenanceFromInspection(item: ValueRecord) {
    if (typeof item.id !== "string") return;
    const description = await requestText({
      title: "Create maintenance request",
      description: "Add details for the repair created from this inspection finding.",
      label: "Request description",
      multiline: true,
    });
    if (description === null) return;
    setError(null);
    try {
      await apiRequest(`${base}/inspection-items/${item.id}/maintenance`, {
        method: "POST",
        body: JSON.stringify({ description: description.trim() || undefined }),
      });
      setSuccess("Maintenance request created from inspection finding");
      setRefreshKey((key) => key + 1);
      onUpdated();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Maintenance request could not be created.");
    }
  }

  async function sendMaintenanceAccess(tenancy: ValueRecord) {
    if (typeof tenancy.id !== "string") return;
    setError(null);
    try {
      const result = await apiRequest<{ sent: boolean }>(
        `${base}/tenancies/${tenancy.id}/maintenance-access`,
        { method: "POST" },
      );
      if (!result.sent) {
        setError("Add an email address to this tenant record before sending maintenance access.");
        return;
      }
      setSuccess("A secure maintenance access link was emailed to the tenant.");
      setRefreshKey((key) => key + 1);
      onUpdated();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Maintenance access could not be sent.");
    }
  }

  async function updateLeaseStatus(row: ValueRecord, status: string) {
    if (typeof row.id !== "string") return;
    const body: ValueRecord = { status };
    if (status === "ACTIVE") {
      const signedAt = await requestText({
        title: "Activate lease",
        description: "Enter the date the lease was signed.",
        label: "Signed date",
        initialValue: new Date().toISOString().slice(0, 10),
        type: "date",
        required: true,
      });
      if (!signedAt) return;
      body.signedAt = `${signedAt}T00:00:00.000Z`;
    }
    setError(null);
    try {
      await apiRequest(`${base}/leases/${row.id}/status`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      setSuccess("Lease status updated");
      setRefreshKey((key) => key + 1);
      onUpdated();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The lease status could not be updated.");
    }
  }

  async function requestLeaseTermination(row: ValueRecord) {
    if (typeof row.id !== "string") return;
    const reason = await requestText({
      title: "Request lease termination",
      description: "The tenant must confirm this request using the secure link emailed to them. The lease remains active until they agree.",
      label: "Reason for termination",
      required: true,
      multiline: true,
    });
    if (!reason?.trim()) return;
    setError(null);
    try {
      await apiRequest(`${base}/leases/${row.id}/termination-requests`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
      setSuccess("Termination request sent to the tenant for confirmation.");
      setRefreshKey((key) => key + 1);
      onUpdated();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The termination request could not be sent.");
    }
  }

  async function moveOut(row: ValueRecord) {
    if (typeof row.id !== "string") return;
    const moveOutDate = await requestText({
      title: "Record move-out",
      description: "Choose the date the tenant moved out.",
      label: "Move-out date",
      initialValue: new Date().toISOString().slice(0, 10),
      type: "date",
      required: true,
    });
    if (!moveOutDate) return;
    setError(null);
    try {
      await apiRequest(`${base}/tenancies/${row.id}/move-out`, {
        method: "PATCH",
        body: JSON.stringify({ moveOutDate }),
      });
      setSuccess("Move-out recorded. The tenancy history has been retained.");
      setRefreshKey((key) => key + 1);
      onUpdated();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The move-out could not be recorded.");
    }
  }

  async function archiveRecord() {
    if (!recordToArchive || typeof recordToArchive.row.id !== "string") return;
    setArchivingRecord(true);
    setError(null);
    try {
      await apiRequest(
        `${base}/${recordToArchive.kind === "tenant" ? "tenants" : "units"}/${recordToArchive.row.id}/archive`,
        { method: "PATCH" },
      );
      setSuccess(
        `${recordToArchive.kind === "tenant" ? "Tenant" : "Unit"} archived. Historical records have been retained.`,
      );
      setRecordToArchive(null);
      setRefreshKey((key) => key + 1);
      onUpdated();
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : `The ${recordToArchive.kind} could not be archived.`,
      );
    } finally {
      setArchivingRecord(false);
    }
  }

  async function applyReport() {
    setError(null);
    const params = new URLSearchParams();
    if (form.from) params.set("from", form.from);
    if (form.to) params.set("to", form.to);
    if (form.ownerId) params.set("ownerId", form.ownerId);
    try {
      const query = params.toString() ? `?${params.toString()}` : "";
      const report = await apiRequest<ValueRecord>(`${base}/reports/financial${query}`);
      setData((current) => ({ ...current, report }));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The report could not be loaded.");
    }
  }

  async function reverseRecord(path: string, reason: string) {
    if (!reason.trim()) return;
    setError(null);
    try {
      await apiRequest(`${base}/${path}`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
      setSuccess("Record reversed and kept in the audit history");
      setRefreshKey((key) => key + 1);
      onUpdated();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The reversal failed.");
    }
  }

  async function requestReversal(path: string) {
    const reason = await requestText({
      title: "Reverse record",
      description: "This action will be recorded in the audit history.",
      label: "Reason for reversal",
      required: true,
      multiline: true,
    });
    if (reason?.trim()) await reverseRecord(path, reason);
  }

  async function downloadFile(fileId: string) {
    try {
      const result = await apiRequest<{ downloadUrl: string }>(
        `/organisations/${organisationId}/files/${fileId}/download-url`,
      );
      const link = document.createElement("a");
      link.href = result.downloadUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.click();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The document could not be downloaded.");
    }
  }

  async function downloadSignedAgreement(leaseId: string) {
    try {
      const request = () => fetch(
        `${apiBaseUrl}/organisations/${organisationId}/landlord/leases/${leaseId}/signed-agreement`,
        { credentials: "include" },
      );
      let response = await request();
      if (response.status === 401 && await refreshSession()) response = await request();
      if (!response.ok) {
        const body = await response.json().catch(() => undefined) as ApiError | undefined;
        const message = Array.isArray(body?.message) ? body.message.join(". ") : body?.message;
        throw new Error(message || `Download failed (${response.status})`);
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = "signed-lease-agreement.pdf";
      link.click();
      URL.revokeObjectURL(url);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The signed agreement could not be downloaded.");
    }
  }

  const canManageRecords = ["OWNER", "ADMIN", "MANAGER"].includes(role);
  const canManageFinancialRecords = [
    "OWNER",
    "ADMIN",
    "MANAGER",
  ].includes(role);
  const canCreateProperties = ["OWNER", "ADMIN", "MANAGER"].includes(role);
  const canManageCurrentRecords =
    section === "Team"
      ? ["OWNER", "ADMIN"].includes(role)
      : section === "Rent & Deposits" || section === "Expenses" || section === "Utilities"
        ? canManageFinancialRecords
        : canManageRecords;
  const canManageSettings = ["OWNER", "ADMIN"].includes(role);
  const settingsAuditLogs = rowsFor(record(data.settings), "auditLogs");
  const filteredSettingsAuditLogs = settingsAuditLogs.filter((log) => {
    const actor = record(log.user);
    const searchable = [
      log.action,
      log.entityType,
      log.entityId,
      actor.name,
      actor.email,
      log.createdAt,
    ].map((value) => stringValue(value, "")).join(" ").toLowerCase();
    const matchesSearch = searchable.includes(auditSearch.trim().toLowerCase());
    const matchesCategory =
      auditCategory === "all" || settingsAuditCategory(log) === auditCategory;
    return matchesSearch && matchesCategory;
  });
  const settingsAuditPageSize = 10;
  const settingsAuditTotalPages = Math.max(
    1,
    Math.ceil(filteredSettingsAuditLogs.length / settingsAuditPageSize),
  );
  const currentSettingsAuditPage = Math.min(auditPage, settingsAuditTotalPages);
  const visibleSettingsAuditLogs = filteredSettingsAuditLogs.slice(
    (currentSettingsAuditPage - 1) * settingsAuditPageSize,
    currentSettingsAuditPage * settingsAuditPageSize,
  );
  const passwordValidationMessage = passwordValidationError ??
    (passwordForm.newPassword && passwordForm.newPassword.length < 8
      ? "New password must contain at least 8 characters."
      : passwordForm.confirmPassword &&
          passwordForm.newPassword !== passwordForm.confirmPassword
        ? "New password and confirmation do not match."
        : null);
  async function saveAccountProfile(event: FormEvent<HTMLFormElement>): Promise<boolean> {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const result = await apiRequest<{ message?: string }>("/auth/profile", {
        method: "PATCH",
        body: JSON.stringify(profileForm),
      });
      setAccountProfile((current) => ({ ...current, ...profileForm }));
      setEditingSettingsCard(null);
      setSuccess(result.message ?? "Profile saved");
      setRefreshKey((key) => key + 1);
      onUpdated();
      return true;
    } catch (requestError) {
      setError(
        requestError instanceof TypeError
          ? "Couldn't reach the PropEase API. Check the API connection and try again."
          : requestError instanceof Error
            ? requestError.message
            : "Your profile could not be saved.",
      );
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function saveAccountName(event: FormEvent<HTMLFormElement>): Promise<boolean> {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const profile = {
        name: profileForm.name.trim(),
        email: stringValue(accountProfile.email, ""),
        ...(typeof accountProfile.phone === "string"
          ? { phone: accountProfile.phone }
          : {}),
        ...(typeof accountProfile.idOrPassportNumber === "string"
          ? { idOrPassportNumber: accountProfile.idOrPassportNumber }
          : {}),
        ...(typeof accountProfile.idPlaceOfIssue === "string"
          ? { idPlaceOfIssue: accountProfile.idPlaceOfIssue }
          : {}),
      };
      const result = await apiRequest<{ message?: string }>("/auth/profile", {
        method: "PATCH",
        body: JSON.stringify(profile),
      });
      setAccountProfile((current) => ({ ...current, name: profile.name }));
      setSuccess(result.message ?? "Account name saved");
      setRefreshKey((key) => key + 1);
      onUpdated();
      return true;
    } catch (requestError) {
      setError(
        requestError instanceof TypeError
          ? "Couldn't reach the PropEase API. Check the API connection and try again."
          : requestError instanceof Error
            ? requestError.message
            : "Your account name could not be saved.",
      );
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function uploadProfileImage(file: File): Promise<boolean> {
    if (
      !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
      file.size < 1 ||
      file.size > 5 * 1024 * 1024
    ) {
      setError("Choose a JPEG, PNG, or WebP image no larger than 5 MB.");
      return false;
    }

    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const { uploadUrl } = await apiRequest<{ uploadUrl: string }>(
        "/auth/profile/avatar/upload-url",
        {
          method: "POST",
          body: JSON.stringify({ mimeType: file.type, sizeBytes: file.size }),
        },
      );
      const uploadResponse = await fetch(uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
      });
      if (!uploadResponse.ok) {
        throw new Error("The profile picture upload did not complete.");
      }

      await apiRequest("/auth/profile/avatar/complete", { method: "POST" });
      const { downloadUrl } = await apiRequest<{ downloadUrl: string | null }>(
        "/auth/profile/avatar/download-url",
      );
      setProfileImageUrl(downloadUrl);
      onProfileImageUrlChange(downloadUrl);
      setProfileImageError(null);
      setSuccess("Profile picture updated");
      onUpdated();
      return true;
    } catch (requestError) {
      setError(
        requestError instanceof TypeError
          ? "Couldn't reach the PropEase API. Check the API connection and try again."
          : requestError instanceof Error
            ? requestError.message
            : "Your profile picture could not be saved.",
      );
      return false;
    } finally {
      setSaving(false);
    }
  }
  async function savePassword(event: FormEvent<HTMLFormElement>): Promise<boolean> {
    event.preventDefault();
    if (passwordForm.newPassword.length < 8) {
      setPasswordValidationError("New password must contain at least 8 characters.");
      return false;
    }
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      setPasswordValidationError("New password and confirmation do not match.");
      return false;
    }
    setPasswordValidationError(null);
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const result = await apiRequest<{ message?: string }>("/auth/password", {
        method: "PATCH",
        body: JSON.stringify({
          currentPassword: passwordForm.currentPassword,
          newPassword: passwordForm.newPassword,
        }),
      });
      setPasswordForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
      setEditingSettingsCard(null);
      setSuccess(result.message ?? "Password updated successfully");
      setRefreshKey((key) => key + 1);
      onUpdated();
      return true;
    } catch (requestError) {
      setError(
        requestError instanceof TypeError
          ? "Couldn't reach the PropEase API. Check the API connection and try again."
          : requestError instanceof Error
            ? requestError.message
            : "Your password could not be updated.",
      );
      return false;
    } finally {
      setSaving(false);
    }
  }
  async function saveWorkspaceSettings(
    payload: Record<string, string>,
    successMessage: string,
  ): Promise<boolean> {
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      await apiRequest(`${base}/settings`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      setEditingSettingsCard(null);
      setSuccess(successMessage);
      setRefreshKey((key) => key + 1);
      onUpdated();
      return true;
    } catch (requestError) {
      setError(
        requestError instanceof TypeError
          ? "Couldn't reach the PropEase API. Check the API connection and try again."
          : requestError instanceof Error
            ? requestError.message
            : "Settings could not be saved.",
      );
      return false;
    } finally {
      setSaving(false);
    }
  }
  async function savePaymentSettings(event: FormEvent<HTMLFormElement>): Promise<boolean> {
    event.preventDefault();
    return saveWorkspaceSettings(
      {
        landlordPaymentMethod: form.landlordPaymentMethod ?? "",
        landlordBankName: form.landlordBankName ?? "",
        landlordBankAccount: form.landlordBankAccount ?? "",
        landlordBankAccountOwner: form.landlordBankAccountOwner ?? "",
      },
      "Payment settings saved",
    );
  }
  async function saveDefaultOwnerDetails(event: FormEvent<HTMLFormElement>): Promise<boolean> {
    event.preventDefault();
    return saveWorkspaceSettings(
      {
        landlordLegalName: form.landlordLegalName ?? "",
        landlordId: form.landlordId ?? "",
        landlordIdPlace: form.landlordIdPlace ?? "",
        landlordTel: form.landlordTel ?? "",
        landlordApprovalEmail: form.landlordApprovalEmail ?? "",
      },
      "Default property owner details saved",
    );
  }
  async function saveOrganisationSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    return saveWorkspaceSettings(
      {
        name: form.name ?? "",
        country: form.country ?? "",
        currency: form.currency ?? "",
      },
      "Organisation settings saved",
    );
  }
  async function saveLandlordProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    return saveWorkspaceSettings(
      {
        landlordLegalName: form.landlordLegalName ?? "",
        landlordId: form.landlordId ?? "",
        landlordIdPlace: form.landlordIdPlace ?? "",
        landlordTel: form.landlordTel ?? "",
        landlordApprovalEmail: form.landlordApprovalEmail ?? "",
        landlordPaymentMethod: form.landlordPaymentMethod ?? "",
        landlordBankName: form.landlordBankName ?? "",
        landlordBankAccount: form.landlordBankAccount ?? "",
        landlordBankAccountOwner: form.landlordBankAccountOwner ?? "",
      },
      "Landlord profile saved",
    );
  }
  function cancelSettingsEdit(card: SettingsEditCard) {
    const settings = record(record(data.settings).organisation);
    if (card === "profile") {
      setProfileForm({
        name: stringValue(accountProfile.name, ""),
        email: stringValue(accountProfile.email, ""),
        phone: stringValue(accountProfile.phone, ""),
        idOrPassportNumber: stringValue(
          accountProfile.idOrPassportNumber,
          organisationType === "LANDLORD" ? stringValue(settings.landlordId, "") : "",
        ),
        idPlaceOfIssue: stringValue(
          accountProfile.idPlaceOfIssue,
          organisationType === "LANDLORD" ? stringValue(settings.landlordIdPlace, "") : "",
        ),
      });
    } else if (card === "security") {
      setPasswordForm({
        currentPassword: "",
        newPassword: "",
        confirmPassword: "",
      });
      setPasswordValidationError(null);
    } else if (card === "payment") {
      setForm((current) => ({
        ...current,
        landlordPaymentMethod: stringValue(settings.landlordPaymentMethod, ""),
        landlordBankName: stringValue(settings.landlordBankName, ""),
        landlordBankAccount: stringValue(settings.landlordBankAccount, ""),
        landlordBankAccountOwner: stringValue(
          settings.landlordBankAccountOwner,
          "",
        ),
      }));
    } else {
      setForm((current) => ({
        ...current,
        landlordLegalName: stringValue(settings.landlordLegalName, ""),
        landlordId: stringValue(settings.landlordId, ""),
        landlordIdPlace: stringValue(settings.landlordIdPlace, ""),
        landlordTel: stringValue(settings.landlordTel, ""),
        landlordApprovalEmail: stringValue(settings.landlordApprovalEmail, ""),
      }));
    }
    setEditingSettingsCard(null);
  }
  function autofillOwnerDetailsFromUserProfile() {
    setForm((current) => ({
      ...current,
      landlordLegalName: profileForm.name || current.landlordLegalName || "",
      landlordId: profileForm.idOrPassportNumber || current.landlordId || "",
      landlordIdPlace: profileForm.idPlaceOfIssue || current.landlordIdPlace || "",
      landlordTel: profileForm.phone || current.landlordTel || "",
      landlordApprovalEmail: profileForm.email || current.landlordApprovalEmail || "",
    }));
    setEditingSettingsCard("owner");
  }
  const canCreateCurrentRecord =
    canManageCurrentRecords &&
    (section !== "Properties" ||
      (propertyView === "properties"
        ? canCreateProperties
        : propertyView === "owners" && canManagePropertyOwners));
  const canUpdateMaintenance =
    canManageRecords || role === "MAINTENANCE_STAFF";
  const sectionItemName = section === "Properties" && propertyView === "owners"
    ? organisationType === "PROPERTY_MANAGEMENT_COMPANY" ? "client" : "property owner"
    : section.toLowerCase().replace(/ies$/, "y").replace(/s$/, "");
  const title = section === "Team" && teamDirectoryView === "tenants"
    ? "Tenants"
    : section === "Properties" && propertyView === "owners"
      ? organisationType === "PROPERTY_MANAGEMENT_COMPANY" ? "Clients" : "Property owners"
      : section === "Properties" && propertyView === "client-properties"
        ? selectedClient ? `${stringValue(selectedClient.owner.name)} · Properties` : "Client properties"
        : section === "Rent & Deposits"
          ? role === "ACCOUNTANT" ? "Tenant payments" : "Rent & deposits"
          : section;
  const formActionLabel = section === "Properties"
    ? propertyView === "owners"
      ? organisationType === "PROPERTY_MANAGEMENT_COMPANY" ? "Add client" : "Add property owner"
      : "Add property"
    : section === "Units"
      ? "Add unit"
      : section === "Tenants"
        ? tenantMode === "tenancies" ? "Create tenancy" : "Add tenant"
        : section === "Leases"
          ? "Add lease"
          : section === "Inspections"
            ? "Record inspection"
            : section === "Rent & Deposits"
              ? rentMode === "charges" ? "Create rent charge" : rentMode === "payments" ? "Record payment" : "Record deposit transaction"
              : section === "Expenses"
                ? "Add expense"
                : section === "Utilities"
                  ? "Add utility bill"
                  : section === "Maintenance"
                    ? "Create request"
                    : section === "Notices" ? "Create notice" : `Add ${sectionItemName}`;
  const formTitle = editingId ? `Edit ${sectionItemName}` : formActionLabel;
  const FormIcon = sectionIcons[section];
  const portfolioToday = new Date().toISOString().slice(0, 10);
  const currentRentPeriod = portfolioToday.slice(0, 7);
  const selectedRentPeriod = rentPeriod || currentRentPeriod;
  const selectedRentRange = rentPeriodDateRange(selectedRentPeriod) ??
    rentPeriodDateRange(currentRentPeriod)!;
  const leaseExpiringCutoff = new Date(
    Date.now() + 60 * 24 * 60 * 60 * 1000,
  )
    .toISOString()
    .slice(0, 10);
  function getUnitLedgerDetails(unit: ValueRecord): UnitLedgerDetails {
    const unitId = stringValue(unit.id, "");
    const unitTenancies = tenancies.filter(
      (tenancy) => stringValue(nested(tenancy, "unit", "id"), "") === unitId,
    );
    const activeTenancy =
      unitTenancies.find((tenancy) => tenancy.status === "ACTIVE") ?? null;
    const upcomingTenancy =
      unitTenancies.find((tenancy) => tenancy.status === "UPCOMING") ?? null;
    const periodCharge = charges.find(
      (charge) =>
        stringValue(charge.period, "") === selectedRentPeriod &&
        charge.status !== "VOID" &&
        unitTenancies.some(
          (item) => stringValue(item.id, "") === stringValue(nested(charge, "tenancy", "id"), ""),
        ),
    );
    const periodChargeTenancy = unitTenancies.find(
      (item) => stringValue(item.id, "") === stringValue(nested(periodCharge, "tenancy", "id"), ""),
    ) ?? null;
    const periodTenancy = unitTenancies
      .filter((item) => {
        const moveInDate = stringValue(item.moveInDate, "").slice(0, 10);
        const moveOutDate = stringValue(item.moveOutDate, "").slice(0, 10);
        return (
          moveInDate <= selectedRentRange.end &&
          (!moveOutDate || moveOutDate >= selectedRentRange.start)
        );
      })
      .sort((left, right) =>
        stringValue(right.moveInDate, "").localeCompare(stringValue(left.moveInDate, "")),
      )[0] ?? null;
    const tenancy = selectedRentPeriod === currentRentPeriod
      ? activeTenancy ?? upcomingTenancy ?? periodChargeTenancy
      : periodChargeTenancy ?? periodTenancy ?? activeTenancy ?? upcomingTenancy;
    const tenancyId = stringValue(tenancy?.id, "");
    const unitLeases = leases.filter(
      (lease) =>
        stringValue(nested(lease, "tenancy", "id"), "") === tenancyId,
    );
    const activeLease = unitLeases.find(
      (lease) =>
        lease.status === "ACTIVE" &&
        stringValue(lease.startDate, "").slice(0, 10) <= portfolioToday &&
        stringValue(lease.endDate, "").slice(0, 10) >= portfolioToday,
    );
    const periodLease = unitLeases
      .filter(
        (lease) =>
          ["ACTIVE", "EXPIRED", "TERMINATED"].includes(stringValue(lease.status, "")) &&
          stringValue(lease.startDate, "").slice(0, 10) <= selectedRentRange.end &&
          stringValue(lease.endDate, "").slice(0, 10) >= selectedRentRange.start,
      )
      .sort((left, right) =>
        stringValue(right.startDate, "").localeCompare(stringValue(left.startDate, "")),
      )[0];
    const changeRequestLease = unitLeases.find(
      (lease) => lease.status === "CHANGES_REQUESTED",
    );
    const pendingReviewLease = unitLeases.find(
      (lease) => lease.status === "PENDING_TENANT_REVIEW",
    );
    const relevantLease =
      selectedRentPeriod === currentRentPeriod
        ? changeRequestLease ?? pendingReviewLease ?? activeLease ?? periodLease
        : periodLease ?? changeRequestLease ?? pendingReviewLease ?? activeLease ??
          unitLeases.find((lease) =>
            ["TENANT_ACCEPTED", "TENANT_DECLINED", "DRAFT"].includes(
              stringValue(lease.status, ""),
            ),
          );
    const periodCharges = charges.filter(
      (charge) =>
        stringValue(nested(charge, "tenancy", "id"), "") === tenancyId &&
        stringValue(charge.period, "") === selectedRentPeriod &&
        charge.status !== "VOID",
    );
    const balance = periodCharges.reduce(
      (sum, charge) => sum + amountMinorUnits(charge.balance),
      BigInt(0),
    );
    const rentStatusResult = portfolioRentStatus(
      periodCharges,
      tenancy ? 1 : 0,
      portfolioToday,
    );
    // Unpaid rent from months before the selected one, so a tenant who still
    // owes last month is not shown as fine once a new month begins.
    const priorArrears = tenancyId
      ? charges
          .filter(
            (charge) =>
              stringValue(nested(charge, "tenancy", "id"), "") === tenancyId &&
              charge.status !== "VOID" &&
              stringValue(charge.period, "") < selectedRentPeriod,
          )
          .reduce((sum, charge) => sum + amountMinorUnits(charge.balance), BigInt(0))
      : BigInt(0);
    const deposit = deposits.find(
      (item) =>
        stringValue(nested(item, "tenancy", "id"), "") === tenancyId,
    );
    const openMaintenance = rowsFor(data, "requests").filter(
      (request) =>
        stringValue(nested(request, "unit", "id"), "") === unitId &&
        !["COMPLETED", "REJECTED"].includes(stringValue(request.status, "")),
    );
    const leaseEndDate = stringValue(relevantLease?.endDate, "");
    const activeLeaseEndDate = stringValue(activeLease?.endDate, "");

    return {
      unit,
      unitId,
      tenancy,
      activeTenancy,
      upcomingTenancy,
      occupied: Boolean(activeTenancy) || unit.status === "OCCUPIED",
      vacant:
        unit.status === "AVAILABLE" &&
        !activeTenancy &&
        !upcomingTenancy,
      tenantName: stringValue(nested(tenancy, "tenant", "legalName"), ""),
      tenantProfilePhotoFileId: stringValue(
        nested(tenancy, "tenant", "profilePhotoFileId"),
        "",
      ),
      tenantPhone: stringValue(nested(tenancy, "tenant", "phone"), ""),
      leaseStatus: stringValue(relevantLease?.status, ""),
      leaseEndDate,
      expiring:
        Boolean(activeLease) &&
        Boolean(activeLeaseEndDate) &&
        activeLeaseEndDate.slice(0, 10) >= portfolioToday &&
        activeLeaseEndDate.slice(0, 10) <= leaseExpiringCutoff,
      rentAmount: amountMinorUnits(
        periodCharges[0]?.amount ??
          relevantLease?.rentAmount ??
          activeLease?.rentAmount ??
          unitLeases.find((lease) => lease.status === "TENANT_ACCEPTED")?.rentAmount ??
          unit.rentAmount,
      ),
      balance,
      priorArrears,
      rentStatus: rentStatusResult.status,
      rentStatusDetail: rentStatusResult.detail,
      depositHeld: amountMinorUnits(deposit?.heldBalance ?? deposit?.receivedAmount),
      depositRequired: amountMinorUnits(deposit?.requiredAmount),
      openMaintenance,
    };
  }
  const actionProperty = propertyAction
    ? properties.find((property) => stringValue(property.id, "") === propertyAction.propertyId) ?? null
    : null;
  const actionUnit = propertyAction && "unitId" in propertyAction
    ? units.find((unit) => stringValue(unit.id, "") === propertyAction.unitId) ?? null
    : null;
  const actionUnitDetails = actionUnit ? getUnitLedgerDetails(actionUnit) : null;
  const actionPropertyRow = propertyAction
    ? portfolioRows.find((row) => row.propertyId === propertyAction.propertyId)
    : undefined;
  const actionUnitId =
    propertyAction && "unitId" in propertyAction ? propertyAction.unitId : undefined;
  const actionAttentionItems = actionPropertyRow?.attentionItems.filter((item) =>
    !actionUnitId || item.unitId === actionUnitId,
  ) ?? [];
  const actionNeededItems = (actionPropertyRow?.actionItems.filter((item) =>
    !actionUnitId || item.unitId === actionUnitId,
  ) ?? []).sort((left, right) =>
    Number(right.tone === "urgent") - Number(left.tone === "urgent"),
  );

  if (
    loading &&
    section === "Properties" &&
    propertyAction?.type === "manage-property" &&
    actionProperty
  ) {
    return (
      <div className="landlord-section is-properties-section is-property-action-page">
        <div className="property-workspace-page property-page-overlay">
          <section
            className="landlord-form-modal property-workspace-panel property-setup-drawer property-action-drawer property-manage-drawer"
            aria-busy="true"
            aria-labelledby="property-action-drawer-title"
          >
            <div className="property-manage-header">
              <div className="property-manage-heading">
                <span className="property-manage-kicker">PROPERTY WORKSPACE</span>
                <div className="property-manage-title-row">
                  <button
                    type="button"
                    className="property-manage-back-action"
                    aria-label="Back to properties"
                    onClick={closePropertyAction}
                  >
                    <ChevronLeft size={17} aria-hidden="true" />
                  </button>
                  {Boolean(actionProperty.photoFileId) && (
                    <OrganisationFileImage
                      organisationId={organisationId}
                      fileId={actionProperty.photoFileId}
                      alt={`${stringValue(actionProperty.name, "Property")} profile image`}
                      className="property-manage-profile-image"
                      fetchPriority="high"
                    />
                  )}
                  <h2 id="property-action-drawer-title">
                    {stringValue(actionProperty.name, "Property")}
                    <span>{stringValue(actionProperty.type, "PROPERTY").replaceAll("_", " ")}</span>
                    <span className={`property-manage-status is-${stringValue(actionProperty.status, "ACTIVE").toLowerCase()}`}>
                      <i aria-hidden="true" />
                      {stringValue(actionProperty.status, "ACTIVE").replaceAll("_", " ")}
                    </span>
                  </h2>
                </div>
                <p>{stringValue(actionProperty.address, "Location not provided")}</p>
              </div>
            </div>
            <WorkspaceContentSkeleton section="Properties" />
          </section>
        </div>
      </div>
    );
  }

  const normalizedSettingsSearch = settingsSearch.trim().toLowerCase();
  const filteredSettingsNavigationGroups = settingsNavigationGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) =>
        `${item.label} ${item.keywords}`
          .toLowerCase()
          .includes(normalizedSettingsSearch),
      ),
    }))
    .filter((group) => group.items.length > 0);

  function exportSettingsAuditCsv() {
    const escapeCsv = (value: string) => `"${value.replaceAll('"', '""')}"`;
    const csvRows = [
      ["Activity", "Category", "Resource ID", "Actor", "Email", "Date"],
      ...filteredSettingsAuditLogs.map((log) => {
        const actor = record(log.user);
        return [
          auditActionLabel(log.action),
          settingsAuditCategory(log),
          stringValue(log.entityId, ""),
          stringValue(actor.name, stringValue(actor.email, "System")),
          stringValue(actor.email, ""),
          stringValue(log.createdAt, ""),
        ];
      }),
    ];
    const blob = new Blob(
      [csvRows.map((row) => row.map(escapeCsv).join(",")).join("\r\n")],
      { type: "text/csv;charset=utf-8" },
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `propease-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  if (isSettingsSection(section)) {
    return (
      <div className="landlord-section is-settings-section">
        <SettingsPage
          role={role}
          organisationType={organisationType}
          loading={loading}
          saving={saving}
          accountProfile={accountProfile}
          profileImageUrl={profileImageUrl}
          profileImageError={profileImageError ?? profileImageLoadError}
          profileForm={profileForm}
          onProfileFieldChange={(field, value) =>
            setProfileForm((current) => ({ ...current, [field]: value }))
          }
          passwordForm={passwordForm}
          onPasswordFieldChange={(field, value) => {
            setPasswordValidationError(null);
            setPasswordForm((current) => ({ ...current, [field]: value }));
          }}
          showPasswords={showSettingsPasswords}
          onToggleShowPasswords={() =>
            setShowSettingsPasswords((visible) => !visible)
          }
          passwordValidationMessage={passwordValidationMessage}
          workspaceForm={form}
          savedWorkspace={record(record(data.settings).organisation)}
          onWorkspaceFieldChange={updateField}
          auditLogs={rowsFor(record(data.settings), "auditLogs")}
          onSaveProfile={saveAccountProfile}
          onSaveAccountName={saveAccountName}
          onUploadProfileImage={uploadProfileImage}
          onSavePassword={savePassword}
          onSavePayment={savePaymentSettings}
          onSaveOwnerDetails={saveDefaultOwnerDetails}
        />
        {loadError && <div className="landlord-alert is-error" role="alert">{loadError}</div>}
        {(error || success) && (
          <div
            className={`landlord-alert landlord-feedback-toast${!error ? " is-settings-toast" : ""} ${error ? "is-error" : "is-success"}`}
            role={error ? "alert" : "status"}
          >
            {success && <Check size={16} aria-hidden="true" />}
            <span>{error ?? success}</span>
            <button
              type="button"
              className="landlord-feedback-dismiss"
              aria-label="Dismiss notification"
              onClick={() => {
                setError(null);
                setSuccess(null);
              }}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className={`landlord-section${section === "Properties" ? " is-properties-section" : ""}${propertyAction?.type === "manage-property" || propertyAction?.type === "manage" ? " is-property-action-page" : ""}`}
    >
      {section !== "Settings" && (section !== "Properties" || propertyView !== "properties") && (
      <div className="dashboard-heading-row">
        <div>
          {section !== "Team" && (
            <span className="dashboard-date">PROPEASE WORKSPACE</span>
          )}
          <h1>{title}</h1>
          {section === "Team" ? (
            <p>
              {teamDirectoryView === "team"
                ? "Manage workspace members, roles, and access."
                : "Review tenant contacts and their assigned properties and units."}
            </p>
          ) : section === "Properties" ? (
            <p>
              {propertyView === "client-properties"
                ? "Review this client’s property occupancy, rent collection and outstanding balances."
                : propertyView === "owners"
                  ? "Manage clients and review the performance of their managed properties."
                  : role === "MAINTENANCE_STAFF"
                ? "Review and update your assigned property maintenance requests."
                : "Manage your properties, units, tenants and financial performance."}
            </p>
          ) : null}
        </div>
        <div className="properties-heading-actions">
          {section === "Team" && teamDirectoryView === "team" && canCreateCurrentRecord && (
            <button
              className="dashboard-primary-button landlord-add-record-button is-team-add-button"
              ref={addButtonRef}
              type="button"
              onClick={() => openForm()}
            >
              <Plus size={16} /> Add team
            </button>
          )}
          {section === "Team" && teamDirectoryView === "tenants" && (
            <span className="landlord-team-tenant-count">
              {rowsFor(data, "tenants").length} {rowsFor(data, "tenants").length === 1 ? "tenant" : "tenants"}
            </span>
          )}
          {section === "Properties" && propertyView === "client-properties" && (
            <button
              className="dashboard-secondary-button"
              type="button"
              onClick={() => setPropertyView("owners")}
            >
              <ChevronLeft size={15} /> Back to clients
            </button>
          )}
          {section === "Properties" && propertyView !== "client-properties" && canCreateCurrentRecord && (
            <button
              className="dashboard-primary-button landlord-add-record-button"
              ref={addButtonRef}
              type="button"
              onClick={() => setPropertySetupOpen(true)}
            >
              <Plus size={16} /> {propertyView === "owners"
                ? organisationType === "PROPERTY_MANAGEMENT_COMPANY" ? "Add client" : "Add property owner"
                : "Add Property"}
            </button>
          )}
          <button
            className="dashboard-secondary-button"
            type="button"
            onClick={() => setRefreshKey((key) => key + 1)}
            disabled={loading}
          >
            <RefreshCw size={15} /> Refresh
          </button>
        </div>
      </div>
      )}

      {loadError && <div className="landlord-alert is-error" role="alert">{loadError}</div>}
      {(error || success) && (
        <div
          className={`landlord-alert landlord-feedback-toast${section === "Settings" && !error ? " is-settings-toast" : ""} ${error ? "is-error" : "is-success"}`}
          role={error ? "alert" : "status"}
        >
          {success && <Check size={16} aria-hidden="true" />}
          <span>{error ?? success}</span>
          <button
            type="button"
            className="landlord-feedback-dismiss"
            aria-label="Dismiss notification"
            onClick={() => {
              setError(null);
              setSuccess(null);
            }}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}

      {section === "Properties" && canManagePropertyOwners && propertyView !== "client-properties" && (
        <div className="landlord-tabs" role="tablist" aria-label="Property records">
          {(["properties", "owners"] as const).map((view) => (
            <button
              className={propertyView === view ? "is-active" : ""}
              key={view}
              onClick={() => {
                setPropertyView(view);
                setForm({});
                setFormOpen(false);
                setEditingId(null);
              }}
              type="button"
              role="tab"
              aria-selected={propertyView === view}
            >
              {view === "properties" ? "Properties" : "Clients"}
            </button>
          ))}
        </div>
      )}
      {section === "Rent & Deposits" && role !== "ACCOUNTANT" && (
        <div className="landlord-tabs" role="tablist" aria-label="Rent and deposit records">
          {(["charges", "payments", "deposits"] as const).map((mode) => (
            <button
              className={rentMode === mode ? "is-active" : ""}
              key={mode}
              onClick={() => { setRentMode(mode); setForm({}); }}
              type="button"
              role="tab"
              aria-selected={rentMode === mode}
            >
              {mode === "charges"
                ? "Rent charges"
                : mode === "payments"
                  ? "Payments"
                  : "Deposits"}
            </button>
          ))}
        </div>
      )}
      {section === "Tenants" && (
        <div className="landlord-tabs" role="tablist" aria-label="Tenant records">
          {(["tenants", "tenancies"] as const).map((mode) => (
            <button
              className={tenantMode === mode ? "is-active" : ""}
              key={mode}
              onClick={() => { setTenantMode(mode); setForm({}); }}
              type="button"
              role="tab"
              aria-selected={tenantMode === mode}
            >
              {mode === "tenants" ? "Tenants" : "Tenancies"}
            </button>
          ))}
        </div>
      )}
      {section === "Team" && (
        <div className="landlord-tabs team-directory-tabs" role="tablist" aria-label="Team and tenant records">
          {(["team", "tenants"] as const).map((view) => (
            <button
              className={teamDirectoryView === view ? "is-active" : ""}
              key={view}
              onClick={() => setTeamDirectoryView(view)}
              type="button"
              role="tab"
              aria-selected={teamDirectoryView === view}
            >
              {view === "team" ? "Team" : "Tenants"}
            </button>
          ))}
        </div>
      )}

      {showWorkspaceSkeleton ? (
        <WorkspaceContentSkeleton section={section} unitDetailsOnly={unitDetailsOnly} />
      ) : section === "Properties" ? (
        role === "MAINTENANCE_STAFF" ? (
          <section className="landlord-panel landlord-records-panel">
            <div className="landlord-panel-heading">
              <div>
                <h2>Assigned maintenance requests</h2>
                <p>Review and update requests assigned to you.</p>
              </div>
            </div>
            <MaintenanceList
              rows={rowsFor(data, "requests")}
              members={[]}
              onUpdate={updateMaintenance}
              requestText={requestText}
              role={role}
            />
            {!rowsFor(data, "requests").length && (
              <p className="landlord-empty-state">No maintenance requests are assigned to you.</p>
            )}
          </section>
        ) : propertyView === "owners" ? (
          <section className="landlord-panel landlord-records-panel">
            <div className="landlord-panel-heading">
              <div><h2>Clients</h2></div>
            </div>
            <PropertyOwnerList
              rows={rowsFor(data, "propertyOwners")}
              summaries={clientSummaries}
              currency={currency}
              onManage={(owner) => {
                setSelectedClientId(stringValue(owner.id, ""));
                setPropertyView("client-properties");
              }}
              onEdit={canManagePropertyOwners ? editRecord : undefined}
            />
          </section>
        ) : propertyView === "client-properties" ? (
          selectedClient ? (
            <ClientPropertiesOverview
              summary={selectedClient}
              currency={currency}
              onManageProperty={(propertyId) => setPropertyAction({ type: "manage-property", propertyId })}
            />
          ) : (
            <div className="landlord-empty-state">
              <p>This client could not be found.</p>
              <button type="button" className="dashboard-secondary-button" onClick={() => setPropertyView("owners")}>
                <ChevronLeft size={15} /> Back to clients
              </button>
            </div>
          )

        ) : (
          <div className="properties-dashboard properties-reference-dashboard">
            <section className="property-portfolio-overview" aria-labelledby="property-portfolio-overview-title">
              <div className="property-portfolio-overview-heading">
                <div>
                  <h2 id="property-portfolio-overview-title">Portfolio Overview</h2>
                  <p>
                    {rentPeriodLabel(selectedRentPeriod)} Billing Cycle · All amounts in {currency}
                  </p>
                </div>
                <div className="property-portfolio-header-controls">
                  <label className="properties-period-picker">
                    <span>Rent month</span>
                    <span className="rent-payment-select-wrap property-rent-month-select">
                      <select
                        disabled={!hasLoadedData("charges") || !hasLoadedData("payments")}
                        value={selectedRentPeriod}
                        onChange={(event) => {
                          setRentPeriod(event.target.value);
                          setPropertyPage(1);
                        }}
                        aria-label="Rent month"
                      >
                        {rentMonthOptions.map((period) => (
                          <option key={period} value={period}>{rentPeriodLabel(period)}</option>
                        ))}
                      </select>
                      <ChevronDown size={16} aria-hidden="true" />
                    </span>
                  </label>
                  <label className="dashboard-portfolio-selector">
                    <span className="sr-only">Select portfolio property</span>
                    <select
                      aria-label="Select portfolio property"
                      value={portfolioPropertyId ?? ""}
                      onChange={(event) => onPortfolioPropertyChange?.(event.target.value)}
                    >
                      <option value="">All Properties ({properties.length})</option>
                      {properties.map((property) => (
                        <option key={stringValue(property.id, "")} value={stringValue(property.id, "")}>{stringValue(property.name)}</option>
                      ))}
                    </select>
                  </label>
                  {canCreateProperties && (
                    <button className="property-ledger-primary-action" type="button" onClick={() => setPropertySetupOpen(true)}>
                      <Plus size={15} aria-hidden="true" /> Add Property
                    </button>
                  )}
                  <button
                    className="property-ledger-refresh-action"
                    type="button"
                    aria-label="Refresh portfolio"
                    title="Refresh portfolio"
                    onClick={() => setRefreshKey((key) => key + 1)}
                  >
                    <RefreshCw size={15} aria-hidden="true" />
                  </button>
                </div>
              </div>
              <div className="property-portfolio-kpis">
                <article className="property-portfolio-kpi">
                  <div className="property-portfolio-kpi-heading">
                    <span>Portfolio Occupancy</span>
                    <span className="property-portfolio-kpi-icon"><Home size={17} aria-hidden="true" /></span>
                  </div>
                  {occupancySummaryReady ? (
                    <>
                      <strong className="tabular-nums">{occupancyRate}%</strong>
                      <p>{portfolioTotals.occupied} of {portfolioTotals.units} units</p>
                    </>
                  ) : (
                    <>
                      {progressPlaceholder(false, "portfolio occupancy", ["units", "tenancies"])}
                      <p>{progressPlaceholder(false, "unit occupancy", ["units", "tenancies"])}</p>
                    </>
                  )}
                  <div className="property-portfolio-progress" aria-label={`${occupancyRate}% occupancy`}>
                    {occupancySummaryReady
                      ? <span style={{ width: `${occupancyRate}%` }} />
                      : progressPlaceholder(false, "occupancy progress", ["units", "tenancies"])}
                  </div>
                </article>
                <article className="property-portfolio-kpi">
                  <div className="property-portfolio-kpi-heading">
                    <span>Rent Collected</span>
                    <span className="property-portfolio-kpi-icon is-positive"><Banknote size={17} aria-hidden="true" /></span>
                  </div>
                  {rentSummaryReady ? (
                    <>
                      <strong className="tabular-nums">{formatAmount(portfolioTotals.collected, currency)}</strong>
                      {portfolioTotals.expected > BigInt(0) ? (
                        <p>
                          Paid toward {rentPeriodLabel(selectedRentPeriod)} rent · of {formatAmount(portfolioTotals.expected, currency)} expected
                          <b>{collectionRate}%</b>
                        </p>
                      ) : (
                        <p>No rent expected for {rentPeriodLabel(selectedRentPeriod)}</p>
                      )}
                    </>
                  ) : (
                    <>
                      {progressPlaceholder(false, "rent collected", ["units", "tenancies", "leases", "charges"])}
                      <p>{progressPlaceholder(false, "rent collection summary", ["units", "tenancies", "leases", "charges"])}</p>
                    </>
                  )}
                  <div className="property-portfolio-progress is-positive" aria-label={`${collectionRate}% of ${rentPeriodLabel(selectedRentPeriod)} rent collected`}>
                    {rentSummaryReady
                      ? <span style={{ width: `${collectionRate}%` }} />
                      : progressPlaceholder(false, "rent collection progress", ["units", "tenancies", "leases", "charges"])}
                  </div>
                </article>
                <article className="property-portfolio-kpi">
                  <div className="property-portfolio-kpi-heading">
                    <span>Rent Outstanding</span>
                    <span className="property-portfolio-kpi-icon is-warning"><CalendarDays size={17} aria-hidden="true" /></span>
                  </div>
                  {rentSummaryReady ? (
                    <>
                      <strong className={`tabular-nums${portfolioTotals.arrears > BigInt(0) ? " is-arrears" : ""}`}>{formatAmount(portfolioTotals.arrears, currency)}</strong>
                      <p>
                        {portfolioTotals.arrears > BigInt(0)
                          ? `${formatAmount(portfolioTotals.outstanding, currency)} for ${rentPeriodLabel(selectedRentPeriod)}${portfolioTotals.arrears > portfolioTotals.outstanding ? ` · ${formatAmount(portfolioTotals.arrears - portfolioTotals.outstanding, currency)} from earlier months` : ""}`
                          : "All rent is paid up"}
                        {portfolioTotals.arrears > BigInt(0) && (
                          <button
                            type="button"
                            onClick={() => {
                              setPropertyQuickFilter("outstanding");
                              setPropertyPage(1);
                            }}
                          >
                            Filter
                          </button>
                        )}
                      </p>
                    </>
                  ) : (
                    <>
                      {progressPlaceholder(false, "rent outstanding", ["units", "tenancies", "leases", "charges"])}
                      <p>{progressPlaceholder(false, "rent balance summary", ["units", "tenancies", "leases", "charges"])}</p>
                    </>
                  )}
                </article>
                <article className="property-portfolio-kpi property-portfolio-alerts-card">
                  <div className="property-portfolio-kpi-heading">
                    <span>Ops &amp; Lease Alerts</span>
                    <span className="property-portfolio-kpi-icon is-warning"><Wrench size={17} aria-hidden="true" /></span>
                  </div>
                  <div className="property-portfolio-alert-metrics">
                    <span>
                      {operationsSummaryReady
                        ? <strong>{portfolioTotals.maintenance}</strong>
                        : progressPlaceholder(false, "maintenance count", ["units", "tenancies", "requests"])}
                      <small>tickets</small>
                    </span>
                    <span>
                      {operationsSummaryReady
                        ? <strong>{portfolioTotals.expiring}</strong>
                        : progressPlaceholder(false, "expiring lease count", ["units", "tenancies", "leases"])}
                      {operationsSummaryReady && (
                        <small>{portfolioTotals.expiring === 1 ? "lease expiring" : "leases expiring"}</small>
                      )}
                    </span>
                  </div>
                  <p>
                    Needs attention this month
                  </p>
                </article>
              </div>
            </section>
            <section className="properties-table-panel properties-github-table-panel">
              <div className="properties-table-heading properties-ledger-heading">
                <div>
                  <h2>
                    <Building2 size={19} aria-hidden="true" />
                    <span>Properties &amp; Units Ledger</span>
                    <span className="properties-count-badge">{portfolioRows.length} {portfolioRows.length === 1 ? "Property" : "Properties"}</span>
                  </h2>
                </div>
                <div className="properties-controls properties-reference-controls">
                <div className="property-ledger-quick-filters" role="group" aria-label="Filter property ledger">
                  {([
                    ["all", "All"],
                    ["outstanding", "Rent balance"],
                    ["vacant", "Vacant"],
                    ["expiring", "Expiring Soon"],
                  ] as const).map(([filter, label]) => (
                    <button
                      type="button"
                      key={filter}
                      className={propertyQuickFilter === filter ? "is-active" : ""}
                      aria-pressed={propertyQuickFilter === filter}
                      disabled={filter !== "all" && !propertyFiltersReady}
                      onClick={() => {
                        setPropertyQuickFilter(filter);
                        setPropertyPage(1);
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <label className="properties-search">
                  <Search size={16} aria-hidden="true" />
                  <input
                    type="search"
                    value={propertySearch}
                    onChange={(event) => {
                      setPropertySearch(event.target.value);
                      setPropertyPage(1);
                    }}
                    placeholder="Search property, unit, tenant"
                    aria-label="Search property, unit, or tenant"
                  />
                </label>
                {visibleMultiUnitIds.length > 0 && (
                  <button
                    type="button"
                    className="property-ledger-expand-all"
                    onClick={() =>
                      setExpandedPropertyIds(
                        allVisibleMultiUnitsExpanded
                          ? {}
                          : Object.fromEntries(
                              visibleMultiUnitIds.map((propertyId) => [propertyId, true]),
                            ),
                      )
                    }
                  >
                    {allVisibleMultiUnitsExpanded ? "Collapse all" : "Expand all"}
                  </button>
                )}
                <button
                  type="button"
                  className="properties-filter-toggle"
                  aria-expanded={showAdditionalFilters}
                  onClick={() => setShowAdditionalFilters((shown) => !shown)}
                >
                  <SlidersHorizontal size={14} /> Advanced Filters
                </button>
                {showAdditionalFilters && <div className="properties-extra-filters">
                <label className="properties-filter properties-status-filter">
                  <span>Property status</span>
                  <select
                    aria-label="Filter by property status"
                    value={propertyStatusFilter}
                    onChange={(event) => {
                      setPropertyStatusFilter(event.target.value);
                      setPropertyPage(1);
                    }}
                  >
                    <option value="all">All statuses</option>
                    {Array.from(new Set(properties.map((property) => stringValue(property.status, ""))))
                      .filter(Boolean)
                      .map((status) => <option value={status} key={status}>{status.replaceAll("_", " ")}</option>)}
                  </select>
                </label>
                <label className="properties-filter">
                  <span>Property type</span>
                  <select
                    value={propertyTypeFilter}
                    onChange={(event) => {
                      setPropertyTypeFilter(event.target.value);
                      setPropertyPage(1);
                    }}
                  >
                    <option value="all">All types</option>
                    {Array.from(new Set(properties.map((property) => stringValue(property.type, ""))))
                      .filter(Boolean)
                      .map((type) => <option value={type} key={type}>{type.replaceAll("_", " ")}</option>)}
                  </select>
                </label>
                <label className="properties-filter">
                  <span>Occupancy</span>
                  <select
                    disabled={!occupancySummaryReady}
                    value={occupancyFilter}
                    onChange={(event) => {
                      setOccupancyFilter(event.target.value);
                      setPropertyPage(1);
                    }}
                  >
                    <option value="all">Any occupancy</option>
                    <option value="occupied">Has occupied units</option>
                    <option value="vacant">Has vacant units</option>
                  </select>
                </label>
                <label className="properties-period-picker">
                  <span>Expense period</span>
                  <input
                    type="month"
                    disabled={!hasLoadedData("expenses")}
                    value={expensePeriod}
                    onChange={(event) => {
                      setExpensePeriod(event.target.value);
                      setPropertyPage(1);
                    }}
                    aria-label="Expense period"
                  />
                </label>
                <button
                  type="button"
                  className="properties-reset-button"
                  onClick={() => {
                    setPropertySearch("");
                    setPropertyTypeFilter("all");
                    setOccupancyFilter("all");
                    setPropertyStatusFilter("all");
                    setPropertyQuickFilter("all");
                    setRentPeriod(new Date().toISOString().slice(0, 7));
                    setExpensePeriod(new Date().toISOString().slice(0, 7));
                    setPropertyPage(1);
                  }}
                >
                  Reset filters
                </button>
                </div>}
                </div>
              </div>
              <div className="properties-table-scroll">
                <table className="properties-table property-ledger-table properties-github-table">
                  <thead>
                    <tr>
                      <th><span className="property-ledger-th-label"><Building2 size={14} aria-hidden="true" /> Property / Unit</span></th>
                      <th><span className="property-ledger-th-label"><Users size={14} aria-hidden="true" /> Tenant &amp; Lease</span></th>
                      <th><span className="property-ledger-th-label"><Banknote size={14} aria-hidden="true" /> Rent &amp; Payment Status · {rentPeriodLabel(selectedRentPeriod)} ({currency})</span></th>
                      <th><span className="property-ledger-th-label"><BellRing size={14} aria-hidden="true" /> Alerts &amp; Follow-up</span></th>
                      <th><span className="property-ledger-th-label">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {visiblePropertyRows.map((row) => {
                      const property = row.property;
                      const propertyId = row.propertyId;
                      const query = propertySearch.trim().toLowerCase();
                      const propertyMatchesQuery =
                        !query ||
                        `${stringValue(property.name, "")} ${stringValue(property.address, "")}`
                          .toLowerCase()
                          .includes(query);
                      const propertyUnits = units.filter(
                        (unit) =>
                          propertyIdFrom(unit) === propertyId &&
                          unit.status !== "ARCHIVED",
                      );
                      const unitSummaries = propertyUnits.map(getUnitLedgerDetails);
                      const visibleUnitSummaries = unitSummaries.filter((unit) => {
                        const matchesQuery =
                          propertyMatchesQuery ||
                          !query ||
                          `${stringValue(unit.unit.unitNumber, "")} ${unit.tenantName}`
                            .toLowerCase()
                            .includes(query);
                        const matchesQuickFilter =
                          propertyQuickFilter === "all" ||
                          (propertyQuickFilter === "outstanding" &&
                            (unit.balance > BigInt(0) ||
                              ["OVERDUE", "PARTIAL", "UNPAID"].includes(unit.rentStatus))) ||
                          (propertyQuickFilter === "vacant" && unit.vacant) ||
                          (propertyQuickFilter === "expiring" && unit.expiring);
                        return matchesQuery && matchesQuickFilter;
                      });
                      const isHouse = stringValue(property.type, "").toUpperCase() === "HOUSE";
                      const isMultiUnit = propertyUnits.length > 1;
                      const isExpanded = Boolean(expandedPropertyIds[propertyId]);
                      const occupiedUnits = unitSummaries.filter((unit) => unit.occupied).length;
                      const vacantUnits = unitSummaries.filter((unit) => unit.vacant).length;
                      const primaryUnit = unitSummaries[0];
                      const houseTenancy = isHouse
                        ? tenancies.find((tenancy) =>
                            propertyIdFrom(tenancy) === propertyId &&
                            ["ACTIVE", "UPCOMING"].includes(stringValue(tenancy.status, "")),
                          )
                        : undefined;
                      const rentStatusLabels: Record<PortfolioRow["rentStatus"], string> = {
                        PAID: "Paid",
                        PARTIAL: "Partial",
                        UNPAID: "Unpaid",
                        OVERDUE: "Overdue",
                        NOT_DUE: "Not due",
                        DUE_TODAY: "Due today",
                        NOT_CHARGED: "Not charged",
                        NO_TENANTS: "No active rent",
                      };
                      const propertyRentStatusType = isMultiUnit
                        ? row.rentStatus
                        : primaryUnit?.rentStatus ?? row.rentStatus;
                      const propertyRentStatusText =
                        propertyRentStatusType === "NOT_DUE"
                          ? (isMultiUnit ? row.rentStatusDetail : primaryUnit?.rentStatusDetail) ??
                            rentStatusLabels.NOT_DUE
                          : rentStatusLabels[propertyRentStatusType];
                      return (
                        <Fragment key={propertyId}>
                          <tr
                            className={`property-ledger-property-row${isExpanded ? " is-expanded" : ""}`}
                            key={propertyId}
                          >
                            <td className="properties-property-cell" data-label="Property / Unit">
                              <div className="property-ledger-property-cell">
                                {propertyUnitsReady && isMultiUnit && (
                                  <button
                                    type="button"
                                    className="property-ledger-expand-button"
                                    aria-expanded={isExpanded}
                                    aria-label={`${isExpanded ? "Collapse" : "Expand"} units for ${stringValue(property.name)}`}
                                    onClick={() =>
                                      setExpandedPropertyIds((current) => ({
                                        ...current,
                                        [propertyId]: !current[propertyId],
                                      }))
                                    }
                                  >
                                    {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                                  </button>
                                )}
                                {Boolean(property.photoFileId) ? (
                                  <OrganisationFileImage
                                    organisationId={organisationId}
                                    fileId={property.photoFileId}
                                    alt={`${stringValue(property.name, "Property")} profile image`}
                                    className="property-ledger-property-photo"
                                  />
                                ) : !isMultiUnit ? (
                                  <span className="properties-property-icon"><Building2 size={17} /></span>
                                ) : null}
                                <span className="properties-property-info">
                                  <strong>{stringValue(property.name)}</strong>
                                  <span>{stringValue(property.address)}</span>
                                  <small>
                                    {stringValue(property.type).replaceAll("_", " ")}
                                    {propertyUnitsReady
                                      ? isMultiUnit
                                        ? ` · ${propertyUnits.length} units`
                                        : primaryUnit
                                          ? ` · Unit ${stringValue(primaryUnit.unit.unitNumber, "—")}`
                                          : isHouse
                                            ? " · Entire house"
                                            : " · No units yet"
                                      : progressPlaceholder(false, "property units", ["units"])}
                                  </small>
                                </span>
                              </div>
                            </td>
                            <td data-label="Tenant & Lease">
                              {!propertyUnitsReady || !tenantRecordsReady ? (
                                progressPlaceholder(
                                  false,
                                  "tenant information",
                                  ["units", "tenancies", "tenants"],
                                )
                              ) : isMultiUnit ? (
                                <>
                                  <strong className="property-ledger-tenant-label">
                                    {occupiedUnits > 1 ? (
                                      <Users size={14} aria-hidden="true" />
                                    ) : occupiedUnits === 1 ? (
                                      <UserRound size={14} aria-hidden="true" />
                                    ) : null}
                                    {occupiedUnits} active {occupiedUnits === 1 ? "tenant" : "tenants"}
                                  </strong>
                                  <span className="property-ledger-cell-note">
                                    {vacantUnits} vacant
                                    {hasLoadedData("leases")
                                      ? row.expiringLeases > 0
                                        ? ` · ${plural(row.expiringLeases, "lease")} expiring`
                                        : ""
                                      : ""}
                                  </span>
                                </>
                              ) : primaryUnit ? (
                                <>
                                  {primaryUnit.tenantName ? (
                                    <strong className="property-ledger-tenant-label">
                                      <TenantAvatar
                                        organisationId={organisationId}
                                        name={primaryUnit.tenantName}
                                        profilePhotoFileId={primaryUnit.tenantProfilePhotoFileId}
                                      />
                                      {primaryUnit.tenantName}
                                    </strong>
                                  ) : (
                                    <strong>{primaryUnit.upcomingTenancy ? "Upcoming tenancy" : "Vacant"}</strong>
                                  )}
                                  <span className={`property-ledger-cell-note${primaryUnit.leaseStatus === "CHANGES_REQUESTED" ? " is-lease-change-request" : ""}`}>
                                    {hasLoadedData("leases")
                                      ? <>
                                          {primaryUnit.leaseStatus
                                            ? <span className={primaryUnit.leaseStatus === "ACTIVE" ? "is-lease-active" : undefined}>{leaseStatusLabel(primaryUnit.leaseStatus)}</span>
                                            : primaryUnit.occupied ? "No active lease" : "Ready for tenant"}
                                          {primaryUnit.leaseEndDate
                                            ? ` · Ends ${primaryUnit.leaseEndDate.slice(0, 10)}`
                                            : ""}
                                        </>
                                      : progressPlaceholder(false, "lease information", ["leases"])}
                                  </span>
                                </>
                              ) : isHouse && houseTenancy ? (
                                <>
                                  <strong>{stringValue(nested(houseTenancy, "tenant", "legalName"), "Tenant assigned")}</strong>
                                  <span className="property-ledger-cell-note">
                                    {stringValue(houseTenancy.status, "") === "UPCOMING" ? "Upcoming tenancy" : "Occupied"}
                                  </span>
                                </>
                              ) : (
                                <span className="property-ledger-cell-note">
                                  {isHouse ? "Entire house · Ready for tenant" : "Add a unit to get started"}
                                </span>
                              )}
                            </td>
                            <td className="property-ledger-money-cell" data-label={`Rent · ${rentPeriodLabel(selectedRentPeriod)}`}>
                              {propertyFinanceReady ? (
                                <>
                                  <strong>
                                    {isMultiUnit
                                      ? `${formatAmount(row.collected, currency)} / ${formatAmount(row.expected, currency)}`
                                      : primaryUnit
                                        ? formatAmount(primaryUnit.rentAmount, currency)
                                        : "—"}
                                  </strong>
                                  <span
                                    className={`property-ledger-rent-status is-${propertyRentStatusType.toLowerCase().replaceAll("_", "-")}`}
                                    title={propertyRentStatusType === "NOT_CHARGED"
                                      ? `No non-void rent charge has been created for ${rentPeriodLabel(selectedRentPeriod)}. This does not mean rent is paid.`
                                      : undefined}
                                  >
                                    {propertyRentStatusType === "NO_TENANTS" && <UserRound size={10} aria-hidden="true" />}
                                    {propertyRentStatusType === "PAID" && <Check size={10} aria-hidden="true" />}
                                    {propertyRentStatusText}
                                  </span>
                                </>
                              ) : (
                                <>
                                  {progressPlaceholder(false, "property rent", ["units", "tenancies", "leases", "charges"])}
                                  {progressPlaceholder(false, "rent status", ["units", "tenancies", "leases", "charges"])}
                                </>
                              )}
                            </td>
                            <td data-label="Alerts & Follow-up">
                              <div className="property-ledger-maintenance">
                                {!propertyAlertsReady ? (
                                  progressPlaceholder(
                                    false,
                                    "property alerts",
                                    ["units", "tenancies", "leases", "charges", "deposits", "paymentReports", "requests", "inspections"],
                                  )
                                ) : row.actionItems.length > 0 ? (
                                  <button
                                    type="button"
                                    aria-label={`Attention needed for ${stringValue(property.name)}`}
                                    className="property-ledger-maintenance-button"
                                    title={row.actionItems.map((item) => item.title).join("\n")}
                                    onClick={() => setPropertyAction({ type: "manage-property", propertyId })}
                                  >
                                    {attentionSummary(row.actionItems)}
                                  </button>
                                ) : (
                                  <span className="property-ledger-maintenance-clear">
                                    <span className="property-maintenance-clear-dot" aria-hidden="true" />
                                    All clear
                                  </span>
                                )}
                              </div>
                            </td>
                            <td data-label="Actions">
                              <div className="property-ledger-row-actions">
                                {isMultiUnit ? (
                                  <>
                                    <button
                                      type="button"
                                      className="property-row-action-button is-secondary"
                                      disabled={!canManageCurrentRecords || !propertyUnitsReady}
                                      onClick={() => setPropertyAction({ type: "add-unit", propertyId })}
                                    >
                                      <Plus size={13} /> Add Unit
                                    </button>
                                    <button
                                      type="button"
                                      className={`property-row-action-button ${isHouse ? "is-primary" : "is-secondary"}`}
                                      aria-expanded={isExpanded}
                                      onClick={() =>
                                        setExpandedPropertyIds((current) => ({
                                          ...current,
                                          [propertyId]: !current[propertyId],
                                        }))
                                      }
                                    >
                                      {isExpanded ? "Collapse" : `View Units (${propertyUnits.length})`}
                                    </button>
                                    <button
                                      type="button"
                                      className="property-row-action-button is-secondary"
                                      disabled={!propertyLedgerReady}
                                      onClick={() => setPropertyAction({ type: "manage-property", propertyId })}
                                    >
                                      Manage
                                    </button>
                                  </>
                                ) : primaryUnit ? (
                                  primaryUnit.activeTenancy ? (
                                    <>
                                      <button
                                        type="button"
                                        className="property-row-action-button is-primary"
                                        disabled={!canManageCurrentRecords || !propertyFinanceReady}
                                        onClick={() => setPropertyAction({
                                          type: "rent",
                                          propertyId,
                                          unitId: primaryUnit.unitId,
                                        })}
                                      >
                                        <Receipt size={13} /> Record Rent
                                      </button>
                                      <button
                                        type="button"
                                        className="property-row-action-button is-secondary"
                                        disabled={!propertyLedgerReady}
                                        onClick={() => setPropertyAction({ type: "manage-property", propertyId })}
                                      >
                                        Manage
                                      </button>
                                    </>
                                  ) : primaryUnit.upcomingTenancy ? (
                                    <button
                                      type="button"
                                      className="property-row-action-button is-secondary"
                                      disabled={!propertyLedgerReady}
                                      onClick={() => setPropertyAction({ type: "manage-property", propertyId })}
                                    >
                                      Manage
                                    </button>
                                  ) : (
                                    <>
                                      <button
                                        type="button"
                                        className="property-row-action-button is-primary"
                                        disabled={!canManageCurrentRecords || !tenantRecordsReady}
                                        onClick={() => setPropertyAction({
                                          type: "assign",
                                          propertyId,
                                          unitId: primaryUnit.unitId,
                                        })}
                                      >
                                        Assign Tenant
                                      </button>
                                      <button
                                        type="button"
                                        className="property-row-action-button is-secondary"
                                        disabled={!propertyLedgerReady}
                                        onClick={() => setPropertyAction({ type: "manage-property", propertyId })}
                                      >
                                        Manage
                                      </button>
                                    </>
                                  )
                                ) : (
                                  <>
                                    {(!isHouse || !houseTenancy) && (
                                      <button
                                        type="button"
                                        className={`property-row-action-button ${isHouse ? "is-primary" : "is-secondary"}`}
                                        disabled={
                                          !canManageCurrentRecords ||
                                          (isHouse ? !tenantRecordsReady : !propertyUnitsReady)
                                        }
                                        onClick={() => setPropertyAction(
                                          isHouse
                                            ? { type: "assign", propertyId }
                                            : { type: "add-unit", propertyId },
                                        )}
                                      >
                                        {isHouse ? "Assign Tenant" : <><Plus size={13} /> Add Unit</>}
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      className="property-row-action-button is-secondary"
                                      disabled={!propertyLedgerReady}
                                      onClick={() => setPropertyAction({ type: "manage-property", propertyId })}
                                    >
                                      Manage
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                          {isMultiUnit && isExpanded && visibleUnitSummaries.map((unit) => {
                            const unitStatusLabel =
                              unit.rentStatus === "NO_TENANTS"
                                ? "No active rent"
                                : rentStatusLabels[unit.rentStatus];
                            const unitAttentionItems = row.actionItems.filter(
                              (item) => item.unitId === unit.unitId,
                            );
                            return (
                              <tr className="property-ledger-unit-row" key={`${propertyId}-${unit.unitId}`}>
                                <td className="properties-property-cell" data-label="Property / Unit">
                                  <div className="property-ledger-unit-cell">
                                    <span className="property-ledger-tree-branch" aria-hidden="true" />
                                    <span className="properties-property-info">
                                      <strong>Unit {stringValue(unit.unit.unitNumber, "—")}</strong>
                                      <small>
                                        {unit.unit.bedrooms ? plural(Number(unit.unit.bedrooms), "bedroom") : "Rental unit"}
                                        {unit.unit.floor ? ` · Floor ${stringValue(unit.unit.floor)}` : ""}
                                      </small>
                                    </span>
                                  </div>
                                </td>
                                <td data-label="Tenant & Lease">
                                  {!tenantRecordsReady ? (
                                    progressPlaceholder(false, "tenant information", ["tenancies", "tenants"])
                                  ) : unit.tenantName ? (
                                    <strong className="property-ledger-tenant-label">
                                      <TenantAvatar
                                        organisationId={organisationId}
                                        name={unit.tenantName}
                                        profilePhotoFileId={unit.tenantProfilePhotoFileId}
                                      />
                                      {unit.tenantName}
                                    </strong>
                                  ) : (
                                    <strong>{unit.upcomingTenancy ? "Upcoming tenancy" : "Vacant"}</strong>
                                  )}
                                  {tenantRecordsReady && (
                                    <span className={`property-ledger-cell-note${unit.leaseStatus === "CHANGES_REQUESTED" ? " is-lease-change-request" : ""}`}>
                                      {hasLoadedData("leases")
                                        ? <>
                                            {unit.leaseStatus
                                              ? <span className={unit.leaseStatus === "ACTIVE" ? "is-lease-active" : undefined}>{leaseStatusLabel(unit.leaseStatus)}</span>
                                              : unit.occupied ? "No active lease" : "Ready for tenant"}
                                            {unit.leaseEndDate ? ` · Ends ${unit.leaseEndDate.slice(0, 10)}` : ""}
                                          </>
                                        : progressPlaceholder(false, "lease information", ["leases"])}
                                    </span>
                                  )}
                                </td>
                                <td className="property-ledger-money-cell" data-label={`Rent · ${rentPeriodLabel(selectedRentPeriod)}`}>
                                  {propertyFinanceReady ? (
                                    <>
                                      <strong>{formatAmount(unit.rentAmount, currency)}<small> /mo</small></strong>
                                      <span className={`property-ledger-rent-status is-${unit.rentStatus.toLowerCase().replaceAll("_", "-")}`}>
                                        {unit.rentStatus === "NO_TENANTS" && <UserRound size={10} aria-hidden="true" />}
                                        {unit.rentStatus === "PAID" && <Check size={10} aria-hidden="true" />}
                                        {unit.rentStatus === "NOT_DUE"
                                          ? unit.rentStatusDetail ?? unitStatusLabel
                                          : unitStatusLabel}
                                      </span>
                                      {unit.priorArrears > BigInt(0) && (
                                        <span className="property-ledger-prior-arrears">
                                          {formatAmount(unit.priorArrears, currency)} owed from earlier months
                                        </span>
                                      )}
                                    </>
                                  ) : (
                                    <>
                                      {progressPlaceholder(false, "unit rent", ["units", "tenancies", "leases", "charges"])}
                                      {progressPlaceholder(false, "unit rent status", ["units", "tenancies", "leases", "charges"])}
                                    </>
                                  )}
                                </td>
                                <td data-label="Alerts & Follow-up">
                                  <div className="property-ledger-maintenance">
                                    {!propertyAlertsReady ? (
                                      progressPlaceholder(false, "unit alerts", ["units", "tenancies", "leases", "charges", "deposits", "paymentReports", "requests", "inspections"])
                                    ) : unitAttentionItems.length > 0 ? (
                                      <button
                                        type="button"
                                        className="property-ledger-maintenance-button"
                                        aria-label={`Attention needed for Unit ${stringValue(unit.unit.unitNumber)}`}
                                        onClick={() => setPropertyAction({
                                          type: "manage-property",
                                          propertyId,
                                          unitId: unit.unitId,
                                        })}
                                        title={unitAttentionItems.map((item) => item.title).join("\n")}
                                      >
                                        {attentionSummary(unitAttentionItems)}
                                      </button>
                                    ) : (
                                      <span className="property-ledger-maintenance-clear">
                                        <span className="property-maintenance-clear-dot" aria-hidden="true" />
                                        All clear
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td data-label="Actions">
                                  <div className="property-ledger-row-actions">
                                    {unit.activeTenancy ? (
                                      <>
                                        <button
                                          type="button"
                                          className="property-row-action-button is-primary"
                                          disabled={!canManageCurrentRecords || !propertyFinanceReady}
                                          onClick={() => setPropertyAction({
                                            type: "rent",
                                            propertyId,
                                            unitId: unit.unitId,
                                          })}
                                        >
                                          <Receipt size={13} /> Record Rent
                                        </button>
                                        <button
                                          type="button"
                                          className="property-row-action-button is-secondary"
                                          disabled={!propertyLedgerReady}
                                          onClick={() => setPropertyAction({
                                            type: "manage-property",
                                            propertyId,
                                            unitId: unit.unitId,
                                          })}
                                        >
                                          Manage
                                        </button>
                                      </>
                                    ) : unit.upcomingTenancy ? (
                                      <button
                                        type="button"
                                        className="property-row-action-button is-secondary"
                                        disabled={!propertyLedgerReady}
                                        onClick={() => setPropertyAction({
                                          type: "manage-property",
                                          propertyId,
                                          unitId: unit.unitId,
                                        })}
                                      >
                                        Manage
                                      </button>
                                    ) : (
                                      <>
                                        <button
                                          type="button"
                                          className="property-row-action-button is-primary"
                                          disabled={!canManageCurrentRecords || !tenantRecordsReady}
                                          onClick={() => setPropertyAction({
                                            type: "assign",
                                            propertyId,
                                            unitId: unit.unitId,
                                          })}
                                        >
                                          Assign Tenant
                                        </button>
                                        <button
                                          type="button"
                                          className="property-row-action-button is-secondary"
                                          disabled={!propertyLedgerReady}
                                          onClick={() => setPropertyAction({
                                            type: "manage-property",
                                            propertyId,
                                            unitId: unit.unitId,
                                          })}
                                        >
                                          Manage
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </Fragment>
                      );
                    })}
                    {!visiblePropertyRows.length && (
                      <tr>
                        <td className="properties-empty-cell" colSpan={5}>
                          {!hasLoadedData("properties") ? (
                            failedDataKeys.has("properties") ? (
                              <div className="properties-empty-state">
                                <Building2 size={28} aria-hidden="true" />
                                <strong>Properties could not be loaded</strong>
                                <p>Check your connection and try again.</p>
                                <button
                                  className="property-ledger-primary-action"
                                  type="button"
                                  disabled={loading}
                                  onClick={() => setRefreshKey((key) => key + 1)}
                                >
                                  <RefreshCw size={15} aria-hidden="true" />
                                  Try again
                                </button>
                              </div>
                            ) : (
                              <div className="properties-empty-state" role="status">
                                <span className="property-ledger-progress-placeholder" aria-hidden="true" />
                                <span>Loading properties…</span>
                              </div>
                            )
                          ) : portfolioRows.length ? (
                            "No properties match those filters."
                          ) : (
                            <div className="properties-empty-state">
                              <Building2 size={28} aria-hidden="true" />
                              <strong>Add your first property</strong>
                              <p>Add a building or house with its units, then assign tenants and start tracking rent.</p>
                              <button className="property-ledger-primary-action" type="button" onClick={() => setPropertySetupOpen(true)}>
                                <Plus size={15} aria-hidden="true" /> Add Property
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="properties-pagination">
                <span>
                  {filteredPropertyRows.length
                    ? `Showing ${(propertyPage - 1) * pageSize + 1}–${Math.min(propertyPage * pageSize, filteredPropertyRows.length)} of ${filteredPropertyRows.length} properties`
                    : "0 properties"}
                </span>
                <div>
                  <button
                    type="button"
                    aria-label="Previous properties page"
                    disabled={propertyPage <= 1}
                    onClick={() => setPropertyPage((page) => Math.max(1, page - 1))}
                  ><ChevronLeft size={16} /></button>
                  <span>Page {Math.min(propertyPage, pageCount)} of {pageCount}</span>
                  <button
                    type="button"
                    aria-label="Next properties page"
                    disabled={propertyPage >= pageCount}
                    onClick={() => setPropertyPage((page) => Math.min(pageCount, page + 1))}
                  ><ChevronRight size={16} /></button>
                </div>
              </div>
            </section>
          </div>
        )
      ) : section === "Reports" ? (
        <ReportView
          report={record(data.report)}
          currency={currency}
          from={form.from ?? ""}
          to={form.to ?? ""}
          ownerId={form.ownerId ?? ""}
          owners={rowsFor(data, "propertyOwners")}
          canFilterByOwner={canManagePropertyOwners}
          onDateChange={updateField}
          onOwnerChange={(value) => updateField("ownerId", value)}
          onApply={() => void applyReport()}
        />
      ) : section === "Subscription" ? (
        <SubscriptionView
          data={record(data.subscription)}
          currency={currency}
          saving={saving}
          canPay={role === "OWNER"}
          onChoosePlan={choosePlan}
          onSubmitPayment={submitSubscriptionPayment}
        />
      ) : section === "Settings" ? (
        <div className="settings-page-content">
          <div className="settings-top-grid">
            <section className="settings-card">
              <div className="settings-card-heading">
                <span className="settings-card-icon"><UserRound size={18} aria-hidden="true" /></span>
                <div>
                  <h2>User profile</h2>
                  <p>Your personal account details.</p>
                </div>
              </div>
              <div className="settings-profile-summary">
                <span className="settings-profile-avatar" aria-hidden="true">
                  {stringValue(accountProfile.name, "User")
                    .trim()
                    .split(/\s+/)
                    .filter(Boolean)
                    .slice(0, 2)
                    .map((part) => part.charAt(0).toUpperCase())
                    .join("") || "U"}
                </span>
                <div>
                  <strong>{stringValue(accountProfile.name, "Account name")}</strong>
                  <span>{role.replace(/_/g, " ")}</span>
                  <small>{stringValue(accountProfile.email, "Email address")}</small>
                </div>
              </div>
              <form className="settings-form" onSubmit={saveAccountProfile}>
                <div className="settings-fields-grid">
                  <label className="settings-field">
                    <span>Full name</span>
                    <input
                      autoComplete="name"
                      disabled={saving || loading}
                      maxLength={160}
                      minLength={2}
                      onChange={(event) => setProfileForm((current) => ({ ...current, name: event.target.value }))}
                      required
                      value={profileForm.name}
                    />
                  </label>
                  <label className="settings-field">
                    <span>Email address</span>
                    <input
                      autoComplete="email"
                      disabled={saving || loading}
                      maxLength={320}
                      onChange={(event) => setProfileForm((current) => ({ ...current, email: event.target.value }))}
                      required
                      type="email"
                      value={profileForm.email}
                    />
                  </label>
                  <label className="settings-field">
                    <span>Phone number</span>
                    <input
                      autoComplete="tel"
                      disabled={saving || loading}
                      maxLength={32}
                      onChange={(event) => setProfileForm((current) => ({ ...current, phone: event.target.value }))}
                      type="tel"
                      value={profileForm.phone}
                    />
                  </label>
                </div>
                <div className="settings-form-actions">
                  <button className="settings-primary-button" disabled={saving || loading} type="submit">
                    <Check size={16} aria-hidden="true" />
                    Save profile
                  </button>
                </div>
              </form>
            </section>

            <section className="settings-card">
              <div className="settings-card-heading">
                <span className="settings-card-icon"><ShieldCheck size={18} aria-hidden="true" /></span>
                <div>
                  <h2>Change password</h2>
                  <p>Use at least 8 characters for your new password.</p>
                </div>
                <button
                  aria-pressed={showSettingsPasswords}
                  className="settings-password-toggle"
                  onClick={() => setShowSettingsPasswords((visible) => !visible)}
                  type="button"
                >
                  {showSettingsPasswords
                    ? <EyeOff size={15} aria-hidden="true" />
                    : <Eye size={15} aria-hidden="true" />}
                  {showSettingsPasswords ? "Hide" : "Show"}
                </button>
              </div>
              <form className="settings-form" onSubmit={savePassword}>
                <div className="settings-password-fields">
                  <label className="settings-field">
                    <span>Current password</span>
                    <input
                      autoComplete="current-password"
                      disabled={saving || loading}
                      maxLength={128}
                      onChange={(event) => setPasswordForm((current) => ({ ...current, currentPassword: event.target.value }))}
                      required
                      type={showSettingsPasswords ? "text" : "password"}
                      value={passwordForm.currentPassword}
                    />
                  </label>
                  <label className="settings-field">
                    <span>New password</span>
                    <input
                      autoComplete="new-password"
                      disabled={saving || loading}
                      maxLength={128}
                      minLength={8}
                      onChange={(event) => {
                        setPasswordValidationError(null);
                        setPasswordForm((current) => ({ ...current, newPassword: event.target.value }));
                      }}
                      required
                      aria-invalid={Boolean(passwordValidationMessage)}
                      type={showSettingsPasswords ? "text" : "password"}
                      value={passwordForm.newPassword}
                    />
                  </label>
                  <label className="settings-field">
                    <span>Confirm password</span>
                    <input
                      autoComplete="new-password"
                      disabled={saving || loading}
                      maxLength={128}
                      minLength={8}
                      onChange={(event) => {
                        setPasswordValidationError(null);
                        setPasswordForm((current) => ({ ...current, confirmPassword: event.target.value }));
                      }}
                      required
                      aria-invalid={Boolean(passwordValidationMessage)}
                      type={showSettingsPasswords ? "text" : "password"}
                      value={passwordForm.confirmPassword}
                    />
                  </label>
                </div>
                {passwordValidationMessage && (
                  <p className="settings-inline-error" role="alert">{passwordValidationMessage}</p>
                )}
                <div className="settings-form-actions">
                  <button className="settings-primary-button" disabled={saving || loading} type="submit">
                    <Check size={16} aria-hidden="true" />
                    Update password
                  </button>
                </div>
              </form>
            </section>
          </div>

          <section className="settings-card">
            <div className="settings-card-heading">
              <span className="settings-card-icon"><Building2 size={18} aria-hidden="true" /></span>
              <div>
                <h2>Organisation profile</h2>
                <p>These details are shared across this workspace.</p>
              </div>
            </div>
            <form className="settings-form" onSubmit={saveOrganisationSettings}>
              <div className="settings-fields-grid is-three-columns">
                <label className="settings-field">
                  <span>Organisation name <i aria-hidden="true">*</i></span>
                  <input
                    autoComplete="organization"
                    disabled={saving || loading || !canManageSettings}
                    maxLength={180}
                    minLength={2}
                    onChange={(event) => updateField("name", event.target.value)}
                    required
                    value={form.name ?? ""}
                  />
                </label>
                <label className="settings-field">
                  <span>Country code (ISO 3166-1 alpha-2) <i aria-hidden="true">*</i></span>
                  <input
                    autoCapitalize="characters"
                    disabled={saving || loading || !canManageSettings}
                    maxLength={2}
                    onChange={(event) => updateField("country", event.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2))}
                    pattern="[A-Z]{2}"
                    placeholder="RW"
                    required
                    value={form.country ?? ""}
                  />
                </label>
                <label className="settings-field">
                  <span>Currency code (ISO 4217) <i aria-hidden="true">*</i></span>
                  <input
                    autoCapitalize="characters"
                    disabled={saving || loading || !canManageSettings}
                    maxLength={3}
                    onChange={(event) => updateField("currency", event.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3))}
                    pattern="[A-Z]{3}"
                    placeholder="RWF"
                    required
                    value={form.currency ?? ""}
                  />
                </label>
              </div>
              {!canManageSettings && (
                <p className="settings-help-text">Only workspace owners and admins can update organisation settings.</p>
              )}
              <div className="settings-form-actions">
                <button className="settings-primary-button" disabled={saving || loading || !canManageSettings} type="submit">
                  <Check size={16} aria-hidden="true" />
                  Save settings
                </button>
              </div>
            </form>
          </section>

          {organisationType === "LANDLORD" ? (
            <section className="settings-card">
              <div className="settings-card-heading">
                <span className="settings-card-icon"><UserRound size={18} aria-hidden="true" /></span>
                <div>
                  <h2>Saved landlord agreement profile</h2>
                  <p>Used to prefill landlord, approval and payment details in lease agreements.</p>
                </div>
              </div>
              <form className="settings-form" onSubmit={saveLandlordProfile}>
                <div className="settings-fields-grid is-four-columns">
                <label className="settings-field">
                  <span>Landlord's full legal name</span>
                  <input
                    autoComplete="name"
                    disabled={saving || loading || !canManageSettings}
                    maxLength={180}
                    onChange={(event) => updateField("landlordLegalName", event.target.value)}
                    value={form.landlordLegalName ?? ""}
                  />
                </label>
                <label className="settings-field">
                  <span>Landlord ID or passport number</span>
                  <input
                    disabled={saving || loading || !canManageSettings}
                    maxLength={80}
                    onChange={(event) => updateField("landlordId", event.target.value)}
                    value={form.landlordId ?? ""}
                  />
                </label>
                <label className="settings-field">
                  <span>ID or passport place of issue</span>
                  <input
                    disabled={saving || loading || !canManageSettings}
                    maxLength={120}
                    onChange={(event) => updateField("landlordIdPlace", event.target.value)}
                    value={form.landlordIdPlace ?? ""}
                  />
                </label>
                <label className="settings-field">
                  <span>Landlord telephone</span>
                  <input
                    autoComplete="tel"
                    disabled={saving || loading || !canManageSettings}
                    maxLength={32}
                    onChange={(event) => updateField("landlordTel", event.target.value)}
                    type="tel"
                    value={form.landlordTel ?? ""}
                  />
                </label>
                <label className="settings-field">
                  <span>Landlord approval email</span>
                  <input
                    autoComplete="email"
                    disabled={saving || loading || !canManageSettings}
                    maxLength={320}
                    onChange={(event) => updateField("landlordApprovalEmail", event.target.value)}
                    type="email"
                    value={form.landlordApprovalEmail ?? ""}
                  />
                </label>
                <label className="settings-field">
                  <span>Preferred payment method</span>
                  <select
                    disabled={saving || loading || !canManageSettings}
                    onChange={(event) => updateField("landlordPaymentMethod", event.target.value)}
                    value={form.landlordPaymentMethod ?? ""}
                  >
                    <option value="">Choose later</option>
                    <option value="BANK_TRANSFER">Bank transfer</option>
                    <option value="MOBILE_MONEY">Mobile money</option>
                    <option value="CASH">Cash</option>
                  </select>
                </label>
                <label className="settings-field">
                  <span>Bank or mobile money provider</span>
                  <input
                    disabled={saving || loading || !canManageSettings}
                    maxLength={160}
                    onChange={(event) => updateField("landlordBankName", event.target.value)}
                    value={form.landlordBankName ?? ""}
                  />
                </label>
                <label className="settings-field">
                  <span>Account / mobile money number</span>
                  <input
                    disabled={saving || loading || !canManageSettings}
                    maxLength={80}
                    onChange={(event) => updateField("landlordBankAccount", event.target.value)}
                    value={form.landlordBankAccount ?? ""}
                  />
                </label>
                <label className="settings-field">
                  <span>Account holder name</span>
                  <input
                    autoComplete="name"
                    disabled={saving || loading || !canManageSettings}
                    maxLength={160}
                    onChange={(event) => updateField("landlordBankAccountOwner", event.target.value)}
                    value={form.landlordBankAccountOwner ?? ""}
                  />
                </label>
                </div>
                <div className="settings-form-actions">
                  <button className="settings-primary-button" disabled={saving || loading || !canManageSettings} type="submit">
                    <Check size={16} aria-hidden="true" />
                    Save landlord profile
                  </button>
                </div>
              </form>
            </section>
          ) : (
            <section className="settings-card">
              <div className="settings-card-heading">
                <span className="settings-card-icon"><UserRound size={18} aria-hidden="true" /></span>
                <div>
                  <h2>Landlord details</h2>
                  <p>Management companies work with multiple owners. Enter each landlord’s identity and payment details in the relevant lease.</p>
                </div>
              </div>
            </section>
          )}

          <section className="settings-card settings-audit-card">
            <div className="settings-audit-heading">
              <div className="settings-card-heading">
                <span className="settings-card-icon"><Activity size={18} aria-hidden="true" /></span>
                <div>
                  <h2>Recent audit activity</h2>
                  <p>Recent access and data changes in this organisation.</p>
                </div>
              </div>
              <label className="settings-audit-search">
                <Search size={16} aria-hidden="true" />
                <input
                  aria-label="Filter activity"
                  onChange={(event) => setAuditSearch(event.target.value)}
                  placeholder="Filter activity..."
                  type="search"
                  value={auditSearch}
                />
              </label>
            </div>
            <div className="settings-audit-table-wrap">
              <table className="settings-audit-table">
                <thead>
                  <tr><th scope="col">ACTIVITY</th><th scope="col">DETAILS</th></tr>
                </thead>
                <tbody>
                  {filteredSettingsAuditLogs.map((log) => {
                    const actor = record(log.user);
                    const actorName = stringValue(actor.name, stringValue(actor.email, "System"));
                    const actorEmail = stringValue(actor.email, "");
                    const entityType = stringValue(log.entityType, "record");
                    const entityId = stringValue(log.entityId, "");
                    const entityLabel = entityType === "organisation"
                      ? "Workspace"
                      : entityType === "user"
                        ? "Account"
                        : `${auditActionLabel(entityType)}${entityId ? ` · ${entityId.slice(0, 8)}` : ""}`;
                    return (
                      <tr key={stringValue(log.id, `${log.action}-${log.createdAt}`)}>
                        <td>
                          <div className="settings-audit-event">
                            <span className="settings-audit-icon"><Activity size={16} aria-hidden="true" /></span>
                            <span>
                              <strong>{auditActionLabel(log.action)}</strong>
                              <small>{entityLabel} · {actorName}{actorEmail && actorEmail !== actorName ? ` (${actorEmail})` : ""}</small>
                            </span>
                          </div>
                        </td>
                        <td><span className="settings-audit-date">Date: {dateLabel(log.createdAt)}</span></td>
                      </tr>
                    );
                  })}
                  {!filteredSettingsAuditLogs.length && (
                    <tr>
                      <td className="settings-audit-empty" colSpan={2}>
                        {auditSearch ? "No activity matches your filter." : "No audit activity yet."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : (
        <div className={`landlord-workspace-grid${unitDetailsOnly ? " is-unit-details-only" : ""}`}>
          <section className="landlord-panel landlord-records-panel">
            {section !== "Team" && (
              <div className="landlord-panel-heading">
                <div>
                  <h2>{unitDetailsOnly
                    ? "Unit details"
                    : section === "Rent & Deposits"
                      ? rentMode === "charges" ? "Rent charges" : rentMode === "payments" ? "Recorded payments" : "Deposit ledgers"
                      : section === "Tenants" && tenantMode === "tenancies" ? "Tenancies" : section}</h2>
                </div>
                <div className="landlord-records-heading-actions">
                  {loading && <LoaderCircle className="landlord-spinner" size={17} />}
                  {canCreateCurrentRecord && !unitDetailsOnly && (
                    <button
                      className="dashboard-primary-button landlord-add-record-button"
                      ref={addButtonRef}
                      type="button"
                      onClick={() => {
                        if (section === "Leases") {
                          setLeaseCreationOpen(true);
                        } else if (section === "Tenants" && tenantMode === "tenancies") {
                          setTenantLeaseAssignmentTenant({});
                        } else {
                          openForm();
                        }
                      }}
                    >
                      <Plus size={16} /> {formActionLabel}
                    </button>
                  )}
                </div>
              </div>
            )}
            {unitDetailsOnly && section === "Units" ? (
              <div className="property-units-table-wrap">
                <table className="property-units-table">
                  <thead>
                    <tr>
                      <th scope="col">Unit name</th>
                      <th scope="col">Area</th>
                      <th scope="col">Floor</th>
                      <th scope="col">Bedrooms</th>
                      <th scope="col">Bathrooms</th>
                      <th scope="col">Price</th>
                      <th scope="col"><span className="visually-hidden">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {rowsFor(data, "units").map((unit) => (
                      <tr key={stringValue(unit.id)}>
                        <td>Unit {stringValue(unit.unitNumber, "—")}</td>
                        <td>{unit.sizeSqm ? `${stringValue(unit.sizeSqm)} m²` : "—"}</td>
                        <td>{stringValue(unit.floor, "—")}</td>
                        <td>{stringValue(unit.bedrooms, "—")}</td>
                        <td>{stringValue(unit.bathrooms, "—")}</td>
                        <td>{formatAmount(unit.rentAmount, currency)}</td>
                        <td className="property-unit-details-edit-cell">
                          {canManageRecords && (
                            <button
                              className="landlord-icon-button"
                              type="button"
                              aria-label={`Edit Unit ${stringValue(unit.unitNumber)}`}
                              title="Edit unit"
                              onClick={() => editRecord(unit)}
                            >
                              <Pencil size={15} />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {!loading && rowsFor(data, "units").length === 0 && (
                      <tr><td colSpan={7}>No unit details are available.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            ) : section === "Rent & Deposits" ? (
              <RecordList
                rows={rentMode === "charges" ? charges : rentMode === "payments" ? rowsFor(data, "payments") : deposits}
                currency={currency}
                section={section}
                rentMode={rentMode}
                onReverse={canManageFinancialRecords ? (path) => void requestReversal(path) : undefined}
                onReceipt={(id) => void downloadReceipt(id)}
                onDownload={rentMode === "payments" ? (fileId) => void downloadFile(fileId) : undefined}
                onReconcile={canManageFinancialRecords ? setPaymentReconciliationSelection : undefined}
              />
            ) : section === "Maintenance" ? (
              <MaintenanceList
                rows={rowsFor(data, "requests")}
                members={rowsFor(data, "members")}
                onUpdate={canUpdateMaintenance ? updateMaintenance : undefined}
                requestText={requestText}
                role={role}
                onDownload={(fileId) => void downloadFile(fileId)}
              />
            ) : section === "Utilities" ? (
              <RecordList
                rows={rowsFor(data, "utilityBills")}
                currency={currency}
                section={section}
                onDownload={(fileId) => void downloadFile(fileId)}
                onReverse={(path) => void requestReversal(path)}
              />
            ) : section === "Expenses" ? (
              <RecordList
                rows={rowsFor(data, "expenses")}
                currency={currency}
                section={section}
                onDownload={(fileId) => void downloadFile(fileId)}
                onReverse={(path) => void requestReversal(path)}
              />
            ) : section === "Leases" ? (
              <RecordList
                rows={rowsFor(data, "leases")}
                currency={currency}
                section={section}
                onDownload={(fileId) => void downloadFile(fileId)}
                onSignedAgreement={canManageRecords ? (row) => void downloadSignedAgreement(stringValue(row.id, "")) : undefined}
                onLeaseStatus={canManageRecords ? (row, status) => void updateLeaseStatus(row, status) : undefined}
                onResendLease={canManageRecords ? setLeaseResendSelection : undefined}
                onViewLeaseRequest={canManageRecords ? setLeaseRequestSelection : undefined}
              />
            ) : section === "Inspections" ? (
              <InspectionWorkflowList
                rows={rowsFor(data, "inspections")}
                inspectors={rowsFor(data, "members")}
                notifications={rowsFor(data, "inspectionNotifications")}
                canManage={canManageCurrentRecords}
                onSchedule={scheduleInspection}
                onStart={startInspection}
                onSaveDraft={saveInspectionDraft}
                onSubmitReport={submitInspectionReport}
                onReview={reviewInspection}
                onCreateMaintenance={createMaintenanceFromInspection}
                onDownload={(fileId) => void downloadFile(fileId)}
                requestText={requestText}
              />
            ) : section === "Team" ? (
              teamDirectoryView === "team" ? (
                <RecordList
                  rows={teamMembers}
                  currency={currency}
                  section={section}
                  organisationId={organisationId}
                  onEdit={(row) => editRecord(row)}
                  onRemove={setTeamMemberToRemove}
                  canEditTeamMember={(row) =>
                    !row.expiresAt &&
                    row.status !== "SUSPENDED" &&
                    nested(row, "user", "id") !== userId &&
                    row.role !== "OWNER" &&
                    (role === "OWNER" || (role === "ADMIN" && row.role !== "ADMIN"))
                  }
                  canRemoveTeamMember={(row) =>
                    row.status !== "SUSPENDED" &&
                    nested(row, "user", "id") !== userId &&
                    row.role !== "OWNER" &&
                    (role === "OWNER" || (role === "ADMIN" && row.role !== "ADMIN"))
                  }
                />
              ) : (
                <TeamTenantTable organisationId={organisationId} rows={tenants} />
              )
            ) : (
              <RecordList
                rows={section === "Tenants" && tenantMode === "tenancies" ? rowsFor(data, "tenancies") : rowsFor(data, sectionDataKey(section, rentMode))}
                currency={currency}
                section={section}
                className={section === "Units" ? "is-unit-directory" : undefined}
                organisationId={organisationId}
                onEdit={canManageRecords && (["Properties", "Units"].includes(section) || (section === "Tenants" && tenantMode === "tenants")) ? editRecord : undefined}
                tenantMode={tenantMode}
                onMoveOut={section === "Tenants" && tenantMode === "tenancies" ? (row) => void moveOut(row) : undefined}
                onMaintenanceAccess={section === "Tenants" && tenantMode === "tenancies" && canManageCurrentRecords
                  ? (row) => void sendMaintenanceAccess(row)
                  : undefined}
                onAssignUnit={section === "Tenants" && tenantMode === "tenants" && canCreateCurrentRecord ? assignUnitToTenant : undefined}
                onArchive={role === "ADMIN" && section === "Units"
                  ? (row) => setRecordToArchive({ kind: "unit", row })
                  : role === "ADMIN" && section === "Tenants" && tenantMode === "tenants"
                    ? (row) => setRecordToArchive({ kind: "tenant", row })
                    : undefined}
              />
            )}
            {!loading && !unitDetailsOnly && section !== "Team" && rowsFor(data, section === "Tenants" && tenantMode === "tenancies" ? "tenancies" : sectionDataKey(section, rentMode)).length === 0 && (
              <p className="landlord-empty-state">
              No records yet. Add your first record to get started.
              </p>
            )}
          </section>

          {teamMemberToRemove && (
            <ConfirmActionDialog
              title="Remove team member?"
              description={`${stringValue(nested(teamMemberToRemove, "user", "name"), stringValue(nested(teamMemberToRemove, "user", "email"), "This team member"))} will lose access to this workspace. Their historical records will be kept.`}
              confirmLabel="Remove member"
              busy={removingTeamMember}
              error={error}
              onCancel={() => {
                if (!removingTeamMember) {
                  setTeamMemberToRemove(null);
                  setError(null);
                }
              }}
              onConfirm={() => void removeTeamMember(teamMemberToRemove)}
            />
          )}
          {recordToArchive && (
            <ConfirmActionDialog
              title={`Archive ${recordToArchive.kind}?`}
              description={
                recordToArchive.kind === "tenant"
                  ? "This tenant will be removed from the active tenant list. Their tenancy, rent, payment, and maintenance history will be retained. Tenants with a current or scheduled tenancy cannot be archived."
                  : "This unit will be marked archived and removed from available-unit suggestions. Its tenancy and maintenance history will be retained. Units with a current or scheduled tenancy cannot be archived."
              }
              confirmLabel={archivingRecord ? "Archiving…" : `Archive ${recordToArchive.kind}`}
              busy={archivingRecord}
              error={error}
              onCancel={() => {
                if (!archivingRecord) {
                  setRecordToArchive(null);
                  setError(null);
                }
              }}
              onConfirm={() => void archiveRecord()}
            />
          )}
        </div>
      )}
      {formOpen && (
        <div
          className={`landlord-form-modal-backdrop${isRentPaymentDialog || isPropertyEditPage ? " property-setup-backdrop" : ""}`}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeForm();
          }}
        >
          <div
            className={`landlord-form-modal${isRentPaymentDialog ? " property-setup-drawer rent-payment-drawer" : ""}${isPropertyEditPage ? " property-setup-drawer property-form-drawer" : ""}`}
            ref={formDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="landlord-form-modal-title"
            tabIndex={-1}
          >
              <div className={`landlord-form-modal-header${isRentPaymentDialog ? " rent-payment-header" : ""}${isPropertyEditPage ? " property-form-drawer-header" : ""}`}>
                <span className="landlord-form-modal-icon" aria-hidden="true"><FormIcon size={20} /></span>
                <div>
                  {isRentPaymentDialog && <span className="dashboard-date">RENT RECORDING · STEP {paymentReviewStep + 1} OF 2</span>}
                  <h2 id="landlord-form-modal-title">
                    {isRentPaymentDialog
                      ? paymentReviewStep === 0 ? "Record rent" : "Verify payment"
                      : formTitle}
                    {isRentPaymentDialog && <span className="rent-payment-user-recorded">User Recorded</span>}
                  </h2>
                  <p>
                    {isRentPaymentDialog
                      ? "Manual payment entry · not independently verified by a bank or payment provider."
                      : isPropertyEditPage
                        ? "Update the property information and save your changes."
                        : "Complete the fields below to continue."}
                  </p>
                </div>
                <button
                  className="landlord-form-modal-close"
                  type="button"
                  aria-label="Close form"
                  onClick={closeForm}
                  disabled={saving}
                >
                  <X size={19} />
                </button>
              </div>
            {isRentPaymentDialog && paymentReviewStep === 1 ? (
              <form className="rent-payment-review-form" onSubmit={submit}>
                <div className="rent-payment-review-content">
                  <span className="rent-user-recorded-badge"><Check size={13} /> User Recorded</span>
                  <h3>Review the rent payment</h3>
                  <dl>
                    <div><dt>Tenant</dt><dd>{stringValue([...tenants, ...createdTenants].find((tenant) => stringValue(tenant.id, "") === form.tenantId)?.legalName, "Tenant")}</dd></div>
                    <div><dt>Rent month</dt><dd>{paymentReviewCharge ? rentPeriodLabel(paymentReviewCharge.period) : "No rent charge selected"}</dd></div>
                    <div><dt>Payment channel</dt><dd>{paymentChannelLabel}</dd></div>
                    <div><dt>Reference</dt><dd>{form.reference || "Not provided"}</dd></div>
                    <div><dt>Date received</dt><dd>{dateLabel(form.receivedAt)}</dd></div>
                    <div><dt>Amount received</dt><dd>{formatAmount(paymentReviewAmount, currency)}</dd></div>
                    <div><dt>Selected month open balance</dt><dd>{paymentReviewCharge ? formatAmount(paymentReviewOpenBalance, currency) : "No rent charge selected"}</dd></div>
                    <div><dt>Allocated to rent</dt><dd>{formatAmount(paymentReviewAllocation, currency)}</dd></div>
                    <div><dt>Remaining balance</dt><dd>{paymentReviewCharge ? formatAmount(paymentReviewRemaining, currency) : "—"}</dd></div>
                    <div><dt>Advance credit carried forward</dt><dd>{formatAmount(paymentReviewAdvance, currency)}</dd></div>
                  </dl>
                  <p>The receipt will be labeled “User Recorded.” Any unapplied amount remains in the ledger as advance credit; it is not represented as a verified bank settlement.</p>
                </div>
                {error && <p className="property-onboarding-error" role="alert">{error}</p>}
                <footer className="landlord-form-actions">
                  <button className="dashboard-secondary-button" type="button" onClick={() => setPaymentReviewStep(0)} disabled={saving}>Back to details</button>
                  <button className="dashboard-primary-button" type="submit" disabled={saving || !canManageCurrentRecords}>
                    {saving ? <LoaderCircle className="landlord-spinner" size={15} /> : <Receipt size={15} />}
                    {saving ? "Recording…" : "Record payment"}
                  </button>
                  <button className="landlord-form-cancel-button" type="button" onClick={closeForm} disabled={saving}>Cancel</button>
                </footer>
              </form>
            ) : (
              <Form
                fields={fields}
                values={form}
                onChange={updateField}
                onSubmit={submit}
                canEdit={canManageCurrentRecords}
                saving={saving}
                selectedFile={selectedFile}
                organisationId={organisationId}
                onFile={setSelectedFile}
                submitLabel={isRentPaymentDialog ? "Review payment" : editingId ? "Save changes" : undefined}
                onCancel={closeForm}
                helperText={isRentPaymentDialog
                  ? "Select one open rent charge to target its month. For a month without a charge, use the unit's Record Rent page; it can create one only from an active lease."
                  : section === "Leases"
                    ? "Choose a tenant first, then select one of their active or upcoming tenancies. Tenants without a current or scheduled unit assignment cannot have a lease created yet."
                    : section === "Tenants" && tenantMode === "tenancies"
                      ? availableUnitCount > 0
                        ? "Only units marked available are suggested."
                        : "There are no units currently marked available. Update a unit's availability before assigning it."
                      : section === "Utilities"
                        ? currency === "RWF"
                          ? "RWF bills are allocated in whole francs; any remainder francs are assigned one by one."
                          : "The total is allocated exactly in minor units; any remainder units are assigned one by one."
                        : undefined}
              />
            )}
          </div>
        </div>
      )}
      {section === "Properties" && propertySetupOpen && (
        <PropertySetupDrawer
          organisationId={organisationId}
          currency={currency}
          onClose={() => setPropertySetupOpen(false)}
          onComplete={(result) => {
            const propertyId = stringValue(result.property.id, "");
            setPropertySetupOpen(false);
            setRefreshKey((key) => key + 1);
            onUpdated();
            if (propertyId) setPropertyAction({ type: "manage-property", propertyId });
          }}
        />
      )}
      {tenantLeaseAssignmentTenant && (
        <TenantLeaseAssignmentDialog
          organisationId={organisationId}
          tenant={tenantLeaseAssignmentTenant}
          properties={properties}
          tenants={tenants}
          units={units}
          tenancies={tenancies}
          currency={currency}
          onClose={() => setTenantLeaseAssignmentTenant(null)}
          onComplete={(emailSent) => {
            setTenantLeaseAssignmentTenant(null);
            setRefreshKey((key) => key + 1);
            setSuccess(emailSent
              ? "Lease offer created. The review email was submitted to the tenant's saved email address."
              : "Lease offer created, but your email provider did not accept the review email.");
            onUpdated();
          }}
        />
      )}
      {leaseCreationOpen && (
        <TenantLeaseExistingTenancyDialog
          organisationId={organisationId}
          tenancies={tenancies}
          units={units}
          currency={currency}
          onClose={() => setLeaseCreationOpen(false)}
          onComplete={(emailSent) => {
            setLeaseCreationOpen(false);
            setRefreshKey((key) => key + 1);
            setSuccess(emailSent
              ? "Lease offer created. The review email was submitted to the tenant's saved email address."
              : "Lease offer created, but your email provider did not accept the review email.");
            onUpdated();
          }}
        />
      )}
      {propertyAction?.type === "assign" && actionProperty && (
        <TenantLeaseOnboardingDialog
          organisationId={organisationId}
          property={actionProperty}
          units={units.filter((unit) => propertyIdFrom(unit) === propertyAction.propertyId)}
          tenancies={tenancies}
          initialUnitId={propertyAction.unitId ?? null}
          fixedUnitId={propertyAction.unitId ?? null}
          currency={currency}
          onClose={closePropertyAction}
          onComplete={(emailSent) => {
            closePropertyAction();
            setRefreshKey((key) => key + 1);
            setSuccess(emailSent
              ? "Lease offer created. The review email was submitted to the tenant's saved email address."
              : "Lease offer created, but your email provider did not accept the review email.");
            onUpdated();
          }}
        />
      )}
      {leaseResendSelection && (
        <TenantLeaseResendDialog
          organisationId={organisationId}
          lease={leaseResendSelection}
          tenant={tenants.find(
            (tenant) => stringValue(tenant.id, "") === stringValue(nested(leaseResendSelection, "tenancy", "tenant", "id"), ""),
          ) ?? {}}
          tenancy={tenancies.find(
            (tenancy) => stringValue(tenancy.id, "") === stringValue(nested(leaseResendSelection, "tenancy", "id"), ""),
          ) ?? {}}
          deposit={deposits.find(
            (deposit) => stringValue(nested(deposit, "tenancy", "id"), "") === stringValue(nested(leaseResendSelection, "tenancy", "id"), ""),
          ) ?? {}}
          currency={currency}
          onClose={() => setLeaseResendSelection(null)}
          onComplete={(emailSent) => {
            setLeaseResendSelection(null);
            setSuccess(emailSent
              ? "Lease offer updated. The review email was submitted to the tenant's saved email address."
              : "Lease offer updated, but your email provider did not accept the review email.");
            setRefreshKey((key) => key + 1);
            onUpdated();
          }}
        />
      )}
      {leaseRequestSelection && (
        <TenantLeaseRequestDialog
          lease={leaseRequestSelection}
          currency={currency}
          onClose={() => setLeaseRequestSelection(null)}
          onEditLease={() => {
            setLeaseResendSelection(leaseRequestSelection);
            setLeaseRequestSelection(null);
          }}
        />
      )}
      {leaseAmendmentSelection && (
        <TenantLeaseAmendmentDialog
          organisationId={organisationId}
          lease={leaseAmendmentSelection}
          deposit={deposits.find(
            (deposit) =>
              stringValue(nested(deposit, "tenancy", "id"), "") ===
              stringValue(nested(leaseAmendmentSelection, "tenancy", "id"), ""),
          ) ?? {}}
          currency={currency}
          onClose={() => setLeaseAmendmentSelection(null)}
          onComplete={(emailSent) => {
            setLeaseAmendmentSelection(null);
            setSuccess(emailSent
              ? "Lease amendment created. The approval email was submitted to the tenant's saved email address."
              : "Lease amendment created, but your email provider did not accept the approval email.");
            setRefreshKey((key) => key + 1);
            onUpdated();
          }}
        />
      )}
      {textRequest && (
        <TextEntryDialog
          key={`${textRequest.title}-${textRequest.label}`}
          request={textRequest}
          onCancel={() => resolveTextRequest(null)}
          onSubmit={resolveTextRequest}
        />
      )}
      {propertyAction &&
        actionProperty &&
        propertyAction.type !== "assign" && (
        <PropertyActionWorkspace
          key={`${propertyAction.type}-${propertyAction.propertyId}-${"unitId" in propertyAction ? propertyAction.unitId : ""}-${propertyAction.type === "manage-property" ? propertyAction.initialTab ?? "overview" : ""}-${propertyAction.type === "rent" ? `${propertyAction.paymentReportId ?? ""}-${propertyAction.rerecordPaymentId ?? ""}` : ""}`}
          action={propertyAction}
          property={actionProperty}
          unit={actionUnit}
          details={actionUnitDetails}
          attentionItems={actionAttentionItems}
          actionNeededItems={actionNeededItems}
          attentionReadError={attentionReadError}
          data={data}
          base={base}
          organisationId={organisationId}
          currency={currency}
          role={role}
          requestText={requestText}
          onUploadFile={uploadFile}
          onOpenFile={(fileId) => void downloadFile(fileId)}
          onClose={closePropertyAction}
          onReconcilePayment={canManageFinancialRecords ? setPaymentReconciliationSelection : undefined}
          onRecordRent={(unitId) => {
            const targetUnitId =
              unitId ?? ("unitId" in propertyAction ? propertyAction.unitId : "");
            if (!targetUnitId) return;
            setPropertyAction({
              type: "rent",
              propertyId: propertyAction.propertyId,
              unitId: targetUnitId,
            });
          }}
          onReviewPaymentReport={(unitId, reportId) => {
            if (!unitId) return;
            setPropertyAction({
              type: "rent",
              propertyId: propertyAction.propertyId,
              unitId,
              paymentReportId: reportId,
            });
          }}
          onRerecordPayment={(unitId, paymentId) => {
            if (!unitId) return;
            setPropertyAction({
              type: "rent",
              propertyId: propertyAction.propertyId,
              unitId,
              rerecordPaymentId: paymentId,
            });
          }}
          onAssignTenant={(unitId) => {
            const targetUnitId =
              unitId ?? ("unitId" in propertyAction ? propertyAction.unitId : undefined);
            setPropertyAction({
              type: "assign",
              propertyId: propertyAction.propertyId,
              ...(targetUnitId ? { unitId: targetUnitId } : {}),
            });
          }}
          onRequestTermination={(lease) => void requestLeaseTermination(lease)}
          onAddUnit={() => {
            setPropertyAction({
              type: "add-unit",
              propertyId: propertyAction.propertyId,
            });
          }}
          onEditLease={(lease) => {
            if (["PENDING_TENANT_REVIEW", "CHANGES_REQUESTED"].includes(stringValue(lease.status, ""))) {
              setLeaseResendSelection(lease);
            } else {
              setLeaseAmendmentSelection(lease);
            }
          }}
          onViewLeaseRequest={setLeaseRequestSelection}
          onLeaseResent={(message, emailSent) => {
            if (emailSent) {
              setSuccess(message);
            } else {
              setError(message);
            }
            setRefreshKey((key) => key + 1);
            onUpdated();
          }}
          canEdit={canManageCurrentRecords}
          onEditProperty={() => {
            editRecord(actionProperty);
          }}
          onAttentionOpen={(item) => {
            markAttentionRead(item.id);
            const targetUnitId = item.unitId ?? (
              propertyAction.type === "manage-property" ? propertyAction.unitId : undefined
            );
            if (item.paymentReportId && targetUnitId) {
              setPropertyAction({
                type: "rent",
                propertyId: propertyAction.propertyId,
                unitId: targetUnitId,
                paymentReportId: item.paymentReportId,
              });
              return;
            }
            setPropertyAction({
              type: "manage-property",
              propertyId: propertyAction.propertyId,
              ...(targetUnitId ? { unitId: targetUnitId } : {}),
              initialTab: item.paymentReportId
                ? "payments"
                : propertyTabForAttentionSection(item.section),
            });
          }}
          onRefresh={() => {
            setRefreshKey((key) => key + 1);
            onUpdated();
          }}
          onMaintenanceUpdate={updateMaintenance}
          onTicketCompleted={(ticket) => {
            setData((current) => ({
              ...current,
              requests: rowsFor(current, "requests").map((request) =>
                stringValue(request.id, "") === stringValue(ticket.id, "")
                ? { ...request, ...ticket, status: stringValue(ticket.status, "COMPLETION_REPORTED") }
                  : request,
              ),
            }));
            setRefreshKey((key) => key + 1);
            onUpdated();
          }}
          onComplete={(message, paymentId) => {
            closePropertyAction();
            setSuccess(message);
            setRefreshKey((key) => key + 1);
            onUpdated();
            if (paymentId) void downloadReceipt(paymentId);
          }}
        />
      )}
      {paymentReconciliationSelection && (
        <PaymentReconciliationDialog
          payment={paymentReconciliationSelection}
          tenancies={rowsFor(data, "tenancies")}
          charges={rowsFor(data, "charges")}
          base={base}
          currency={currency}
          onClose={() => setPaymentReconciliationSelection(null)}
          onComplete={(period) => {
            setPaymentReconciliationSelection(null);
            setSuccess(`Payment explicitly reconciled to ${rentPeriodLabel(period)} rent.`);
            setRefreshKey((key) => key + 1);
            onUpdated();
          }}
        />
      )}
    </div>
  );

  async function downloadReceipt(paymentId: string) {
    try {
      const response = await fetch(`${apiBaseUrl}${base}/rent/payments/${paymentId}/receipt`, {
        credentials: "include",
      });
      if (!response.ok) throw new Error("The receipt could not be downloaded.");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `receipt-${paymentId}.pdf`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The receipt could not be downloaded.");
    }
  }
}

type UnitBatchDraft = {
  unitNumber: string;
  floor: string;
  rentAmount: string;
  depositAmount: string;
  bedrooms: string;
  bathrooms: string;
  sizeSqm: string;
};

function PaymentReconciliationDialog({
  payment,
  tenancies,
  charges,
  base,
  currency,
  onClose,
  onComplete,
}: {
  payment: ValueRecord;
  tenancies: ValueRecord[];
  charges: ValueRecord[];
  base: string;
  currency: string;
  onClose: () => void;
  onComplete: (period: string) => void;
}) {
  const paymentId = stringValue(payment.id, "");
  const tenantId = stringValue(nested(payment, "tenant", "id") ?? payment.tenantId, "");
  const allocations = rowsFor(payment, "allocations");
  const paymentTenancyId = stringValue(nested(payment, "tenancy", "id"), "");
  const allocationTenancyIds = [...new Set(
    allocations
      .map((allocation) => stringValue(nested(allocation, "rentCharge", "tenancy", "id"), ""))
      .filter(Boolean),
  )];
  const allocationPeriods = [...new Set(
    allocations
      .map((allocation) => stringValue(nested(allocation, "rentCharge", "period"), ""))
      .filter((period) => /^\d{4}-\d{2}$/.test(period)),
  )];
  const todayPeriod = new Date().toISOString().slice(0, 7);
  const [tenancyId, setTenancyId] = useState(() =>
    allocationTenancyIds[0] || paymentTenancyId,
  );
  const [rentPeriod, setRentPeriod] = useState(() => allocationPeriods[0] ?? todayPeriod);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const availableTenancies = tenancies.filter(
    (tenancy) => stringValue(nested(tenancy, "tenant", "id"), "") === tenantId,
  );
  const selectedTenancy = availableTenancies.find(
    (tenancy) => stringValue(tenancy.id, "") === tenancyId,
  );
  const tenancyCharges = charges.filter(
    (charge) => stringValue(nested(charge, "tenancy", "id"), "") === tenancyId,
  );
  const tenancyStartPeriod = stringValue(selectedTenancy?.moveInDate, "").slice(0, 7);
  const firstPeriod = [
    tenancyStartPeriod,
    ...tenancyCharges.map((charge) => stringValue(charge.period, "")),
    ...allocationPeriods,
  ]
    .filter((period) => /^\d{4}-\d{2}$/.test(period))
    .sort()[0] ?? todayPeriod;
  const periodOptions = rentPeriodsBetween(firstPeriod, todayPeriod);
  if (!periodOptions.includes(rentPeriod)) {
    periodOptions.push(rentPeriod);
    periodOptions.sort();
  }
  const selectedCharge = tenancyCharges.find(
    (charge) => stringValue(charge.period, "") === rentPeriod,
  );
  const unallocatedAmount = unallocatedPaymentAmount(payment);
  const allocationsConflict =
    allocationTenancyIds.length > 1 || allocationPeriods.length > 1;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!paymentId || !tenancyId || !rentPeriod || unallocatedAmount <= BigInt(0)) {
      setError("Select a tenancy and rent month with an unallocated receipt balance.");
      return;
    }
    if (allocationsConflict) {
      setError("This receipt already spans multiple tenancies or rent months and cannot be reconciled.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiRequest(`${base}/rent/payments/${paymentId}/reconcile`, {
        method: "POST",
        body: JSON.stringify({ tenancyId, rentPeriod }),
      });
      onComplete(rentPeriod);
    } catch (requestError) {
      setError(
        requestError instanceof TypeError
          ? "Couldn't reach the PropEase API. Check the API connection and try again."
          : requestError instanceof Error
            ? requestError.message
            : "The payment could not be reconciled.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="landlord-form-modal-backdrop property-setup-backdrop">
      <section
        className="landlord-form-modal property-setup-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="payment-reconciliation-title"
      >
        <div className="landlord-form-modal-header">
          <div>
            <span className="dashboard-date">EXPLICIT PAYMENT RECONCILIATION</span>
            <h2 id="payment-reconciliation-title">Assign receipt to rent month</h2>
            <p>This does not change the original receipt. Only its unallocated balance will be applied.</p>
          </div>
          <button
            className="landlord-form-modal-close"
            type="button"
            aria-label="Close reconciliation"
            onClick={onClose}
            disabled={saving}
          >
            <X size={19} />
          </button>
        </div>
        <form className="rent-payment-review-form" onSubmit={(event) => void submit(event)}>
          <div className="property-setup-content">
            <section className="rent-payment-verification-card" aria-label="Receipt details">
              <div>
                <span>Tenant</span>
                <strong>{stringValue(nested(payment, "tenant", "legalName"), "Tenant")}</strong>
              </div>
              <div>
                <span>Original receipt</span>
                <strong>{formatAmount(payment.amount, currency)}</strong>
              </div>
              <div>
                <span>Unallocated balance</span>
                <strong>{formatAmount(unallocatedAmount, currency)}</strong>
              </div>
              <div>
                <span>Date received</span>
                <strong>{dateLabel(payment.receivedAt)}</strong>
              </div>
            </section>
            <label className="rent-payment-field">
              <span>Tenancy / unit</span>
              <span className="rent-payment-select-wrap">
                <select
                  required
                  value={tenancyId}
                  disabled={saving || allocationTenancyIds.length === 1 || Boolean(paymentTenancyId)}
                  onChange={(event) => setTenancyId(event.target.value)}
                >
                  <option value="">Select tenancy</option>
                  {availableTenancies.map((tenancy) => (
                    <option key={stringValue(tenancy.id)} value={stringValue(tenancy.id)}>
                      {stringValue(nested(tenancy, "unit", "property", "name"), "Property")} ·
                      {" "}{stringValue(nested(tenancy, "unit", "unitNumber"), "Unit")} ·
                      {" "}{stringValue(tenancy.status).replaceAll("_", " ")}
                    </option>
                  ))}
                </select>
                <ChevronDown size={16} aria-hidden="true" />
              </span>
            </label>
            <label className="rent-payment-field">
              <span>Rent month</span>
              <span className="rent-payment-select-wrap">
                <select
                  required
                  value={rentPeriod}
                  disabled={saving || allocationPeriods.length === 1}
                  onChange={(event) => setRentPeriod(event.target.value)}
                >
                  {periodOptions.map((period) => (
                    <option key={period} value={period}>{rentPeriodLabel(period)}</option>
                  ))}
                </select>
                <ChevronDown size={16} aria-hidden="true" />
              </span>
            </label>
            <p className="property-action-empty" role="status">
              {allocationsConflict
                ? "This receipt already has allocations across different months or tenancies."
                : selectedCharge
                  ? `${rentPeriodLabel(rentPeriod)} has a ${formatAmount(selectedCharge.balance, currency)} balance.`
                  : `No charge exists for ${rentPeriodLabel(rentPeriod)}. A charge can be created only if an active lease covers that month.`}
            </p>
            {error && <p className="property-onboarding-error" role="alert">{error}</p>}
          </div>
          <footer className="landlord-form-actions">
            <button
              className="landlord-form-cancel-button"
              type="button"
              onClick={onClose}
              disabled={saving}
            >
              Cancel
            </button>
            <button
              className="dashboard-primary-button"
              type="submit"
              disabled={saving || !tenantId || !availableTenancies.length || unallocatedAmount <= BigInt(0) || allocationsConflict}
            >
              {saving ? "Applying…" : "Apply to selected month"}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}

function PropertyNotificationPanel({
  items,
  readError,
  scope,
  onOpen,
}: {
  items: PropertyAttentionItem[];
  readError: string | null;
  scope: "property" | "unit";
  onOpen: (item: PropertyAttentionItem) => void;
}) {
  return (
    <section className="property-action-review-panel" aria-label={`${scope} notifications`}>
      <h3>Notifications ({items.length})</h3>
      {readError && <p className="property-action-empty" role="alert">{readError}</p>}
      {items.length ? items.map((item) => (
        <button
          type="button"
          className={`property-action-review-card${
            item.tone === "urgent" ? " is-urgent" : ""
          }`}
          key={item.id}
          onClick={() => onOpen(item)}
        >
          <strong>{item.title}</strong>
          <span>{item.detail}</span>
          <small>Open {item.section} · Mark as read</small>
        </button>
      )) : !readError && (
        <p className="property-action-empty">No unread notifications for this {scope}.</p>
      )}
    </section>
  );
}

function PropertyActionWorkspace({
  action,
  property,
  unit,
  details,
  attentionItems,
  actionNeededItems,
  attentionReadError,
  data,
  base,
  organisationId,
  currency,
  role,
  onUploadFile,
  onOpenFile,
  onClose,
  onReconcilePayment,
  onRecordRent,
  onReviewPaymentReport,
  onRerecordPayment,
  onAssignTenant,
  onRequestTermination,
  onAddUnit,
  onEditLease,
  onViewLeaseRequest,
  onLeaseResent,
  canEdit,
  onEditProperty,
  onAttentionOpen,
  onRefresh,
  onMaintenanceUpdate,
  onTicketCompleted,
  onComplete,
  requestText,
}: {
  action: PropertyActionState;
  property: ValueRecord;
  unit: ValueRecord | null;
  details: UnitLedgerDetails | null;
  attentionItems: PropertyAttentionItem[];
  actionNeededItems: PropertyAttentionItem[];
  attentionReadError: string | null;
  data: ValueRecord;
  base: string;
  organisationId: string;
  currency: string;
  role: string;
  onUploadFile: (file: File) => Promise<string>;
  onOpenFile: (fileId: string) => void;
  onClose: () => void;
  onRequestTermination: (lease: ValueRecord) => void;
  onReconcilePayment?: (payment: ValueRecord) => void;
  onRecordRent: (unitId?: string) => void;
  onReviewPaymentReport: (unitId: string, reportId: string) => void;
  onRerecordPayment: (unitId: string, paymentId: string) => void;
  onAssignTenant: (unitId?: string) => void;
  onAddUnit: () => void;
  onEditLease: (lease: ValueRecord) => void;
  onViewLeaseRequest: (lease: ValueRecord) => void;
  onLeaseResent: (message: string, emailSent: boolean) => void;
  canEdit: boolean;
  onEditProperty: () => void;
  onAttentionOpen: (item: PropertyAttentionItem) => void;
  onRefresh: () => void;
  onMaintenanceUpdate: (
    row: ValueRecord,
    status: string,
    changes?: ValueRecord,
    invoice?: File,
    photos?: File[],
  ) => Promise<string | null>;
  onTicketCompleted: (ticket: ValueRecord) => void;
  onComplete: (message: string, paymentId?: string) => void;
  requestText: (request: TextRequest) => Promise<string | null>;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const getMaintenancePhotoUrl = useCallback(async (fileId: string) => {
    const filesBase = base.replace(/\/landlord$/, "");
    const result = await apiRequest<{ downloadUrl: string }>(
      `${filesBase}/files/${fileId}/download-url`,
    );
    return result.downloadUrl;
  }, [base]);
  const scopedUnitId =
    action.type === "manage-property" || action.type === "manage"
      ? action.unitId
      : undefined;
  const propertyUnits = rowsFor(data, "units").filter(
    (row) =>
      propertyIdFrom(row) === action.propertyId &&
      (!scopedUnitId || stringValue(row.id, "") === scopedUnitId),
  );
  const maintenanceStaff = rowsFor(data, "members").filter(
    (member) =>
      member.status === "ACTIVE" &&
      member.role === "MAINTENANCE_STAFF" &&
      typeof member.userId === "string",
  );
  const propertyUnitIds = new Set(
    propertyUnits.map((row) => stringValue(row.id, "")).filter(Boolean),
  );
  const propertyRentCharges = rowsFor(data, "charges").filter((charge) =>
    propertyUnitIds.has(stringValue(nested(charge, "tenancy", "unit", "id"), "")),
  );
  const propertyTenancies = rowsFor(data, "tenancies").filter((row) =>
    scopedUnitId
      ? stringValue(nested(row, "unit", "id") ?? row.unitId, "") === scopedUnitId
      : propertyUnitIds.has(stringValue(nested(row, "unit", "id"), "")) ||
        stringValue(nested(row, "property", "id"), "") === action.propertyId,
  );
  const propertyTenancyIds = new Set(
    propertyTenancies.map((row) => stringValue(row.id, "")).filter(Boolean),
  );
  const propertyPaymentReports = rowsFor(data, "paymentReports")
    .filter((report) =>
      report.status === "PENDING" &&
      propertyTenancyIds.has(stringValue(nested(report, "tenancy", "id"), "")),
    )
    .sort((left, right) =>
      stringValue(right.createdAt, "").localeCompare(stringValue(left.createdAt, "")),
    );
  const propertyLeases = rowsFor(data, "leases").filter((row) =>
    propertyTenancyIds.has(stringValue(nested(row, "tenancy", "id"), "")),
  );
  const propertyMaintenance = rowsFor(data, "requests").filter((row) =>
    scopedUnitId
      ? stringValue(nested(row, "unit", "id") ?? row.unitId, "") === scopedUnitId
      : propertyUnitIds.has(stringValue(nested(row, "unit", "id"), "")) ||
        stringValue(nested(row, "property", "id"), "") === action.propertyId,
  );
  const propertyInspections = rowsFor(data, "inspections").filter((row) =>
    scopedUnitId
      ? stringValue(nested(row, "unit", "id") ?? row.unitId, "") === scopedUnitId
      : propertyUnitIds.has(stringValue(nested(row, "unit", "id"), "")) ||
        stringValue(nested(row, "property", "id"), "") === action.propertyId,
  );
  const propertyPayments = rowsFor(data, "payments").filter((payment) => {
    const directTenancyId = stringValue(nested(payment, "tenancy", "id") ?? payment.tenancyId, "");
    const allocatedTenancyIds = rowsFor(payment, "allocations").map((allocation) =>
      stringValue(nested(allocation, "rentCharge", "tenancy", "id"), ""),
    );
    return propertyTenancyIds.has(directTenancyId) ||
      allocatedTenancyIds.some((tenancyId) => propertyTenancyIds.has(tenancyId));
  });
  const propertyPaymentRows = propertyPayments
    .map((payment) => {
      const directTenancyId = stringValue(
        nested(payment, "tenancy", "id") ?? payment.tenancyId,
        "",
      );
      const allocations = rowsFor(payment, "allocations");
      const allocatedTenancyIds = allocations
        .map((allocation) => stringValue(nested(allocation, "rentCharge", "tenancy", "id"), ""))
        .filter(Boolean);
      const tenancy = propertyTenancies.find(
        (row) => stringValue(row.id, "") === directTenancyId,
      ) ?? propertyTenancies.find(
        (row) => allocatedTenancyIds.includes(stringValue(row.id, "")),
      ) ?? null;
      const rentPeriods = [...new Set(allocations
        .map((allocation) => stringValue(nested(allocation, "rentCharge", "period"), ""))
        .filter(Boolean))];
      return { payment, tenancy, rentPeriods };
    })
    .sort((left, right) =>
      stringValue(right.payment.receivedAt ?? right.payment.createdAt, "")
        .localeCompare(stringValue(left.payment.receivedAt ?? left.payment.createdAt, "")),
    );
  const inspectionPropertyUnits = propertyUnits.filter((row) => row.status !== "ARCHIVED");
  const propertyInspectionUnit = inspectionPropertyUnits.length === 1
    ? inspectionPropertyUnits[0]
    : null;
  const propertyInspectionUnitId = stringValue(propertyInspectionUnit?.id, "");
  const propertyInspectionTenant = propertyTenancies.find(
    (row) =>
      stringValue(nested(row, "unit", "id"), "") === propertyInspectionUnitId &&
      row.status === "ACTIVE",
  ) ?? null;
  const propertyInspectionTenancyId = stringValue(propertyInspectionTenant?.id, "");
  const propertyInspectionLease = propertyLeases.find(
    (row) =>
      row.status === "ACTIVE" &&
      stringValue(nested(row, "tenancy", "id"), "") === propertyInspectionTenancyId,
  ) ?? null;
  const propertyUnitInspections = propertyInspectionUnit
    ? propertyInspections.filter(
        (row) => stringValue(nested(row, "unit", "id"), "") === propertyInspectionUnitId,
      )
    : [];
  const activePropertyUnits = propertyUnits.filter((row) => row.status !== "ARCHIVED");
  const activePropertyLeases = propertyLeases.filter((lease) => lease.status === "ACTIVE");
  const activePropertyTenantNames = Array.from(new Set(
    activePropertyLeases
      .map((lease) => stringValue(nested(lease, "tenancy", "tenant", "legalName"), ""))
      .filter(Boolean),
  ));
  const nextRentPaymentDate = activePropertyLeases
    .map((lease) => nextMonthlyPaymentDate(stringValue(lease.startDate, ""), new Date(), lease.dueDay) ?? "")
    .filter(Boolean)
    .sort((left, right) => left.localeCompare(right))[0] ?? "";
  const openPropertyMaintenance = propertyMaintenance.filter(
    (request) => !["COMPLETED", "REJECTED"].includes(stringValue(request.status, "")),
  );
  const completedPropertyInspectionCount = propertyInspections.filter(
    (inspection) => inspection.status === "COMPLETED",
  ).length;
  // Rent from active leases only; vacant units are not expected to pay.
  const expectedMonthlyRent = activePropertyLeases.reduce(
    (total, lease) => total + amountMinorUnits(lease.rentAmount),
    BigInt(0),
  );
  const outstandingPropertyBalance = propertyRentCharges
    .filter((charge) => charge.status !== "VOID")
    .reduce((total, charge) => total + amountMinorUnits(charge.balance), BigInt(0));
  const propertyActivityItems: PropertyActivityItem[] = [];
  const addPropertyActivity = (
    item: Omit<PropertyActivityItem, "timestamp">,
    ...dateValues: unknown[]
  ) => {
    const timestamp = dateValues
      .map((value) => stringValue(value, ""))
      .find((value) => value && !Number.isNaN(Date.parse(value)));
    if (timestamp) propertyActivityItems.push({ ...item, timestamp });
  };
  propertyInspections.forEach((inspection) => {
    addPropertyActivity(
      {
        id: `inspection-${stringValue(inspection.id, "")}`,
        kind: "inspection",
        title: `Inspection · ${stringValue(inspection.type, "Property inspection").replaceAll("_", " ")}`,
        detail: `Unit ${stringValue(nested(inspection, "unit", "unitNumber"), "Rental space")}`,
        status: stringValue(inspection.status, "PENDING").replaceAll("_", " "),
      },
      inspection.inspectedAt,
      inspection.updatedAt,
      inspection.createdAt,
    );
  });
  propertyLeases.forEach((lease) => {
    addPropertyActivity(
      {
        id: `lease-${stringValue(lease.id, "")}`,
        kind: "lease",
        title: leaseActivityTitle(stringValue(lease.status, "")),
        detail: `${stringValue(nested(lease, "tenancy", "tenant", "legalName"), "Tenant")} · Unit ${stringValue(nested(lease, "tenancy", "unit", "unitNumber"), "Rental space")}`,
      },
      lease.updatedAt,
      lease.createdAt,
    );
  });
  propertyMaintenance.forEach((request) => {
    addPropertyActivity(
      {
        id: `maintenance-${stringValue(request.id, "")}`,
        kind: "maintenance",
        title: `Maintenance · ${stringValue(request.category, "Request")}`,
        detail: `Unit ${stringValue(nested(request, "unit", "unitNumber"), "Rental space")}`,
        status: stringValue(request.status, "SUBMITTED").replaceAll("_", " "),
      },
      request.updatedAt,
      request.completedAt,
      request.createdAt,
    );
  });
  propertyPaymentRows.forEach(({ payment, tenancy }) => {
    addPropertyActivity(
      {
        id: `payment-${stringValue(payment.id, "")}`,
        kind: "payment",
        title: payment.reversedAt ? "Rent payment reversed" : "Rent payment received",
        detail: `${stringValue(nested(payment, "tenant", "legalName") ?? nested(tenancy, "tenant", "legalName"), "Tenant")} · Unit ${stringValue(nested(tenancy, "unit", "unitNumber"), "Rental space")} · ${formatAmount(payment.amount, currency)}`,
      },
      payment.reversedAt,
      payment.receivedAt,
      payment.createdAt,
    );
  });
  propertyActivityItems.sort(
    (left, right) => Date.parse(right.timestamp) - Date.parse(left.timestamp),
  );
  const templateUnit = propertyUnits[0];
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<
    "ALL" | "PENDING" | "RECORDED" | "REVERSED"
  >("ALL");
  const [paymentSearch, setPaymentSearch] = useState("");
  const [paymentSort, setPaymentSort] = useState<
    "date-desc" | "date-asc" | "amount-desc" | "amount-asc"
  >("date-desc");
  const paymentSearchTerm = paymentSearch.trim().toLowerCase();
  const paymentCounts = {
    all: propertyPaymentReports.length + propertyPaymentRows.length,
    pending: propertyPaymentReports.length,
    recorded: propertyPaymentRows.filter(({ payment }) => !payment.reversedAt).length,
    reversed: propertyPaymentRows.filter(({ payment }) => Boolean(payment.reversedAt)).length,
  };
  const paymentTableRows = [
    ...propertyPaymentReports.map((report) => ({
      kind: "report" as const,
      report,
      date: stringValue(report.receivedAt ?? report.createdAt, ""),
      amount: amountMinorUnits(report.amount),
    })),
    ...propertyPaymentRows.map((row) => ({
      kind: "payment" as const,
      ...row,
      date: stringValue(row.payment.receivedAt ?? row.payment.createdAt, ""),
      amount: amountMinorUnits(row.payment.amount),
    })),
  ]
    .filter((row) => {
      const matchesStatus = paymentStatusFilter === "ALL" ||
        (paymentStatusFilter === "PENDING" && row.kind === "report") ||
        (row.kind === "payment" && (
          paymentStatusFilter === "REVERSED"
            ? Boolean(row.payment.reversedAt)
            : paymentStatusFilter === "RECORDED" && !row.payment.reversedAt
        ));
      if (!matchesStatus) return false;
      if (!paymentSearchTerm) return true;
      const searchFields = row.kind === "report"
        ? [
            nested(row.report, "tenant", "legalName"),
            nested(row.report, "tenancy", "unit", "unitNumber"),
            nested(row.report, "tenancy", "property", "name"),
            row.report.rentPeriod,
            row.report.method,
            row.report.reference,
            row.report.amount,
            dateLabel(row.report.receivedAt ?? row.report.createdAt),
            "pending review",
          ]
        : [
            nested(row.payment, "tenant", "legalName") ?? nested(row.tenancy, "tenant", "legalName"),
            nested(row.tenancy ?? {}, "unit", "unitNumber"),
            nested(row.tenancy ?? {}, "unit", "property", "name"),
            ...row.rentPeriods,
            row.payment.method,
            row.payment.reference,
            row.payment.amount,
            row.payment.id,
            dateLabel(row.payment.receivedAt ?? row.payment.createdAt),
            row.payment.reversedAt ? "reversed" : "recorded",
          ];
      return searchFields.some((value) =>
        stringValue(value, "").toLowerCase().includes(paymentSearchTerm),
      );
    })
    .sort((left, right) => {
      const comparison = paymentSort.startsWith("date")
        ? left.date.localeCompare(right.date)
        : left.amount < right.amount
          ? -1
          : left.amount > right.amount
            ? 1
            : 0;
      return paymentSort.endsWith("desc") ? -comparison : comparison;
    });
  const [tab, setTab] = useState<PropertyActionTab>(
    (() => {
      const requestedTab = action.type === "manage" || action.type === "manage-property"
        ? action.initialTab ?? "overview"
        : "overview";
      return requestedTab;
    })(),
  );
  const [rentStep, setRentStep] = useState<0 | 1>(0);
  const [rentPaymentType, setRentPaymentType] = useState<"RENT" | "SECURITY_DEPOSIT">("RENT");
  const [selectedRentTenancyId, setSelectedRentTenancyId] = useState(() =>
    stringValue(details?.activeTenancy?.id, ""),
  );
  const [selectedRentPaymentReportId, setSelectedRentPaymentReportId] = useState<string | null>(null);
  const autoSelectedPaymentReportId = useRef<string | null>(null);
  const [showRentRejectionForm, setShowRentRejectionForm] = useState(false);
  const [rentPaymentRejectionReason, setRentPaymentRejectionReason] = useState("");
  const [unitRows, setUnitRows] = useState<UnitBatchDraft[]>(() => [{
    unitNumber: stringValue(property.type, "").toUpperCase() === "HOUSE"
      ? "Main Residence"
      : "",
    floor: "",
    rentAmount: String(templateUnit?.rentAmount ?? ""),
    depositAmount: String(templateUnit?.depositAmount ?? "0"),
    bedrooms: "",
    bathrooms: "",
    sizeSqm: "",
  }]);
  const [rentForm, setRentForm] = useState(() => ({
    amount: (() => {
      const period = today.slice(0, 7);
      const tenancyId = stringValue(details?.activeTenancy?.id, "");
      const periodBalance = rowsFor(data, "charges")
        .filter((charge) =>
          stringValue(nested(charge, "tenancy", "id"), "") === tenancyId &&
          stringValue(charge.period, "") === period &&
          charge.status !== "VOID",
        )
        .reduce((total, charge) => total + amountMinorUnits(charge.balance), BigInt(0));
      if (periodBalance > BigInt(0)) return minorUnitsInput(periodBalance, currency);
      const monthlyRate =
        details?.rentAmount ??
        nested(details?.activeTenancy ?? {}, "leases", "0", "rentAmount");
      return monthlyRate ? minorUnitsInput(amountMinorUnits(monthlyRate), currency) : "";
    })(),
    rentPeriod: today.slice(0, 7),
    method: "MTN_MOMO",
    reference: "",
    note: "Rent payment",
    receivedAt: today,
  }));
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [uploadedProofFileId, setUploadedProofFileId] = useState<string | null>(null);
  const proofFileInputRef = useRef<HTMLInputElement>(null);
  const [reversalPaymentId, setReversalPaymentId] = useState<string | null>(null);
  const [reversalReason, setReversalReason] = useState("");
  const [ledgerSearch, setLedgerSearch] = useState("");
  const [ledgerTypeFilter, setLedgerTypeFilter] = useState("all");
  const [ledgerFromDate, setLedgerFromDate] = useState("");
  const [ledgerToDate, setLedgerToDate] = useState("");
  const [repairSavingId, setRepairSavingId] = useState<string | null>(null);
  const [expandedMaintenanceRequests, setExpandedMaintenanceRequests] = useState<Record<string, boolean>>({});
  const [expandedMaintenanceControls, setExpandedMaintenanceControls] = useState<Record<string, boolean>>({});
  const [editingMaintenanceAssignments, setEditingMaintenanceAssignments] = useState<Record<string, boolean>>({});
  const [maintenanceAssignmentDrafts, setMaintenanceAssignmentDrafts] = useState<
    Record<string, { userId: string; name: string; phone: string; note: string }>
  >({});
  const [unitEditOpen, setUnitEditOpen] = useState(false);
  const [unitEditSaving, setUnitEditSaving] = useState(false);
  const [unitEditError, setUnitEditError] = useState<string | null>(null);
  const [leasePreview, setLeasePreview] = useState<{
    leaseId: string;
    document: LeaseAgreementDocumentData;
  } | null>(null);
  const [leasePreviewLoadingId, setLeasePreviewLoadingId] = useState<string | null>(null);
  const [leaseResendingId, setLeaseResendingId] = useState<string | null>(null);
  const [leaseResendFeedback, setLeaseResendFeedback] = useState<{
    leaseId: string;
    status: "pending" | "success" | "error";
    message: string;
  } | null>(null);
  const [unitEditForm, setUnitEditForm] = useState(() => ({
    unitNumber: stringValue(unit?.unitNumber, ""),
    floor: stringValue(unit?.floor, ""),
    bedrooms: stringValue(unit?.bedrooms, ""),
    bathrooms: stringValue(unit?.bathrooms, ""),
    sizeSqm: stringValue(unit?.sizeSqm, ""),
    rentAmount: stringValue(unit?.rentAmount, ""),
    depositAmount: stringValue(unit?.depositAmount, "0"),
    utilityArrangement: stringValue(unit?.utilityArrangement, ""),
  }));
  const isHouse = stringValue(property.type, "").toUpperCase() === "HOUSE";
  const isCommercial = stringValue(property.type, "").toUpperCase() === "COMMERCIAL";
  const hasCurrentHouseTenancy = isHouse && rowsFor(data, "tenancies").some(
    (tenancy) =>
      propertyIdFrom(tenancy) === action.propertyId &&
      ["ACTIVE", "UPCOMING"].includes(stringValue(tenancy.status, "")),
  );
  const houseBedrooms = isHouse ? stringValue(activePropertyUnits[0]?.bedrooms, "") : "";
  const houseBathrooms = isHouse ? stringValue(activePropertyUnits[0]?.bathrooms, "") : "";
  const hasLease = Boolean(details?.activeTenancy || details?.upcomingTenancy);

  const onLeasePreviewReady = useCallback((_ready: boolean) => {}, []);

  async function viewLeaseAgreement(leaseId: string) {
    setLeasePreviewLoadingId(leaseId);
    setError(null);
    try {
      const request = () =>
        fetch(`${apiBaseUrl}${base}/leases/${leaseId}/agreement`, {
          credentials: "include",
        });
      let response = await request();
      if (response.status === 401 && await refreshSession()) {
        response = await request();
      }
      if (!response.ok) {
        const body = await response.json().catch(() => undefined) as ApiError | undefined;
        const message = Array.isArray(body?.message)
          ? body.message.join(". ")
          : body?.message;
        throw new Error(message || `The lease agreement could not be opened (${response.status}).`);
      }

      setLeasePreview({
        leaseId,
        document: await response.json() as LeaseAgreementDocumentData,
      });
    } catch (requestError) {
      setError(
        requestError instanceof TypeError
          ? "Couldn't reach the PropEase API. Check the API connection and try again."
          : requestError instanceof Error
            ? requestError.message
            : "The lease agreement could not be opened.",
      );
    } finally {
      setLeasePreviewLoadingId(null);
    }
  }

  async function resendLeaseOffer(lease: ValueRecord) {
    const leaseId = stringValue(lease.id, "");
    if (!leaseId) {
      setError("The lease record could not be identified.");
      return;
    }
    setLeaseResendingId(leaseId);
    setLeaseResendFeedback({
      leaseId,
      status: "pending",
      message: "Sending the review email…",
    });
    setError(null);
    try {
      const result = await apiRequest<{ emailSent?: boolean }>(
        `${base}/leases/${leaseId}/tenant-lease-onboardings/resend`,
        { method: "POST", body: JSON.stringify({}) },
      );
      const emailSent = result.emailSent === true;
      const message = emailSent
        ? "Review email accepted by the email provider for delivery."
        : "Lease remains pending, but the email provider did not accept the review email.";
      setLeaseResendFeedback({
        leaseId,
        status: emailSent ? "success" : "error",
        message,
      });
      onLeaseResent(message, emailSent);
    } catch (requestError) {
      const message =
        requestError instanceof Error
          ? requestError.message
          : "The lease review email could not be resent.";
      setLeaseResendFeedback({ leaseId, status: "error", message });
      setError(
        message,
      );
    } finally {
      setLeaseResendingId(null);
    }
  }

  async function saveUnitDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!unit || !canEdit || unitEditSaving) return;

    const bedrooms = Number(unitEditForm.bedrooms);
    const bathrooms = Number(unitEditForm.bathrooms);
    const sizeSqm = Number(unitEditForm.sizeSqm);
    const rentAmount = Number(unitEditForm.rentAmount);
    const depositAmount = Number(unitEditForm.depositAmount);
    const hasResidentialDetails = !isCommercial;
    if (!isHouse && !unitEditForm.unitNumber.trim()) {
      setUnitEditError("Enter a unit number or name.");
      return;
    }
    if (
      hasResidentialDetails &&
      ((isHouse && (!unitEditForm.bedrooms || !unitEditForm.bathrooms || !unitEditForm.sizeSqm)) ||
        (unitEditForm.bedrooms && (!Number.isInteger(bedrooms) || bedrooms < 0 || bedrooms > 100)) ||
        (unitEditForm.bathrooms && (!Number.isInteger(bathrooms) || bathrooms < 0 || bathrooms > 100)))
    ) {
      setUnitEditError("Enter valid bedroom and bathroom counts (0–100); all three home details are required for a house.");
      return;
    }
    if (unitEditForm.sizeSqm && (!Number.isFinite(sizeSqm) || sizeSqm <= 0)) {
      setUnitEditError("Enter a positive area.");
      return;
    }
    if (!hasLease && (!Number.isFinite(rentAmount) || rentAmount <= 0)) {
      setUnitEditError("Enter a positive monthly asking rent.");
      return;
    }
    if (!hasLease && (!Number.isFinite(depositAmount) || depositAmount < 0)) {
      setUnitEditError("Enter a deposit of zero or more.");
      return;
    }
    if (
      !hasLease &&
      currency === "RWF" &&
      (!Number.isInteger(rentAmount) || !Number.isInteger(depositAmount))
    ) {
      setUnitEditError("RWF rent and deposit must be entered as whole francs.");
      return;
    }

    const input: Record<string, string | number> = {
      utilityArrangement: unitEditForm.utilityArrangement.trim(),
    };
    if (!isHouse) {
      input.unitNumber = unitEditForm.unitNumber.trim();
      input.floor = unitEditForm.floor.trim();
    }
    if (hasResidentialDetails) {
      if (unitEditForm.bedrooms) input.bedrooms = bedrooms;
      if (unitEditForm.bathrooms) input.bathrooms = bathrooms;
    }
    if (unitEditForm.sizeSqm) input.sizeSqm = unitEditForm.sizeSqm;
    if (!hasLease) {
      input.rentAmount = unitEditForm.rentAmount;
      input.depositAmount = unitEditForm.depositAmount;
    }

    setUnitEditSaving(true);
    setUnitEditError(null);
    try {
      await apiRequest(`${base}/units/${stringValue(unit.id)}`, {
        method: "PATCH",
        body: JSON.stringify(input),
      });
      setUnitEditOpen(false);
      onRefresh();
    } catch (requestError) {
      setUnitEditError(
        requestError instanceof TypeError
          ? "Couldn't reach the PropEase API. Check the API connection and try again."
          : requestError instanceof Error
            ? requestError.message
            : "Unit details could not be updated.",
      );
    } finally {
      setUnitEditSaving(false);
    }
  }

  function openUnitEditForm() {
    setUnitEditError(null);
    setUnitEditForm({
      unitNumber: stringValue(unit?.unitNumber, ""),
      floor: stringValue(unit?.floor, ""),
      bedrooms: stringValue(unit?.bedrooms, ""),
      bathrooms: stringValue(unit?.bathrooms, ""),
      sizeSqm: stringValue(unit?.sizeSqm, ""),
      rentAmount: stringValue(unit?.rentAmount, ""),
      depositAmount: stringValue(unit?.depositAmount, "0"),
      utilityArrangement: stringValue(unit?.utilityArrangement, ""),
    });
    setUnitEditOpen(true);
  }

  function renderUnitEditForm() {
    return (
      <form className="property-action-form unit-edit-form" onSubmit={(event) => void saveUnitDetails(event)}>
        <div className="property-setup-content">
          <h3>{isHouse ? "Edit house details" : "Edit rental unit"}</h3>
          {hasLease && (
            <p className="property-action-empty">
              Rent and deposit are locked while an active or upcoming lease is in place. Physical details remain editable.
            </p>
          )}
          <div className="landlord-form-grid">
            {!isHouse && (
              <>
                <label className="landlord-field">
                  <span>Unit name / number</span>
                  <input
                    required
                    maxLength={80}
                    value={unitEditForm.unitNumber}
                    onChange={(event) => setUnitEditForm((current) => ({ ...current, unitNumber: event.target.value }))}
                  />
                </label>
                <label className="landlord-field">
                  <span>Floor</span>
                  <input
                    maxLength={40}
                    value={unitEditForm.floor}
                    onChange={(event) => setUnitEditForm((current) => ({ ...current, floor: event.target.value }))}
                  />
                </label>
              </>
            )}
            {!isCommercial && (
              <>
                <label className="landlord-field">
                  <span>Bedrooms{isHouse ? " *" : ""}</span>
                  <input
                    required={isHouse}
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    value={unitEditForm.bedrooms}
                    onChange={(event) => setUnitEditForm((current) => ({ ...current, bedrooms: event.target.value }))}
                  />
                </label>
                <label className="landlord-field">
                  <span>Bathrooms{isHouse ? " *" : ""}</span>
                  <input
                    required={isHouse}
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    value={unitEditForm.bathrooms}
                    onChange={(event) => setUnitEditForm((current) => ({ ...current, bathrooms: event.target.value }))}
                  />
                </label>
              </>
            )}
            <label className="landlord-field">
              <span>Area (m²){isHouse ? " *" : ""}</span>
              <input
                required={isHouse}
                type="number"
                min="0.01"
                step="0.01"
                value={unitEditForm.sizeSqm}
                onChange={(event) => setUnitEditForm((current) => ({ ...current, sizeSqm: event.target.value }))}
              />
            </label>
            {!hasLease && (
              <>
                <label className="landlord-field">
                  <span>Monthly asking rent ({currency})</span>
                  <input
                    required
                    type="number"
                    min={currency === "RWF" ? "1" : "0.01"}
                    step={currency === "RWF" ? "1" : "0.01"}
                    value={unitEditForm.rentAmount}
                    onChange={(event) => setUnitEditForm((current) => ({ ...current, rentAmount: event.target.value }))}
                  />
                </label>
                <label className="landlord-field">
                  <span>Required deposit ({currency})</span>
                  <input
                    required
                    type="number"
                    min="0"
                    step={currency === "RWF" ? "1" : "0.01"}
                    value={unitEditForm.depositAmount}
                    onChange={(event) => setUnitEditForm((current) => ({ ...current, depositAmount: event.target.value }))}
                  />
                </label>
              </>
            )}
            <label className="landlord-field">
              <span>Utility arrangement</span>
              <input
                maxLength={120}
                value={unitEditForm.utilityArrangement}
                onChange={(event) => setUnitEditForm((current) => ({ ...current, utilityArrangement: event.target.value }))}
              />
            </label>
          </div>
          {unitEditError && <p className="property-onboarding-error" role="alert">{unitEditError}</p>}
        </div>
        <footer className="landlord-form-actions">
          <button
            className="dashboard-secondary-button"
            type="button"
            disabled={unitEditSaving}
            onClick={() => {
              setUnitEditOpen(false);
              setUnitEditError(null);
            }}
          >
            Cancel
          </button>
          <button className="dashboard-primary-button" type="submit" disabled={unitEditSaving || !canEdit}>
            {unitEditSaving ? <LoaderCircle className="landlord-spinner" size={15} /> : <Check size={15} />}
            {unitEditSaving ? "Saving…" : "Save details"}
          </button>
        </footer>
      </form>
    );
  }

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const isManagePage = action.type === "manage-property" || action.type === "manage";
    if (!isManagePage) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
      document.body.classList.add("property-manage-page-open");
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving && !unitEditSaving) onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.body.classList.remove("property-manage-page-open");
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [action.type, onClose, saving, unitEditSaving]);

  const tenancy = details?.tenancy ?? null;
  const rentTenancies = rowsFor(data, "tenancies").filter(
    (row) =>
      row.status === "ACTIVE" &&
      (action.type !== "rent" || stringValue(nested(row, "unit", "id"), "") === action.unitId),
  );
  if (
    details?.activeTenancy &&
    !rentTenancies.some((row) => stringValue(row.id, "") === stringValue(details.activeTenancy?.id, ""))
  ) {
    rentTenancies.unshift(details.activeTenancy);
  }
  const rentTenancy =
    rentTenancies.find((row) => stringValue(row.id, "") === selectedRentTenancyId) ??
    details?.activeTenancy ??
    null;
  const rentPaymentReports = rowsFor(data, "paymentReports").filter(
    (report) =>
      report.status === "PENDING" &&
      rentTenancies.some(
        (row) => stringValue(row.id, "") === stringValue(nested(report, "tenancy", "id"), ""),
      ),
  );
  const selectedRentPaymentReport = rentPaymentReports.find(
    (report) => stringValue(report.id, "") === selectedRentPaymentReportId,
  );
  const rentPaymentReportSelected = Boolean(selectedRentPaymentReport);
  const tenancyId = action.type === "rent"
    ? stringValue(rentTenancy?.id, "")
    : stringValue(tenancy?.id, "");
  const unitId = stringValue(unit?.id, "");
  const unitTenancyIds = new Set(
    rowsFor(data, "tenancies")
      .filter((row) => stringValue(nested(row, "unit", "id"), "") === unitId)
      .map((row) => stringValue(row.id, ""))
      .filter(Boolean),
  );
  for (const relatedTenancy of [tenancy, details?.activeTenancy, details?.upcomingTenancy]) {
    const relatedTenancyId = stringValue(relatedTenancy?.id, "");
    if (relatedTenancyId) unitTenancyIds.add(relatedTenancyId);
  }
  const currentTenant = details?.tenantName || stringValue(nested(tenancy ?? {}, "tenant", "legalName"), "");
  const unitPropertyType = stringValue(property.type, "Rental unit")
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
  const unitBedroomCount = stringValue(unit?.bedrooms, "");
  const unitBathroomCount = stringValue(unit?.bathrooms, "");
  const unitArea = stringValue(unit?.sizeSqm, "");
  const unitOccupancyStatus = details?.activeTenancy
    ? "Occupied"
    : details?.upcomingTenancy
      ? "Upcoming"
      : "Vacant";
  const unitHeaderSubtitle = [
    stringValue(property.address, ""),
    [
      unitBedroomCount && unitBedroomCount !== "0" ? `${unitBedroomCount}BR` : "",
      unitPropertyType,
      unitBathroomCount && unitBathroomCount !== "0" ? `${unitBathroomCount} bath` : "",
      unitArea ? `${unitArea} m²` : "",
    ].filter(Boolean).join(" · "),
  ].filter(Boolean).join(" · ");
  const rentTenantName = stringValue(nested(rentTenancy ?? {}, "tenant", "legalName"), currentTenant);
  const rentPropertyName = stringValue(
    nested(rentTenancy ?? {}, "property", "name") ??
      nested(rentTenancy ?? {}, "unit", "property", "name"),
    stringValue(property.name),
  );
  const rentUnitName = stringValue(nested(rentTenancy ?? {}, "unit", "unitNumber"), stringValue(unit?.unitNumber, "Rental space"));
  const rentMonthlyRate = nested(rentTenancy ?? {}, "leases", "0", "rentAmount") ??
    (rentTenancy && stringValue(rentTenancy.id, "") === stringValue(details?.activeTenancy?.id, "")
      ? details?.rentAmount
      : nested(rentTenancy ?? {}, "unit", "rentAmount"));
  const allCharges = tenancyId
    ? rowsFor(data, "charges").filter(
        (row) =>
          stringValue(nested(row, "tenancy", "id"), "") === tenancyId &&
          row.status !== "VOID",
      )
    : [];
  const unitLedgerCharges = rowsFor(data, "charges").filter(
    (row) =>
      unitTenancyIds.has(stringValue(nested(row, "tenancy", "id"), "")) &&
      row.status !== "VOID",
  );
  const unitOpenBalance = unitLedgerCharges.reduce(
    (total, charge) => {
      const balance = amountMinorUnits(charge.balance);
      return total + (balance > BigInt(0) ? balance : BigInt(0));
    },
    BigInt(0),
  );
  const selectedPeriodCharge = allCharges.find(
    (row) => stringValue(row.period, "") === rentForm.rentPeriod,
  );
  const openCharges = allCharges
    .filter((row) => stringValue(row.period, "") === rentForm.rentPeriod)
    .filter((row) => amountMinorUnits(row.balance) > BigInt(0))
    .sort((left, right) =>
      stringValue(left.dueDate, "").localeCompare(stringValue(right.dueDate, "")) ||
      stringValue(left.period, "").localeCompare(stringValue(right.period, "")),
    );
  const totalOpenBalance = openCharges.reduce(
    (sum, row) => sum + amountMinorUnits(row.balance),
    BigInt(0),
  );
  const receivedAmount = tryAmountMinorUnits(rentForm.amount);
  const rentAllocations = receivedAmount === null ? [] : allocateRent(openCharges, receivedAmount, currency);
  const allocatedAmount = rentAllocations.reduce(
    (sum, allocation) => sum + amountMinorUnits(allocation.amount),
    BigInt(0),
  );
  const balanceAfterPayment = totalOpenBalance > allocatedAmount
    ? totalOpenBalance - allocatedAmount
    : BigInt(0);
  const advanceCredit = receivedAmount !== null && receivedAmount > allocatedAmount
    ? receivedAmount - allocatedAmount
    : BigInt(0);
  const unitLeases = rowsFor(data, "leases")
    .filter((row) => unitTenancyIds.has(stringValue(nested(row, "tenancy", "id"), "")))
    .sort((left, right) =>
      stringValue(right.startDate, "").localeCompare(stringValue(left.startDate, "")),
    );
  const rentPeriodStart = [
    stringValue(rentTenancy?.moveInDate, "").slice(0, 7),
    ...allCharges.map((charge) => stringValue(charge.period, "")),
  ]
    .filter((period) => /^\d{4}-\d{2}$/.test(period))
    .sort()[0] ?? today.slice(0, 7);
  const rentPeriodOptions = rentPeriodsBetween(rentPeriodStart, today.slice(0, 7));
  if (!rentPeriodOptions.includes(rentForm.rentPeriod)) {
    rentPeriodOptions.push(rentForm.rentPeriod);
    rentPeriodOptions.sort();
  }
  const unitDeposits = rowsFor(data, "deposits").filter(
    (row) => unitTenancyIds.has(stringValue(nested(row, "tenancy", "id"), "")),
  );
  const unitPayments = rowsFor(data, "payments").filter((row) => {
    const directTenancyId = stringValue(nested(row, "tenancy", "id"), "");
    const allocationTenancyIds = rowsFor(row, "allocations")
      .map((allocation) => stringValue(nested(allocation, "rentCharge", "tenancy", "id"), ""))
      .filter(Boolean);
    const paymentTenantId = stringValue(nested(row, "tenant", "id") ?? row.tenantId, "");
    const tenantTenancies = rowsFor(data, "tenancies").filter(
      (tenancyRow) => stringValue(nested(tenancyRow, "tenant", "id"), "") === paymentTenantId,
    );
    return (
      (directTenancyId && unitTenancyIds.has(directTenancyId)) ||
      allocationTenancyIds.some((allocationTenancyId) => unitTenancyIds.has(allocationTenancyId)) ||
      (!directTenancyId &&
        allocationTenancyIds.length === 0 &&
        tenantTenancies.length === 1 &&
        unitTenancyIds.has(stringValue(tenantTenancies[0].id, "")))
    );
  });
  const currentUnitDeposit = unitDeposits.find(
    (deposit) => stringValue(nested(deposit, "tenancy", "id"), "") === tenancyId,
  );
  const isSecurityDepositPayment = rentPaymentType === "SECURITY_DEPOSIT";
  const remainingDepositAmount = currentUnitDeposit
    ? amountMinorUnits(currentUnitDeposit.requiredAmount) - amountMinorUnits(currentUnitDeposit.receivedAmount)
    : BigInt(0);
  const totalUnitDepositHeld = unitDeposits.length
    ? unitDeposits.reduce((total, deposit) => total + amountMinorUnits(deposit.heldBalance), BigInt(0))
    : details?.depositHeld;
  const ledgerHistory: Array<{
    id: string;
    kind: "payment" | "charge" | "deposit";
    date: string;
    title: string;
    details: string;
    amount: unknown;
    record: ValueRecord;
  }> = [
    ...unitPayments.map((payment) => {
      const periods = rowsFor(payment, "allocations")
        .map((allocation) => stringValue(nested(allocation, "rentCharge", "period"), ""))
        .filter(Boolean);
      const title = payment.paymentType === "SECURITY_DEPOSIT"
        ? "Security deposit received"
        : periods.length
          ? `${rentPeriodLabel(periods[0])} Rent`
          : stringValue(payment.note, "Rent payment");
      const details = [
        stringValue(payment.receivedAt, "").slice(0, 10),
        stringValue(payment.method, "").replaceAll("_", " "),
        stringValue(payment.reference, "MANUAL-ENTRY"),
      ].filter(Boolean).join(" · ");
      return {
        id: `payment-${stringValue(payment.id, "")}`,
        kind: "payment" as const,
        date: stringValue(payment.receivedAt, "").slice(0, 10),
        title,
        details,
        amount: payment.amount,
        record: payment,
      };
    }),
    ...unitLedgerCharges.map((charge) => ({
      id: `charge-${stringValue(charge.id, "")}`,
      kind: "charge" as const,
      date: stringValue(charge.dueDate, "").slice(0, 10),
      title: `${rentPeriodLabel(charge.period)} Rent Charge`,
      details: `Due ${dateLabel(charge.dueDate)} · ${stringValue(charge.status, "").replaceAll("_", " ")} · Balance ${formatAmount(charge.balance, currency)}`,
      amount: charge.amount,
      record: charge,
    })),
    ...unitDeposits.flatMap((deposit) =>
      rowsFor(deposit, "transactions").map((transaction) => {
        const type = stringValue(transaction.type, "ADJUSTMENT");
        const title = type === "RECEIPT"
          ? "Deposit received"
          : type === "REFUND"
            ? "Deposit refunded"
            : type === "DEDUCTION"
              ? "Deposit deduction"
              : "Deposit adjustment";
        const reason = stringValue(transaction.reason, "");
        return {
          id: `deposit-${stringValue(transaction.id, "")}`,
          kind: "deposit" as const,
          date: stringValue(transaction.date, "").slice(0, 10),
          title,
          details: [dateLabel(transaction.date), reason].filter(Boolean).join(" · "),
          amount: transaction.amount,
          record: transaction,
        };
      }),
    ),
  ].sort((left, right) => right.date.localeCompare(left.date));
  const filteredLedgerHistory = ledgerHistory.filter((entry) => {
    const searchText = `${entry.title} ${entry.details} ${formatAmount(entry.amount, currency)}`.toLowerCase();
    const entryDate = entry.date.slice(0, 10);
    return (
      (ledgerTypeFilter === "all" || entry.kind === ledgerTypeFilter) &&
      (!ledgerFromDate || entryDate >= ledgerFromDate) &&
      (!ledgerToDate || entryDate <= ledgerToDate) &&
      (!ledgerSearch.trim() || searchText.includes(ledgerSearch.trim().toLowerCase()))
    );
  });
  const unitRepairs = rowsFor(data, "requests").filter(
    (row) => stringValue(nested(row, "unit", "id"), "") === unitId,
  );
  const unitTenancies = propertyTenancies.filter(
    (row) => stringValue(nested(row, "unit", "id"), "") === unitId,
  );
  const unitInspections = rowsFor(data, "inspections").filter(
    (row) => stringValue(nested(row, "unit", "id"), "") === unitId,
  );
  const inspectionTenancy = details?.activeTenancy ?? null;
  const inspectionTenancyId = stringValue(inspectionTenancy?.id, "");
  const inspectionLease = unitLeases.find(
    (row) =>
      row.status === "ACTIVE" &&
      stringValue(nested(row, "tenancy", "id"), "") === inspectionTenancyId,
  ) ?? null;
  function selectRentTenancy(value: string) {
    setSelectedRentTenancyId(value);
    setSelectedRentPaymentReportId(null);
    setShowRentRejectionForm(false);
    setRentPaymentRejectionReason("");
    setRentForm((current) => ({
      ...current,
      amount: rentAmountForPeriod(value, current.rentPeriod),
    }));
  }

  function selectRentPaymentType(value: "RENT" | "SECURITY_DEPOSIT") {
    setRentPaymentType(value);
    setRentStep(0);
    setSelectedRentPaymentReportId(null);
    setRentForm((current) => ({
      ...current,
      amount: value === "SECURITY_DEPOSIT"
        ? minorUnitsInput(
            remainingDepositAmount > BigInt(0) ? remainingDepositAmount : BigInt(0),
            currency,
          )
        : rentAmountForPeriod(selectedRentTenancyId, current.rentPeriod),
      note: value === "SECURITY_DEPOSIT" ? "Security deposit received" : "Rent payment",
    }));
  }

  function selectRentPaymentReport(report: ValueRecord) {
    const reportTenancyId = stringValue(nested(report, "tenancy", "id"), "");
    setSelectedRentTenancyId(reportTenancyId);
    setSelectedRentPaymentReportId(stringValue(report.id, ""));
    setShowRentRejectionForm(false);
    setRentPaymentRejectionReason("");
    setRentForm((current) => ({
      ...current,
      amount: stringValue(report.amount, ""),
      rentPeriod: stringValue(report.rentPeriod, current.rentPeriod),
      method: stringValue(report.method, current.method),
      reference: typeof report.reference === "string" ? report.reference : "",
      note: "Tenant-submitted payment report",
      receivedAt: stringValue(report.receivedAt, "").slice(0, 10),
    }));
    setError(null);
    setRentStep(0);
  }

  const initialPaymentReportId = action.type === "rent" ? action.paymentReportId : undefined;
  const initialRerecordPaymentId = action.type === "rent" ? action.rerecordPaymentId : undefined;
  const initialRerecordUnitId = action.type === "rent" ? action.unitId : undefined;
  const rerecordPayment = initialRerecordPaymentId
    ? rowsFor(data, "payments").find(
        (row) => stringValue(row.id, "") === initialRerecordPaymentId && Boolean(row.reversedAt),
      ) ?? null
    : null;
  const autoSelectedRerecordPaymentId = useRef<string | null>(null);
  useEffect(() => {
    if (!initialPaymentReportId || autoSelectedPaymentReportId.current === initialPaymentReportId) {
      return;
    }
    const report = rentPaymentReports.find(
      (row) => stringValue(row.id, "") === initialPaymentReportId,
    );
    if (!report) return;
    autoSelectedPaymentReportId.current = initialPaymentReportId;
    selectRentPaymentReport(report);
  }, [initialPaymentReportId, rentPaymentReports]);
  useEffect(() => {
    if (
      !initialRerecordPaymentId ||
      autoSelectedRerecordPaymentId.current === initialRerecordPaymentId
    ) {
      return;
    }
    const payment = rowsFor(data, "payments").find(
      (row) => stringValue(row.id, "") === initialRerecordPaymentId && Boolean(row.reversedAt),
    );
    if (!payment) return;
    const paymentTenancyId = stringValue(nested(payment, "tenancy", "id") ?? payment.tenancyId, "");
    const activeTenancy = rentTenancies.find(
      (row) =>
        stringValue(row.id, "") === paymentTenancyId &&
        row.status === "ACTIVE" &&
        stringValue(nested(row, "unit", "id"), "") === initialRerecordUnitId,
    );
    if (!activeTenancy) return;
    autoSelectedRerecordPaymentId.current = initialRerecordPaymentId;
    const allocatedPeriod = rowsFor(payment, "allocations")
      .map((allocation) => stringValue(nested(allocation, "rentCharge", "period"), ""))
      .find((period) => /^\d{4}-\d{2}$/.test(period));
    const receivedAt = stringValue(payment.receivedAt, "").slice(0, 10);
    setSelectedRentTenancyId(paymentTenancyId);
    setRentForm((current) => ({
      ...current,
      amount: stringValue(payment.amount, ""),
      rentPeriod: allocatedPeriod ?? (
        /^\d{4}-\d{2}-\d{2}$/.test(receivedAt) ? receivedAt.slice(0, 7) : current.rentPeriod
      ),
      method: stringValue(payment.method, current.method),
      reference: stringValue(payment.reference, ""),
      note: `Re-record of reversed payment ${initialRerecordPaymentId}`,
      receivedAt: /^\d{4}-\d{2}-\d{2}$/.test(receivedAt) ? receivedAt : today,
    }));
    setError(null);
    setRentStep(0);
  }, [data, initialRerecordPaymentId, initialRerecordUnitId, rentTenancies, today]);

  async function rejectSelectedRentPaymentReport() {
    if (!selectedRentPaymentReportId) {
      setError("Select a tenant payment report before rejecting it.");
      return;
    }
    const managerNote = rentPaymentRejectionReason.trim();
    if (!managerNote.trim()) {
      setError("Enter a reason before rejecting this report.");
      return;
    }
    if (managerNote.trim().length > 500) {
      setError("The rejection reason must be 500 characters or fewer.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const result = await apiRequest<{ tenantNotified: boolean }>(
        `${base}/rent/payment-reports/${selectedRentPaymentReportId}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            status: "REJECTED",
            managerNote: managerNote.trim(),
          }),
        },
      );
      onComplete(
        result.tenantNotified
          ? "Tenant payment report rejected; the reason was emailed to the tenant."
          : "Tenant payment report rejected. The reason is saved in the portal, but an email could not be sent.",
      );
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The tenant payment report could not be rejected.");
    } finally {
      setSaving(false);
    }
  }

  function rentAmountForPeriod(tenancyId: string, period: string): string {
    const charge = rowsFor(data, "charges").find((row) =>
      stringValue(nested(row, "tenancy", "id"), "") === tenancyId &&
      stringValue(row.period, "") === period &&
      row.status !== "VOID",
    );
    if (charge) {
      const balance = amountMinorUnits(charge.balance);
      return balance > BigInt(0) ? minorUnitsInput(balance, currency) : "";
    }
    const tenancyOption = rentTenancies.find((row) => stringValue(row.id, "") === tenancyId);
    const monthlyRate =
      nested(tenancyOption ?? {}, "leases", "0", "rentAmount") ??
      (tenancyId === stringValue(details?.activeTenancy?.id, "")
        ? details?.rentAmount
        : nested(tenancyOption ?? {}, "unit", "rentAmount"));
    return monthlyRate ? minorUnitsInput(amountMinorUnits(monthlyRate), currency) : "";
  }

  function selectRentPeriod(period: string) {
    setRentForm((current) => ({
      ...current,
      rentPeriod: period,
      amount: rentAmountForPeriod(tenancyId, period),
    }));
  }

  function updateUnitField(index: number, name: keyof UnitBatchDraft, value: string) {
    setUnitRows((current) =>
      current.map((row, rowIndex) => rowIndex === index ? { ...row, [name]: value } : row),
    );
  }

  function selectPaymentProof(file: File | null) {
    setError(null);
    if (file && file.size > 20 * 1024 * 1024) {
      setError("Payment proof must be 20 MB or smaller.");
      return;
    }
    if (
      file &&
      !['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(file.type)
    ) {
      setError("Attach a PDF, JPEG, PNG, or WebP receipt or screenshot.");
      return;
    }
    setProofFile(file);
    setUploadedProofFileId(null);
    if (proofFileInputRef.current) proofFileInputRef.current.value = "";
  }

  async function submitBatchUnits(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (isHouse && unitRows.length !== 1) {
        throw new Error("A house can only have one Main Residence rental space.");
      }
      const units = unitRows.map((row, index) => {
        if (!row.unitNumber.trim() || !row.rentAmount.trim() || !row.depositAmount.trim()) {
          throw new Error(`Complete the unit number, rent and deposit for Unit ${index + 1}.`);
        }
        if (
          isHouse &&
          (!row.bedrooms.trim() ||
            !row.bathrooms.trim() ||
            !/^\d+$/.test(row.bedrooms) ||
            Number(row.bedrooms) > 100 ||
            !/^\d+$/.test(row.bathrooms) ||
            Number(row.bathrooms) > 100 ||
            !/^\d{1,8}(\.\d{1,2})?$/.test(row.sizeSqm) ||
            Number(row.sizeSqm) <= 0)
        ) {
          throw new Error("Enter whole-number bedrooms and bathrooms and a positive house size.");
        }
        return {
          unitNumber: row.unitNumber.trim(),
          rentAmount: row.rentAmount.trim(),
          depositAmount: row.depositAmount.trim(),
          ...(row.floor.trim() ? { floor: row.floor.trim() } : {}),
          ...(row.bedrooms ? { bedrooms: Number(row.bedrooms) } : {}),
          ...(row.bathrooms ? { bathrooms: Number(row.bathrooms) } : {}),
          ...(row.sizeSqm.trim() ? { sizeSqm: row.sizeSqm.trim() } : {}),
        };
      });
      await apiRequest(`${base}/properties/${action.propertyId}/units/batch`, {
        method: "POST",
        body: JSON.stringify({ units }),
      });
      onComplete(`${units.length} ${units.length === 1 ? "unit" : "units"} added to ${stringValue(property.name)}.`);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Units could not be added.");
    } finally {
      setSaving(false);
    }
  }

  async function submitRent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (rentStep === 0) {
      if (
        receivedAmount === null ||
        receivedAmount <= BigInt(0) ||
        !rentForm.method ||
        !rentForm.receivedAt ||
        (!isSecurityDepositPayment && !rentForm.rentPeriod)
      ) {
        setError(
          isSecurityDepositPayment
            ? "Enter a positive deposit amount, payment channel and received date."
            : "Select the rent month and enter a positive amount, payment channel and received date.",
        );
        return;
      }
      if (currency === "RWF" && receivedAmount % BigInt(100) !== BigInt(0)) {
        setError("RWF payments must be entered as whole francs.");
        return;
      }
      setError(null);
      if (!selectedRentPaymentReportId && !isSecurityDepositPayment) {
        setRentStep(1);
        return;
      }
    }
    if (receivedAmount === null || !rentTenancy) {
      setError("An active tenancy and a valid payment amount are required.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const proofFileId = !selectedRentPaymentReportId && proofFile
        ? uploadedProofFileId ?? await onUploadFile(proofFile)
        : undefined;
      if (proofFileId) setUploadedProofFileId(proofFileId);
      const result = await apiRequest<{
        payment: { id: string };
        tenantNotified?: boolean;
      }>(`${base}/rent/payments`, {
        method: "POST",
        body: JSON.stringify({
          tenantId: stringValue(nested(rentTenancy, "tenant", "id"), ""),
          tenancyId: stringValue(rentTenancy.id, ""),
          paymentType: rentPaymentType,
          ...(selectedRentPaymentReportId
            ? { tenantPaymentReportId: selectedRentPaymentReportId }
            : {}),
          ...(!isSecurityDepositPayment
            ? {
                allocationStrategy: "PERIOD",
                rentPeriod: rentForm.rentPeriod,
              }
            : {}),
          amount: rentForm.amount,
          method: rentForm.method,
          ...(rentForm.reference.trim() ? { reference: rentForm.reference.trim() } : {}),
          ...(rentForm.note.trim() ? { note: rentForm.note.trim() } : {}),
          receivedAt: `${rentForm.receivedAt}T00:00:00.000Z`,
          allocations: [],
          ...(proofFileId ? { proofFileId } : {}),
        }),
      });
      onComplete(
        selectedRentPaymentReportId
          ? result.tenantNotified
            ? "Tenant payment report confirmed and allocated. The confirmation email was sent."
            : "Tenant payment report confirmed and allocated. The tenant could not be emailed."
          : isSecurityDepositPayment
            ? "Security deposit recorded in the payment and deposit ledgers."
            : "Rent payment recorded and tagged User Recorded.",
        result.payment.id,
      );
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Payment could not be recorded.");
    } finally {
      setSaving(false);
    }
  }

  async function reversePayment(paymentId: string) {
    if (!reversalReason.trim()) {
      setError("Enter a reason to create an audit-safe payment reversal.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiRequest(`${base}/rent/payments/${paymentId}/reverse`, {
        method: "POST",
        body: JSON.stringify({ reason: reversalReason.trim() }),
      });
      setReversalPaymentId(null);
      setReversalReason("");
      onRefresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Payment could not be reversed.");
    } finally {
      setSaving(false);
    }
  }

  async function handleCompleteTicket(requestId: string) {
    const resolutionNotes = await requestText({
      title: "Report completed work",
      description: "Summarize the repair for manager verification.",
      label: "Completion notes",
      multiline: true,
    });
    if (!resolutionNotes?.trim()) return;
    setRepairSavingId(requestId);
    setError(null);
    try {
      const result = await apiRequest<{ request: ValueRecord }>(`${base}/maintenance/${requestId}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "COMPLETION_REPORTED", resolutionNotes: resolutionNotes.trim() }),
      });
      onTicketCompleted(result.request ?? { id: requestId, status: "COMPLETION_REPORTED" });
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Repair could not be completed.");
    } finally {
      setRepairSavingId(null);
    }
  }

  async function updateUnitMaintenance(
    request: ValueRecord,
    status: string,
    changes: ValueRecord = {},
  ) {
    const requestId = stringValue(request.id, "");
    if (!requestId || !canEdit) return;
    const currentStatus = stringValue(request.status, "");
    const needsReason =
      status === "REJECTED" ||
      status === "IN_PROGRESS" &&
        ["COMPLETION_REPORTED", "COMPLETED"].includes(currentStatus);
    let updateChanges = changes;
    if (needsReason && !stringValue(changes.managerNote, "").trim()) {
      const reason = await requestText({
        title: status === "REJECTED" ? "Reject maintenance request" : "Return request to in progress",
        description: status === "REJECTED"
          ? "Explain why this request cannot be approved. The tenant will see this reason."
          : "Explain what still needs attention. The tenant will see this update.",
        label: "Reason for tenant",
        multiline: true,
        required: true,
      });
      if (!reason?.trim()) return;
      updateChanges = { ...changes, managerNote: reason.trim() };
    }
    setRepairSavingId(requestId);
    setError(null);
    try {
      const updateError = await onMaintenanceUpdate(request, status, updateChanges);
      if (updateError) setError(updateError);
      else {
        setExpandedMaintenanceControls((current) => ({ ...current, [requestId]: false }));
        setEditingMaintenanceAssignments((current) => ({ ...current, [requestId]: false }));
      }
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Maintenance request could not be updated.",
      );
    } finally {
      setRepairSavingId(null);
    }
  }

  const renderPropertyActivityRows = (items: PropertyActivityItem[]) =>
    items.map((item) => (
      <article key={item.id}>
        <span className={`is-${item.kind}`}>
          {item.kind === "inspection" ? (
            <ClipboardCheck size={15} aria-hidden="true" />
          ) : item.kind === "lease" ? (
            <FileText size={15} aria-hidden="true" />
          ) : item.kind === "maintenance" ? (
            <Wrench size={15} aria-hidden="true" />
          ) : (
            <CircleDollarSign size={15} aria-hidden="true" />
          )}
        </span>
        <div>
          <strong>{item.title}</strong>
          <small>
            {item.detail}
            {item.status && (
              <>
                {" · "}
                <span className={item.status.toUpperCase() === "COMPLETED" ? "is-completed" : ""}>
                  {item.status}
                </span>
              </>
            )}
          </small>
        </div>
        <time dateTime={item.timestamp}>{dateLabel(item.timestamp)}</time>
      </article>
    ));

  const title = action.type === "add-unit"
    ? "Add units"
    : action.type === "manage-property"
      ? "Manage property"
    : action.type === "assign"
      ? "Assign tenant"
      : action.type === "rent"
          ? rentPaymentReportSelected
            ? "Allocate Tenant Payment"
            : isSecurityDepositPayment
              ? "Record Security Deposit"
              : "Record Rent Payment"
        : "Manage unit";
  const subtitle = action.type === "rent"
      ? rentPaymentReportSelected
        ? "Review the tenant-submitted details and confirm their allocation to rent."
        : isSecurityDepositPayment
          ? "Record a security deposit receipt in the deposit and payment ledgers."
          : "User Recorded · not independently verified by a bank or payment provider."
    : `${stringValue(property.name)}${unit ? ` · Unit ${stringValue(unit.unitNumber)}` : ""}`;
  const isRightDrawer = action.type === "rent" || action.type === "add-unit";
  const isManagePage =
    action.type === "manage-property" || action.type === "manage";

  return (
    <div className={`property-workspace-page${isRightDrawer ? " property-drawer-overlay" : ""}${action.type === "add-unit" ? " property-add-unit-overlay" : ""}${action.type === "rent" ? " property-rent-overlay" : ""}${isManagePage ? " property-page-overlay" : ""}`}>
      {!isRightDrawer && action.type !== "manage-property" && action.type !== "manage" && (
        <nav className="property-workspace-breadcrumb" aria-label="Breadcrumb">
          <button type="button" onClick={onClose}>
            <ChevronLeft size={16} aria-hidden="true" />
            Properties
          </button>
          <span aria-hidden="true">/</span>
          <span>{stringValue(property.name, "Property")}</span>
          {unit && (
            <>
              <span aria-hidden="true">/</span>
              <strong>Unit {stringValue(unit.unitNumber)}</strong>
            </>
          )}
          <span aria-hidden="true">/</span>
          <strong>Assign tenant</strong>
        </nav>
      )}
      <section
        className={`landlord-form-modal property-workspace-panel property-setup-drawer property-action-drawer${action.type === "rent" ? " rent-payment-drawer" : action.type === "manage" ? " unit-manage-drawer" : action.type === "manage-property" ? " property-manage-drawer" : " property-form-drawer"}`}
        role={isRightDrawer ? "dialog" : undefined}
        aria-modal={isRightDrawer ? true : undefined}
        aria-labelledby="property-action-drawer-title"
      >
        {action.type === "rent" ? (
          <>
            <div className="rent-payment-header">
              <div>
                <h2 id="property-action-drawer-title">
                  {rentPaymentReportSelected
                    ? "Allocate Tenant Payment"
                    : isSecurityDepositPayment
                      ? "Record Security Deposit"
                      : "Record Rent Payment"}
                  <span className="rent-payment-user-recorded">
                    {rentPaymentReportSelected
                      ? "Tenant Reported"
                      : isSecurityDepositPayment
                        ? "Deposit Receipt"
                        : "User Recorded"}
                  </span>
                </h2>
                <p>
                  {rentPaymentReportSelected
                    ? "Payment details are from the tenant report. Review the allocation before confirming."
                    : isSecurityDepositPayment
                      ? "Step 1 of 1 · Deposit receipt"
                      : `Step ${rentStep + 1} of 2 · Manual payment entry & selected-month allocation`}
                </p>
              </div>
              <button
                className="rent-payment-close"
                type="button"
                aria-label="Close drawer"
                onClick={onClose}
                disabled={saving}
              >
                <X size={17} />
              </button>
            </div>
            {!rentPaymentReportSelected && !isSecurityDepositPayment && (
              <ol className="rent-payment-steps" aria-label="Payment steps">
                <li className={rentStep === 0 ? "is-current" : "is-complete"} aria-current={rentStep === 0 ? "step" : undefined}>
                  <span>1.</span> Payment Details
                </li>
                <ChevronRight size={14} aria-hidden="true" />
                <li className={rentStep === 1 ? "is-current" : ""} aria-current={rentStep === 1 ? "step" : undefined}>
                  <span>2.</span> Verify Allocation &amp; Receipt
                </li>
              </ol>
            )}
          </>
        ) : action.type === "manage-property" ? (
          <div className="property-manage-header">
            <div className="property-manage-heading">
              <span className="property-manage-kicker">PROPERTY WORKSPACE</span>
              <div className="property-manage-title-row">
                <button
                  type="button"
                  className="property-manage-back-action"
                  aria-label="Back to properties"
                  onClick={onClose}
                >
                  <ChevronLeft size={17} aria-hidden="true" />
                </button>
                {Boolean(property.photoFileId) && (
                  <OrganisationFileImage
                    organisationId={organisationId}
                    fileId={property.photoFileId}
                    alt={`${stringValue(property.name, "Property")} profile image`}
                    className="property-manage-profile-image"
                  />
                )}
                <h2 id="property-action-drawer-title">
                  {stringValue(property.name, "Property")}
                  <span>{unitPropertyType}</span>
                  <span className={`property-manage-status is-${stringValue(property.status, "ACTIVE").toLowerCase()}`}>
                    <i aria-hidden="true" />
                    {stringValue(property.status, "ACTIVE").replaceAll("_", " ")}
                  </span>
                </h2>
              </div>
              <p>
                {stringValue(property.address, "Location not provided")}
                {" · "}
                {scopedUnitId
                  ? `Unit ${stringValue(unit?.unitNumber, "Rental space")}`
                  : `${propertyUnits.filter((row) => row.status !== "ARCHIVED").length} rental units`}
              </p>
              {isHouse && (houseBedrooms || houseBathrooms) && (
                <div className="property-manage-room-details" aria-label="Room details">
                  {houseBedrooms && (
                    <span><BedDouble size={13} aria-hidden="true" /> {houseBedrooms} bedrooms</span>
                  )}
                  {houseBathrooms && (
                    <span><Bath size={13} aria-hidden="true" /> {houseBathrooms} bathrooms</span>
                  )}
                </div>
              )}
            </div>
            <div className="unit-manage-header-actions">
              {canEdit && (
                <button
                  type="button"
                  className="property-manage-edit-action"
                  onClick={() => {
                    if (scopedUnitId) {
                      setTab("overview");
                      openUnitEditForm();
                    } else {
                      onEditProperty();
                    }
                  }}
                >
                  <Pencil size={15} />
                  {scopedUnitId ? "Edit details" : "Edit property"}
                </button>
              )}
              {canEdit && !scopedUnitId && (
                isHouse && activePropertyUnits.length === 0 && !hasCurrentHouseTenancy ? (
                  <button
                    type="button"
                    className="property-manage-add-action"
                    onClick={() => onAssignTenant()}
                  >
                    <Users size={15} />
                    Assign tenant
                  </button>
                ) : !isHouse ? (
                  <button
                    type="button"
                    className="property-manage-add-action"
                    onClick={onAddUnit}
                  >
                    <Plus size={15} />
                    Add unit
                  </button>
                ) : null
              )}
              {canEdit &&
                scopedUnitId &&
                !details?.activeTenancy &&
                !details?.upcomingTenancy &&
                !["ARCHIVED", "UNAVAILABLE"].includes(stringValue(unit?.status, "")) && (
                  <button
                    type="button"
                    className="property-manage-add-action"
                    onClick={() => onAssignTenant()}
                  >
                    <Users size={15} />
                    Assign tenant
                  </button>
                )}
              <button
                type="button"
                className={`unit-manage-notifications${tab === "notifications" ? " is-active" : ""}`}
                aria-label={`Notifications${attentionItems.length ? ` (${attentionItems.length})` : ""}`}
                aria-pressed={tab === "notifications"}
                onClick={() => setTab(tab === "notifications" ? "overview" : "notifications")}
              >
                <BellRing size={16} />
                {attentionItems.length > 0 && <span>{attentionItems.length}</span>}
              </button>
              <button
                className="unit-manage-close"
                type="button"
                aria-label="Close drawer"
                onClick={onClose}
                disabled={saving}
              >
                <X size={18} />
              </button>
            </div>
          </div>
        ) : action.type === "manage" && unit ? (
          <div className="property-manage-header">
            <div className="property-manage-heading">
              <div className="property-manage-title-row">
                <button
                  type="button"
                  className="property-manage-back-action"
                  aria-label="Back to properties"
                  onClick={onClose}
                >
                  <ChevronLeft size={17} aria-hidden="true" />
                </button>
                <h2 id="property-action-drawer-title">
                  Unit {stringValue(unit.unitNumber, "Rental space")}
                  <span>{unitPropertyType}</span>
                  <span className={`property-manage-status is-${unitOccupancyStatus.toLowerCase()}`}>
                    <i aria-hidden="true" />
                    {unitOccupancyStatus}
                  </span>
                </h2>
              </div>
              <p>{stringValue(property.name, "Property")} · {unitHeaderSubtitle}</p>
            </div>
            <div className="unit-manage-header-actions">
              <button
                type="button"
                className="property-manage-edit-action"
                onClick={() => {
                  setTab("overview");
                  openUnitEditForm();
                }}
                disabled={!canEdit || unitEditSaving}
              >
                <Pencil size={15} />
                Edit details
              </button>
              {canEdit && (
                <button
                  type="button"
                  className="property-manage-add-action"
                  onClick={() => onRecordRent()}
                >
                  <Banknote size={15} />
                  {unitOccupancyStatus === "Vacant" ? "Record past payment" : "Record rent"}
                </button>
              )}
              <button
                type="button"
                className={`unit-manage-notifications${tab === "notifications" ? " is-active" : ""}`}
                aria-label={`Notifications${attentionItems.length ? ` (${attentionItems.length})` : ""}`}
                aria-pressed={tab === "notifications"}
                onClick={() => setTab(tab === "notifications" ? "overview" : "notifications")}
              >
                <BellRing size={16} />
                {attentionItems.length > 0 && <span>{attentionItems.length}</span>}
              </button>
            </div>
          </div>
        ) : (
        <div className="rent-payment-header property-action-drawer-header">
          <div>
            <h2 id="property-action-drawer-title">{title}</h2>
            <p>{subtitle}</p>
          </div>
          <button className="rent-payment-close" type="button" aria-label="Close drawer" onClick={onClose} disabled={saving || unitEditSaving}>
            <X size={19} />
          </button>
        </div>
        )}

        {action.type === "add-unit" && (
          <form className="property-action-form" onSubmit={(event) => void submitBatchUnits(event)}>
            <div className="property-setup-content">
              <p className="property-setup-intro">The parent building is locked. Add one or more units; the full batch is created together.</p>
              <div className="property-setup-unit-list">
                {unitRows.map((row, index) => (
                  <fieldset className="property-setup-unit" key={`new-unit-${index}`}>
                    <legend>{isHouse ? "Main Residence" : `Unit ${index + 1}`}</legend>
                    <div className="landlord-form-grid">
                      <label className="landlord-field"><span>Unit name / number</span><input required value={row.unitNumber} onChange={(event) => updateUnitField(index, "unitNumber", event.target.value)} placeholder="e.g. Unit B3" /></label>
                      <label className="landlord-field"><span>Floor</span><input value={row.floor} onChange={(event) => updateUnitField(index, "floor", event.target.value)} placeholder="Optional" /></label>
                      <label className="landlord-field"><span>Monthly rent ({currency})</span><input required inputMode="decimal" step={currency === "RWF" ? "1" : "0.01"} value={row.rentAmount} onChange={(event) => updateUnitField(index, "rentAmount", event.target.value)} /></label>
                      <label className="landlord-field"><span>Security deposit ({currency})</span><input required inputMode="decimal" step={currency === "RWF" ? "1" : "0.01"} value={row.depositAmount} onChange={(event) => updateUnitField(index, "depositAmount", event.target.value)} /></label>
                      <label className="landlord-field"><span>Bedrooms{isHouse ? " *" : ""}</span><input type="number" min="0" max="100" required={isHouse} value={row.bedrooms} onChange={(event) => updateUnitField(index, "bedrooms", event.target.value)} /></label>
                      <label className="landlord-field"><span>Bathrooms{isHouse ? " *" : ""}</span><input type="number" min="0" max="100" required={isHouse} value={row.bathrooms} onChange={(event) => updateUnitField(index, "bathrooms", event.target.value)} /></label>
                      {isHouse && (
                        <label className="landlord-field"><span>Size (m²) *</span><input type="number" min="0.01" step="0.01" required value={row.sizeSqm} onChange={(event) => updateUnitField(index, "sizeSqm", event.target.value)} /></label>
                      )}
                    </div>
                    {!isHouse && unitRows.length > 1 && <button className="property-setup-remove-unit" type="button" onClick={() => setUnitRows((rows) => rows.filter((_, rowIndex) => rowIndex !== index))}><Trash2 size={13} /> Remove unit</button>}
                  </fieldset>
                ))}
              </div>
              {!isHouse && <button
                className="property-setup-add-unit"
                type="button"
                onClick={() => setUnitRows((rows) => [...rows, {
                  unitNumber: "",
                  floor: "",
                  rentAmount: String(templateUnit?.rentAmount ?? ""),
                  depositAmount: String(templateUnit?.depositAmount ?? "0"),
                  bedrooms: "",
                  bathrooms: "",
                  sizeSqm: "",
                }])}
              >
                <Plus size={14} /> Add another unit
              </button>}
            </div>
            {error && <p className="property-onboarding-error" role="alert">{error}</p>}
            <footer className="landlord-form-actions">
              <button className="landlord-form-cancel-button" type="button" onClick={onClose} disabled={saving}>Cancel</button>
              <button className="dashboard-primary-button" type="submit" disabled={saving}>{saving ? "Adding…" : "Add units"}</button>
            </footer>
          </form>
        )}

        {action.type === "rent" && details && (
          <form className="property-action-form rent-payment-form" onSubmit={(event) => void submitRent(event)}>
            {rerecordPayment && (
              <section className="property-rent-selected-report property-rerecord-history" aria-label="Reversal details">
                <header>
                  <div>
                    <span>Re-recording reversed payment</span>
                    <strong>
                      {formatAmount(rerecordPayment.amount, currency)} · {stringValue(rerecordPayment.method, "OTHER").replaceAll("_", " ")}
                    </strong>
                  </div>
                </header>
                <dl>
                  <div><dt>Reversed on</dt><dd>{dateLabel(rerecordPayment.reversedAt)}</dd></div>
                  <div><dt>Reason</dt><dd>{stringValue(rerecordPayment.reversalReason, "No reason recorded")}</dd></div>
                </dl>
              </section>
            )}
            {rentStep === 0 ? (
              <div className="property-setup-content rent-payment-step-content">
                {!rentTenancies.length && (
                  <p className="rent-payment-no-tenancy" role="status">
                    This unit has no active tenancy. You can review the rent form, but a tenant must be assigned before a payment can be recorded.
                  </p>
                )}
                <fieldset className="rent-payment-method-field">
                  <legend>Payment Type</legend>
                  <div role="group" aria-label="Payment type" className="rent-payment-methods">
                    <button
                      type="button"
                      aria-pressed={!isSecurityDepositPayment}
                      className={!isSecurityDepositPayment ? "is-selected" : ""}
                      onClick={() => selectRentPaymentType("RENT")}
                      disabled={saving}
                    >
                      Rent payment
                    </button>
                    <button
                      type="button"
                      aria-pressed={isSecurityDepositPayment}
                      className={isSecurityDepositPayment ? "is-selected" : ""}
                      onClick={() => selectRentPaymentType("SECURITY_DEPOSIT")}
                      disabled={saving || !currentUnitDeposit}
                    >
                      Security deposit
                    </button>
                  </div>
                  {!currentUnitDeposit && (
                    <small>No security deposit is configured for this tenancy.</small>
                  )}
                </fieldset>
                {rentPaymentReports.length > 0 && !isSecurityDepositPayment && (
                  <section className="property-rent-tenant-reports" aria-label="Tenant payment reports">
                    <header>
                      <strong>Tenant-reported payments</strong>
                      <span>Select a report to review its details and allocate it to rent.</span>
                    </header>
                    {rentPaymentReports.map((report) => {
                      const reportId = stringValue(report.id, "");
                      const proofFileId = stringValue(nested(report, "proofFile", "id"), "");
                      const isSelected = reportId === selectedRentPaymentReportId;
                      return (
                        <article key={reportId} className={isSelected ? "is-selected" : ""}>
                          <button
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => selectRentPaymentReport(report)}
                            disabled={saving}
                          >
                            <strong>{stringValue(nested(report, "tenant", "legalName"), "Tenant")}</strong>
                            <span>
                              {formatAmount(report.amount, currency)} · {rentPeriodLabel(report.rentPeriod)} · {stringValue(report.method).replaceAll("_", " ")}
                            </span>
                            <small>
                              Reported {dateLabel(report.receivedAt)}
                              {report.reference ? ` · Ref: ${stringValue(report.reference)}` : ""}
                            </small>
                          </button>
                          {proofFileId && (
                            <button
                              className="property-rent-tenant-report-proof"
                              type="button"
                              onClick={() => onOpenFile(proofFileId)}
                            >
                              View proof
                            </button>
                          )}
                        </article>
                      );
                    })}
                    {rentPaymentReportSelected && (
                      <p role="status">
                        Review the report details below before allocating it.
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedRentPaymentReportId(null);
                            setShowRentRejectionForm(false);
                            setRentPaymentRejectionReason("");
                          }}
                          disabled={saving}
                        >
                          Clear report selection
                        </button>
                      </p>
                    )}
                  </section>
                )}
                {rentPaymentReportSelected ? (
                  <>
                    <section className="property-rent-selected-report" aria-label="Submitted payment details">
                      <header>
                        <div>
                          <span>Tenant payment report</span>
                          <strong>{rentTenantName || "Tenant"}</strong>
                        </div>
                        <strong className="property-rent-selected-report-amount">
                          {formatAmount(selectedRentPaymentReport?.amount, currency)}
                        </strong>
                      </header>
                      <dl>
                        <div><dt>Property / unit</dt><dd>{rentPropertyName} — {rentUnitName}</dd></div>
                        <div><dt>Rent month</dt><dd>{rentPeriodLabel(selectedRentPaymentReport?.rentPeriod)}</dd></div>
                        <div><dt>Date received</dt><dd>{dateLabel(selectedRentPaymentReport?.receivedAt)}</dd></div>
                        <div><dt>Payment channel</dt><dd>{stringValue(selectedRentPaymentReport?.method, "OTHER").replaceAll("_", " ")}</dd></div>
                        <div><dt>Transaction reference</dt><dd>{stringValue(selectedRentPaymentReport?.reference, "Not provided")}</dd></div>
                      </dl>
                      {stringValue(nested(selectedRentPaymentReport ?? {}, "proofFile", "id"), "") && (
                        <button
                          className="property-rent-tenant-report-proof"
                          type="button"
                          onClick={() => onOpenFile(stringValue(nested(selectedRentPaymentReport ?? {}, "proofFile", "id"), ""))}
                        >
                          View attached proof
                        </button>
                      )}
                    </section>
                    <section className="property-rent-report-allocation" aria-label="Payment allocation">
                      <h3>Allocate to rent</h3>
                      <div>
                        <span>Reported rent month</span>
                        <strong>{rentPeriodLabel(rentForm.rentPeriod)}</strong>
                      </div>
                      <div>
                        <span>Current rent balance</span>
                        <strong>{formatAmount(totalOpenBalance, currency)}</strong>
                      </div>
                      {openCharges.length ? (
                        <>
                          <p>
                            {formatAmount(allocatedAmount, currency)} of this report will be allocated to the open charge for {rentPeriodLabel(rentForm.rentPeriod)}.
                          </p>
                          {advanceCredit > BigInt(0) && (
                            <p>{formatAmount(advanceCredit, currency)} will remain as unapplied advance credit.</p>
                          )}
                        </>
                      ) : (
                        <p>
                          No balance is currently open for this month. The payment will be held as advance credit, or a rent charge will be created if an active lease covers the reported month.
                        </p>
                      )}
                    </section>
                    {showRentRejectionForm && (
                      <section className="property-rent-rejection-inline" aria-label="Reject tenant payment report">
                        <label htmlFor="rent-payment-rejection-reason">Reason for rejection</label>
                        <textarea
                          id="rent-payment-rejection-reason"
                          autoFocus
                          maxLength={500}
                          onChange={(event) => {
                            setRentPaymentRejectionReason(event.currentTarget.value);
                            if (error) setError(null);
                          }}
                          placeholder="Explain why this payment report cannot be accepted."
                          rows={3}
                          value={rentPaymentRejectionReason}
                          disabled={saving}
                        />
                        <div className="property-rent-rejection-inline-footer">
                          <small>The reason is saved to the tenant portal and emailed when an address is available.</small>
                          <div>
                            <button
                              className="landlord-form-cancel-button"
                              type="button"
                              onClick={() => {
                                setShowRentRejectionForm(false);
                                setRentPaymentRejectionReason("");
                                setError(null);
                              }}
                              disabled={saving}
                            >
                              Cancel
                            </button>
                            <button
                              className="property-rent-report-reject"
                              type="button"
                              onClick={() => void rejectSelectedRentPaymentReport()}
                              disabled={saving || !rentPaymentRejectionReason.trim()}
                            >
                              {saving ? "Rejecting…" : "Confirm rejection"}
                            </button>
                          </div>
                        </div>
                      </section>
                    )}
                  </>
                ) : rentPaymentReports.length === 0 || isSecurityDepositPayment ? (
                  <>
                <label className="rent-payment-field">
                  <span>Property / Unit &amp; Tenant</span>
                  <span className="rent-payment-select-wrap">
                    <select
                      aria-label="Property, unit and tenant"
                      value={stringValue(rentTenancy?.id, "")}
                      disabled={!rentTenancies.length || saving || rentPaymentReportSelected}
                      onChange={(event) => selectRentTenancy(event.target.value)}
                    >
                      {!rentTenancies.length && <option value="">No active tenancy</option>}
                      {rentTenancies.map((option) => {
                        const optionId = stringValue(option.id, "");
                        const optionBalance = rowsFor(data, "charges")
                          .filter(
                            (charge) =>
                              stringValue(nested(charge, "tenancy", "id"), "") === optionId &&
                              stringValue(charge.period, "") === rentForm.rentPeriod &&
                              charge.status !== "VOID" &&
                              amountMinorUnits(charge.balance) > BigInt(0),
                          )
                          .reduce((sum, charge) => sum + amountMinorUnits(charge.balance), BigInt(0));
                        const optionProperty = stringValue(
                          nested(option, "property", "name") ??
                            nested(option, "unit", "property", "name"),
                          "Property",
                        );
                        const optionUnit = stringValue(nested(option, "unit", "unitNumber"), "Rental space");
                        const optionTenant = stringValue(nested(option, "tenant", "legalName"), "Tenant");
                        return (
                          <option key={optionId} value={optionId}>
                            {optionProperty} — {optionUnit} — {optionTenant} [{rentPeriodLabel(rentForm.rentPeriod)} due: {formatAmount(optionBalance, currency)}]
                          </option>
                        );
                      })}
                    </select>
                    <ChevronDown size={16} aria-hidden="true" />
                  </span>
                </label>
                {!isSecurityDepositPayment ? (
                  <section className="rent-payment-balance-card" aria-label="Selected month rent balance and monthly rate">
                  <div>
                    <span>{rentPeriodLabel(rentForm.rentPeriod)} Balance</span>
                    <strong>{formatAmount(totalOpenBalance, currency)}</strong>
                  </div>
                  <div>
                    <span>Monthly Rate</span>
                    <strong>{formatAmount(rentMonthlyRate, currency)}</strong>
                  </div>
                  </section>
                ) : (
                  <section className="rent-payment-balance-card" aria-label="Security deposit balance">
                    <div>
                      <span>Required deposit</span>
                      <strong>{formatAmount(currentUnitDeposit?.requiredAmount, currency)}</strong>
                    </div>
                    <div>
                      <span>Remaining to receive</span>
                      <strong>{formatAmount(remainingDepositAmount, currency)}</strong>
                    </div>
                  </section>
                )}
                {!isSecurityDepositPayment && (
                <label className="rent-payment-field">
                  <span>Rent Month Being Paid</span>
                  <span className="rent-payment-select-wrap">
                    <select
                      required
                      aria-label="Rent month being paid"
                      value={rentForm.rentPeriod}
                      disabled={saving || rentPaymentReportSelected}
                      onChange={(event) => selectRentPeriod(event.target.value)}
                    >
                      {rentPeriodOptions.map((period) => (
                        <option key={period} value={period}>{rentPeriodLabel(period)}</option>
                      ))}
                    </select>
                    <ChevronDown size={16} aria-hidden="true" />
                  </span>
                </label>
                )}
                <label className="rent-payment-field rent-payment-amount-field">
                  <span>Amount Received ({currency})</span>
                  <input
                    required
                    autoFocus
                    type="number"
                    min={currency === "RWF" ? "1" : "0.01"}
                    inputMode="decimal"
                    step={currency === "RWF" ? "1" : "0.01"}
                    value={rentForm.amount}
                    readOnly={rentPaymentReportSelected}
                    onChange={(event) => setRentForm((current) => ({ ...current, amount: event.target.value }))}
                  />
                </label>
                <fieldset className="rent-payment-method-field">
                  <legend>Payment Channel</legend>
                  {rentPaymentReportSelected ? (
                    <p className="rent-payment-reported-method">
                      {stringValue(selectedRentPaymentReport?.method, "OTHER").replaceAll("_", " ")}
                    </p>
                  ) : <div role="group" aria-label="Payment channel" className="rent-payment-methods">
                    <button type="button" aria-pressed={rentForm.method === "MTN_MOMO"} className={rentForm.method === "MTN_MOMO" ? "is-selected" : ""} onClick={() => setRentForm((current) => ({ ...current, method: "MTN_MOMO" }))} disabled={saving}>
                      <Smartphone size={15} aria-hidden="true" /><span>MTN MoMo</span>
                    </button>
                    <button type="button" aria-pressed={rentForm.method === "AIRTEL_MONEY"} className={rentForm.method === "AIRTEL_MONEY" ? "is-selected" : ""} onClick={() => setRentForm((current) => ({ ...current, method: "AIRTEL_MONEY" }))} disabled={saving}>
                      <Smartphone size={15} aria-hidden="true" /><span>Airtel Money</span>
                    </button>
                    <button type="button" aria-pressed={rentForm.method === "BANK_TRANSFER"} className={rentForm.method === "BANK_TRANSFER" ? "is-selected" : ""} onClick={() => setRentForm((current) => ({ ...current, method: "BANK_TRANSFER" }))} disabled={saving}>
                      <Landmark size={15} aria-hidden="true" /><span>Bank Transfer</span>
                    </button>
                    <button type="button" aria-pressed={rentForm.method === "CASH"} className={rentForm.method === "CASH" ? "is-selected" : ""} onClick={() => setRentForm((current) => ({ ...current, method: "CASH" }))} disabled={saving}>
                      <Banknote size={15} aria-hidden="true" /><span>Cash</span>
                    </button>
                  </div>}
                </fieldset>
                <div className="rent-payment-inline-fields">
                  <label className="rent-payment-field">
                    <span>Transaction Reference</span>
                    <input maxLength={160} value={rentForm.reference} readOnly={rentPaymentReportSelected} onChange={(event) => setRentForm((current) => ({ ...current, reference: event.target.value }))} />
                  </label>
                  <label className="rent-payment-field">
                    <span>Date Received</span>
                    <input required type="date" value={rentForm.receivedAt} readOnly={rentPaymentReportSelected} onChange={(event) => setRentForm((current) => ({ ...current, receivedAt: event.target.value }))} />
                  </label>
                </div>
                <label className="rent-payment-field">
                  <span>Payment Note</span>
                  <input
                    maxLength={240}
                    value={rentForm.note}
                    readOnly={rentPaymentReportSelected}
                    onChange={(event) => setRentForm((current) => ({ ...current, note: event.target.value }))}
                  />
                </label>
                {!rentPaymentReportSelected && <div className="rent-payment-proof">
                  <input
                    ref={proofFileInputRef}
                    type="file"
                    accept="application/pdf,image/jpeg,image/png,image/webp"
                    aria-label="Attach payment receipt or screenshot"
                    onChange={(event) => selectPaymentProof(event.currentTarget.files?.[0] ?? null)}
                  />
                  <button type="button" className="rent-payment-attach-button" onClick={() => proofFileInputRef.current?.click()} disabled={saving}>
                    + Attach receipt/screenshot
                  </button>
                  {proofFile && (
                    <span>
                      {proofFile.name} · {(proofFile.size / 1024 / 1024).toFixed(1)} MB
                      <button type="button" onClick={() => selectPaymentProof(null)} disabled={saving}>Remove</button>
                    </span>
                  )}
                </div>}
                  </>
                ) : (
                  <p className="property-rent-report-selection-required" role="status">
                    Choose a pending tenant report above to review and allocate it. Manual payment entry is unavailable while a report is waiting for review.
                  </p>
                )}
              </div>
            ) : (
              <div className="property-setup-content rent-payment-review-content">
                <section className="rent-payment-verification-card" aria-label="Payment allocation summary">
                  <div>
                    <span>Tenant</span>
                    <strong>{rentTenantName || "Tenant"}</strong>
                  </div>
                  <div>
                    <span>Rent Month</span>
                    <strong>{rentPeriodLabel(rentForm.rentPeriod)}</strong>
                  </div>
                  <div>
                    <span>Amount Recorded</span>
                    <strong className="is-amount-recorded">
                      {receivedAmount === null ? "—" : formatAmount(receivedAmount, currency)}
                    </strong>
                  </div>
                  <div>
                    <span>Channel &amp; Ref</span>
                    <strong>
                      {rentForm.method === "MTN_MOMO"
                        ? "MTN MoMo"
                        : rentForm.method === "AIRTEL_MONEY"
                          ? "Airtel Money"
                          : rentForm.method === "BANK_TRANSFER"
                            ? "Bank Transfer"
                            : "Cash"}
                      {" · "}
                      {rentForm.reference.trim() || "MANUAL-ENTRY"}
                    </strong>
                  </div>
                  <div>
                    <span>Selected Month Remaining</span>
                    <strong>{formatAmount(balanceAfterPayment, currency)}</strong>
                  </div>
                </section>
                <section className="rent-payment-audit-notice" aria-label="Audit and verification notice">
                  <strong>Audit &amp; Verification Notice</strong>
                  <p>
                    This receipt is tagged as <b>User Recorded</b> (confirmed manually by you, not an automated bank gateway feed).
                  </p>
                  {proofFile && <small>Supporting proof attached: {proofFile.name}</small>}
                </section>
                <details className="rent-payment-allocation-details">
                  <summary>View selected-month allocation details</summary>
                  <div className="rent-payment-allocation-preview">
                    <h4>{rentPeriodLabel(rentForm.rentPeriod)} rent allocation</h4>
                    {rentAllocations.length ? rentAllocations.map((allocation) => {
                      const charge = openCharges.find((row) => stringValue(row.id, "") === allocation.rentChargeId);
                      if (!charge) return null;
                      const remaining = amountMinorUnits(charge.balance) - amountMinorUnits(allocation.amount);
                      const status = remaining === BigInt(0)
                        ? "PAID"
                        : charge.status === "OVERDUE"
                          ? "OVERDUE · PARTIAL"
                          : "PARTIAL";
                      return (
                        <div className="rent-payment-charge-row" key={allocation.rentChargeId}>
                          <span>
                            <strong>{rentPeriodLabel(charge.period)}</strong>
                            <small>{formatAmount(allocation.amount, currency)} allocated · {status}</small>
                          </span>
                          <b>{remaining === BigInt(0) ? "Settled" : `${formatAmount(remaining, currency)} remaining`}</b>
                        </div>
                      );
                    }) : (
                      <p className="property-action-empty">
                        {selectedPeriodCharge
                          ? `This month has no remaining balance. Any recorded amount will stay as unapplied advance credit.`
                          : `A charge for ${rentPeriodLabel(rentForm.rentPeriod)} will be created only if an active lease covers that month; otherwise the payment will be rejected.`}
                      </p>
                    )}
                    {advanceCredit > BigInt(0) && (
                      <div className="rent-payment-advance-credit">
                        <span>Unapplied advance credit</span>
                        <strong>{formatAmount(advanceCredit, currency)}</strong>
                        <small>This credit will be applied to the tenant’s next rent charge.</small>
                      </div>
                    )}
                  </div>
                </details>
                <details className="rent-payment-entry-details">
                  <summary>View payment entry details</summary>
                  <dl>
                    <div><dt>Property / unit</dt><dd>{rentPropertyName} — {rentUnitName}</dd></div>
                    <div><dt>Rent month</dt><dd>{rentPeriodLabel(rentForm.rentPeriod)}</dd></div>
                    <div><dt>Date received</dt><dd>{dateLabel(rentForm.receivedAt)}</dd></div>
                    <div><dt>Payment note</dt><dd>{rentForm.note || "Not provided"}</dd></div>
                  </dl>
                </details>
              </div>
            )}
            {error && <p className="property-onboarding-error" role="alert">{error}</p>}
            <footer className="landlord-form-actions rent-payment-actions">
              {rentStep === 1 ? (
                <button className="dashboard-secondary-button" type="button" onClick={() => setRentStep(0)} disabled={saving}>← Back</button>
              ) : (
                <button className="landlord-form-cancel-button" type="button" onClick={onClose} disabled={saving}>Cancel</button>
              )}
              {rentStep === 0 && rentPaymentReportSelected && canEdit && !showRentRejectionForm && (
                <button
                  className="property-rent-report-reject"
                  type="button"
                  onClick={() => {
                    setError(null);
                    setRentPaymentRejectionReason("");
                    setShowRentRejectionForm(true);
                  }}
                  disabled={saving}
                >
                  Reject report
                </button>
              )}
              <button
                className="dashboard-primary-button"
                type="submit"
                disabled={
                  saving ||
                  showRentRejectionForm ||
                  !rentTenancy ||
                  (isSecurityDepositPayment && !currentUnitDeposit) ||
                  (!isSecurityDepositPayment && rentPaymentReports.length > 0 && !rentPaymentReportSelected)
                }
              >
                {saving
                  ? rentPaymentReportSelected ? "Allocating…" : "Recording…"
                  : rentStep === 0
                    ? rentPaymentReportSelected
                      ? <><Check size={13} aria-hidden="true" /> Confirm &amp; allocate</>
                      : rentPaymentReports.length > 0 && !isSecurityDepositPayment
                        ? "Select a tenant report"
                        : isSecurityDepositPayment
                          ? "Record Security Deposit"
                          : "Review Allocation →"
                    : <><Check size={13} aria-hidden="true" /> Confirm &amp; Generate Receipt</>}
              </button>
            </footer>
          </form>
        )}

        {action.type === "manage-property" && (
          <div className="property-action-manager property-manage-layout">
            <div
              className="property-action-tabs property-manage-tabs"
              role="tablist"
              aria-label={scopedUnitId ? "Unit management" : "Property management"}
            >
              <button type="button" role="tab" aria-selected={tab === "overview"} className={tab === "overview" ? "is-active" : ""} onClick={() => setTab("overview")}>Overview</button>
              <button type="button" role="tab" aria-selected={tab === "activity"} className={tab === "activity" ? "is-active" : ""} onClick={() => setTab("activity")}>Activity</button>
              <button type="button" role="tab" aria-selected={tab === "leases"} className={tab === "leases" ? "is-active" : ""} onClick={() => setTab("leases")}>Leases</button>
              <button type="button" role="tab" aria-selected={tab === "payments"} className={tab === "payments" ? "is-active" : ""} onClick={() => setTab("payments")}>Payments</button>
              <button type="button" role="tab" aria-selected={tab === "inspections"} className={tab === "inspections" ? "is-active" : ""} onClick={() => setTab("inspections")}>Inspections</button>
              <button type="button" role="tab" aria-selected={tab === "maintenance"} className={tab === "maintenance" ? "is-active" : ""} onClick={() => setTab("maintenance")}>Maintenance</button>
              <button type="button" role="tab" aria-selected={tab === "notifications"} className={tab === "notifications" ? "is-active" : ""} onClick={() => setTab("notifications")}>Notifications ({attentionItems.length})</button>
            </div>
            <div className="property-action-manager-content property-manage-content">
              {tab === "overview" && (
                scopedUnitId && unitEditOpen ? renderUnitEditForm() : (
                <div className="unit-overview">
                  <section
                    className="property-manager-action-cards"
                    aria-label={scopedUnitId ? "Unit summary and actions" : "Property summary and actions"}
                  >
                    <article className="property-manager-action-card">
                      <div className="property-manager-action-card-heading">
                        <span className="property-manager-action-icon"><CircleDollarSign size={17} /></span>
                        <span>Monthly rent</span>
                        {nextRentPaymentDate && (
                          <span className="property-manager-next-payment">
                            Next payment {dateLabel(nextRentPaymentDate)}
                          </span>
                        )}
                      </div>
                      <strong>{formatAmount(expectedMonthlyRent, currency)}</strong>
                      <p>{formatAmount(outstandingPropertyBalance, currency)} outstanding balance</p>
                      <button
                        className="is-primary"
                        type="button"
                        disabled={!canEdit || !activePropertyUnits.length}
                        onClick={() => onRecordRent(stringValue(activePropertyUnits[0]?.id, ""))}
                      >
                        <Banknote size={14} /> Record payment
                      </button>
                    </article>
                    <article className="property-manager-action-card">
                      <div className="property-manager-action-card-heading">
                        <span className="property-manager-action-icon"><ClipboardCheck size={17} /></span>
                        <span>Inspections</span>
                      </div>
                      <strong>{propertyInspections.length} {propertyInspections.length === 1 ? "Record" : "Records"}</strong>
                      <p>
                        {completedPropertyInspectionCount}{" "}
                        <span className="property-manager-completed-status">completed</span>
                      </p>
                      <button type="button" onClick={() => setTab("inspections")}>
                        <FileText size={14} /> View inspections
                      </button>
                    </article>
                    <article className="property-manager-action-card">
                      <div className="property-manager-action-card-heading">
                        <span className="property-manager-action-icon"><Wrench size={17} /></span>
                        <span>Maintenance</span>
                      </div>
                      <strong>{openPropertyMaintenance.length} Open {openPropertyMaintenance.length === 1 ? "Request" : "Requests"}</strong>
                      <p>{propertyMaintenance.length} total requests</p>
                      <button type="button" onClick={() => setTab("maintenance")}>
                        <Wrench size={14} /> Manage requests
                      </button>
                    </article>
                    <article className="property-manager-action-card">
                      <div className="property-manager-action-card-heading">
                        <span className="property-manager-action-icon"><FileText size={17} /></span>
                        <span>Active leases</span>
                      </div>
                      <strong>{activePropertyLeases.length} {activePropertyLeases.length === 1 ? "Lease" : "Leases"}</strong>
                      <p>
                        {activePropertyTenantNames.length
                          ? `Tenant${activePropertyTenantNames.length === 1 ? "" : "s"}: ${activePropertyTenantNames.join(", ")}`
                          : "No active leases"}
                      </p>
                      <button type="button" onClick={() => setTab("leases")}>
                        <FileText size={14} /> View leases
                      </button>
                    </article>
                  </section>
                  <div className="property-reference-summary-grid">
                    <section className="unit-overview-card property-actions-needed">
                      <header>
                        <h3><i className="is-amber" /> Actions Needed</h3>
                        <span>{actionNeededItems.length} to address</span>
                      </header>
                      {actionNeededItems.length ? (
                        <div className="property-actions-needed-list">
                          {actionNeededItems.map((item) => (
                            <button
                              type="button"
                              className={`property-actions-needed-item${item.tone === "urgent" ? " is-urgent" : ""}`}
                              key={item.id}
                              onClick={() => onAttentionOpen(item)}
                            >
                              <CircleAlert size={16} aria-hidden="true" />
                              <span>
                                <strong>{item.title}</strong>
                                <small>{item.detail}</small>
                              </span>
                              <small className="property-actions-needed-section">{item.section}</small>
                            </button>
                          ))}
                        </div>
                      ) : (
                        <p className="property-actions-needed-empty">
                          No outstanding actions for this {scopedUnitId ? "unit" : "property"}.
                        </p>
                      )}
                    </section>
                    <section className="unit-overview-card property-reference-activity">
                      <header>
                        <h3><i className="is-indigo" /> Recent {scopedUnitId ? "Unit" : "Property"} Activity</h3>
                        <button type="button" onClick={() => setTab("activity")}>View all</button>
                      </header>
                      {propertyActivityItems.length ? (
                        <div className="property-reference-activity-list">
                          {renderPropertyActivityRows(propertyActivityItems.slice(0, 3))}
                        </div>
                      ) : (
                        <p className="property-reference-empty">
                          No recent {scopedUnitId ? "unit" : "property"} activity.
                        </p>
                      )}
                    </section>
                  </div>
                </div>
                )
              )}
              {tab === "activity" && (
                <div className="property-management-record-list">
                  <section className="unit-overview-card property-activity-history">
                    <header>
                      <h3><i className="is-indigo" /> {scopedUnitId ? "Unit" : "Property"} Activity</h3>
                      <span>{propertyActivityItems.length} {propertyActivityItems.length === 1 ? "event" : "events"}</span>
                    </header>
                    {propertyActivityItems.length ? (
                      <div className="property-reference-activity-list">
                        {renderPropertyActivityRows(propertyActivityItems)}
                      </div>
                    ) : (
                      <p className="property-reference-empty">
                        No activity recorded for this {scopedUnitId ? "unit" : "property"} yet.
                      </p>
                    )}
                  </section>
                </div>
              )}
              {tab === "leases" && (
                <div className="property-management-record-list">
                  <section className="unit-overview-card">
                    <header>
                      <h3><i className="is-slate" /> Leases & Tenancies</h3>
                      <span>{propertyLeases.length} {propertyLeases.length === 1 ? "Lease" : "Leases"}</span>
                    </header>
                    {propertyLeases.length ? (
                      <div className="unit-lease-history-list unit-lease-summary-list">
                        {propertyLeases
                          .sort((left, right) => stringValue(right.startDate, "").localeCompare(stringValue(left.startDate, "")))
                          .map((lease) => {
                            const leaseId = stringValue(lease.id, "");
                            const status = stringValue(lease.status, "");
                            const hasChangeRequest = status === "CHANGES_REQUESTED";
                            const tenantName = stringValue(
                              nested(lease, "tenancy", "tenant", "legalName"),
                              "Tenant",
                            );
                            const unitNumber = stringValue(
                              nested(lease, "tenancy", "unit", "unitNumber"),
                              "",
                            );
                            const rentalSpaceLabel = stringValue(
                              nested(lease, "tenancy", "rentalSpaceLabel"),
                              "Rental space",
                            );
                            const latestSnapshot = rowsFor(
                              record(lease.tenantLeaseOnboarding),
                              "snapshots",
                            )[0];
                            const depositAmount =
                              nested(latestSnapshot, "agreement", "lease", "depositAmount") ??
                              nested(lease, "tenancy", "deposit", "requiredAmount") ??
                              "0";
                            const dueDay = lease.dueDay ?? leaseActivationDay(lease.startDate);
                            const canEditLease = canEdit && [
                              "PENDING_TENANT_REVIEW",
                              "CHANGES_REQUESTED",
                              "ACTIVE",
                              "TENANT_ACCEPTED",
                            ].includes(status);
                            return (
                            <article className="unit-lease-summary-card" key={leaseId}>
                              <span className="unit-lease-history-icon"><FileText size={17} /></span>
                              <div className="unit-lease-summary-content">
                                <div className="unit-lease-summary-heading">
                                  <div>
                                    <strong>{tenantName}</strong>
                                    <small>{unitNumber ? `Unit ${unitNumber}` : rentalSpaceLabel}</small>
                                  </div>
                                  <span className={`unit-lease-summary-status ${
                                    status === "PENDING_TENANT_REVIEW" ? "is-pending" :
                                      status === "ACTIVE" || status === "TENANT_ACCEPTED" ? "is-active" :
                                        status === "CHANGES_REQUESTED" ? "is-attention" : ""
                                  }`}>
                                    {leaseStatusLabel(status)}
                                  </span>
                                </div>
                                <dl className="unit-lease-summary-fields">
                                  <div>
                                    <dt>Lease period</dt>
                                    <dd>{dateLabel(lease.startDate)} – {dateLabel(lease.endDate)}</dd>
                                  </div>
                                  <div>
                                    <dt>Monthly rent</dt>
                                    <dd>{formatAmount(lease.rentAmount, currency)}</dd>
                                  </div>
                                  <div>
                                    <dt>Security deposit</dt>
                                    <dd>{formatAmount(depositAmount, currency)}</dd>
                                  </div>
                                  <div>
                                    <dt>Rent due</dt>
                                    <dd>{dueDay ? `Day ${dueDay} of each month` : "Not set"}</dd>
                                  </div>
                                </dl>
                                <div className="unit-lease-summary-actions">
                                  {canEdit && latestSnapshot && (
                                    leasePreview?.leaseId === leaseId ? (
                                      <LeaseAgreementDocumentReader
                                        key={leasePreview.leaseId}
                                        document={leasePreview.document}
                                        fileName={`PropEase-Lease-${leasePreview.document.reference}.pdf`}
                                        onReady={onLeasePreviewReady}
                                        openLabel="Open lease"
                                      />
                                    ) : (
                                      <button
                                        className="unit-lease-action-button is-primary"
                                        type="button"
                                        disabled={leasePreviewLoadingId === leaseId}
                                        onClick={() => void viewLeaseAgreement(leaseId)}
                                      >
                                        <Eye size={14} />
                                        {leasePreviewLoadingId === leaseId ? "Opening lease…" : "Open lease"}
                                      </button>
                                    )
                                  )}
                                  {canEditLease && hasChangeRequest && (
                                    <button
                                      className="unit-lease-action-button"
                                      type="button"
                                      onClick={() => onViewLeaseRequest(lease)}
                                    >
                                      Review requested changes
                                    </button>
                                  )}
                                  {canEditLease && !hasChangeRequest && (
                                    <button
                                      className="unit-lease-action-button"
                                      type="button"
                                      onClick={() => onEditLease(lease)}
                                    >
                                      {status === "PENDING_TENANT_REVIEW" ? "Edit lease" : "Propose changes"}
                                    </button>
                                  )}
                                  {canEdit && status === "PENDING_TENANT_REVIEW" && (
                                    <button
                                      className="unit-lease-action-button"
                                      type="button"
                                      disabled={leaseResendingId !== null}
                                      onClick={() => void resendLeaseOffer(lease)}
                                    >
                                      <Send size={14} />
                                      {leaseResendingId === leaseId ? "Resending…" : "Resend current offer"}
                                    </button>
                                  )}
                                </div>
                                {leaseResendFeedback?.leaseId === leaseId && (
                                  <p
                                    className={`unit-lease-resend-feedback is-${leaseResendFeedback.status}`}
                                    role={leaseResendFeedback.status === "error" ? "alert" : "status"}
                                  >
                                    {leaseResendFeedback.message}
                                  </p>
                                )}
                              </div>
                            </article>
                            );
                          })}
                      </div>
                    ) : (
                      <div className="unit-lease-empty">
                        <span><FileText size={22} /></span>
                        <strong>No leases recorded for this {scopedUnitId ? "unit" : "property"}</strong>
                        <p>Lease and tenancy records for each unit will appear here.</p>
                      </div>
                    )}
                  </section>
                </div>
              )}
              {tab === "payments" && (
                <div className="property-management-record-list">
                  <section className="unit-overview-card property-payment-panel" aria-label="Rent payments">
                    <header className="property-payment-header">
                      <div className="property-payment-heading">
                        <h3><i className="is-green" /> Rent Payments</h3>
                        <div className="property-payment-filters" role="group" aria-label="Filter rent payments">
                          {([
                            ["ALL", "All", paymentCounts.all],
                            ["PENDING", "Pending Review", paymentCounts.pending],
                            ["RECORDED", "Recorded", paymentCounts.recorded],
                            ["REVERSED", "Reversed", paymentCounts.reversed],
                          ] as const).map(([filter, label, count]) => (
                            <button
                              key={filter}
                              type="button"
                              aria-pressed={paymentStatusFilter === filter}
                              className={paymentStatusFilter === filter ? "is-active" : ""}
                              onClick={() => setPaymentStatusFilter(filter)}
                            >
                              {label} ({count})
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="property-payment-header-tools">
                        <label className="property-payment-search">
                          <Search size={13} aria-hidden="true" />
                          <input
                            type="search"
                            aria-label="Search rent payments"
                            placeholder="Search payments"
                            value={paymentSearch}
                            onChange={(event) => setPaymentSearch(event.currentTarget.value)}
                          />
                        </label>
                        <label className="property-payment-sort">
                          <span>Sort</span>
                          <select
                            aria-label="Sort rent payments"
                            value={paymentSort}
                            onChange={(event) => {
                              const value = event.currentTarget.value;
                              if (
                                value === "date-desc" ||
                                value === "date-asc" ||
                                value === "amount-desc" ||
                                value === "amount-asc"
                              ) {
                                setPaymentSort(value);
                              }
                            }}
                          >
                            <option value="date-desc">Newest first</option>
                            <option value="date-asc">Oldest first</option>
                            <option value="amount-desc">Amount: high to low</option>
                            <option value="amount-asc">Amount: low to high</option>
                          </select>
                        </label>
                        <button
                          className="property-payment-record-button"
                          type="button"
                          disabled={!canEdit || !activePropertyUnits.length}
                          onClick={() => onRecordRent(stringValue(activePropertyUnits[0]?.id, ""))}
                        >
                          <Banknote size={14} aria-hidden="true" />
                          Record rent
                        </button>
                      </div>
                    </header>
                    {paymentCounts.all ? (
                      <div className="property-payment-table-wrap">
                        <table className="maintenance-request-table property-payment-table">
                          <thead>
                            <tr>
                              <th scope="col">Date</th>
                              <th scope="col">Tenant &amp; Unit</th>
                              <th scope="col">Rent period</th>
                              <th scope="col">Method &amp; reference</th>
                              <th scope="col">Amount</th>
                              <th scope="col">Status</th>
                              <th scope="col">Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {paymentTableRows.map((row, index) => {
                              if (row.kind === "report") {
                                const { report } = row;
                                const reportId = stringValue(report.id, "");
                                const reportTenancy = record(report.tenancy);
                                const reportTenancyId = stringValue(reportTenancy.id, "");
                                const reportTenancyRecord = propertyTenancies.find(
                                  (item) => stringValue(item.id, "") === reportTenancyId,
                                );
                                const reportUnitId = stringValue(
                                  nested(reportTenancyRecord ?? {}, "unit", "id"),
                                  "",
                                );
                                const unitLabel = stringValue(
                                  nested(report, "tenancy", "unit", "unitNumber"),
                                  stringValue(reportTenancy.rentalSpaceLabel, "Rental space"),
                                );
                                const tenantName = stringValue(
                                  nested(report, "tenant", "legalName"),
                                  "Tenant",
                                );
                                const reference = stringValue(report.reference, "");
                                return (
                                  <tr key={`report-${reportId}`}>
                                    <td>{dateLabel(report.receivedAt)}</td>
                                    <td>
                                      <div className="maintenance-tenant-cell">
                                        <strong>{tenantName}</strong>
                                        <span>Unit {unitLabel}</span>
                                      </div>
                                    </td>
                                    <td>{rentPeriodLabel(report.rentPeriod)}</td>
                                    <td>
                                      <div className="property-payment-method-cell">
                                        <strong>{stringValue(report.method, "OTHER").replaceAll("_", " ")}</strong>
                                        {reference && <small>Ref: {reference}</small>}
                                      </div>
                                    </td>
                                    <td className="property-payment-amount">{formatAmount(report.amount, currency)}</td>
                                    <td>
                                      <span className="landlord-status-pill status-pending">PENDING REVIEW</span>
                                    </td>
                                    <td>
                                      <button
                                        className="property-payment-record-button"
                                        type="button"
                                        disabled={!canEdit || !reportUnitId}
                                        title={!reportUnitId ? "This tenancy has no unit linked to open the allocation flow." : undefined}
                                        onClick={() => onReviewPaymentReport(reportUnitId, reportId)}
                                      >
                                        <Check size={13} aria-hidden="true" />
                                        Review &amp; allocate
                                      </button>
                                    </td>
                                  </tr>
                                );
                              }

                              const { payment, tenancy, rentPeriods } = row;
                              const tenantName = stringValue(
                                nested(payment, "tenant", "legalName") ?? nested(tenancy, "tenant", "legalName"),
                                "Unassigned tenant",
                              );
                              const unitNumber = stringValue(nested(tenancy, "unit", "unitNumber"), "Rental space");
                              const paymentMethod = stringValue(payment.method, "Manual").replaceAll("_", " ");
                              const paymentReference = stringValue(payment.reference, "");
                              const paymentId = stringValue(payment.id, "");
                              const paymentTenancyId = stringValue(
                                nested(payment, "tenancy", "id") ?? payment.tenancyId,
                                "",
                              );
                              const paymentUnitId = stringValue(nested(tenancy ?? {}, "unit", "id"), "");
                              const canRerecord = canEdit &&
                                tenancy?.status === "ACTIVE" &&
                                stringValue(tenancy?.id, "") === paymentTenancyId &&
                                Boolean(paymentUnitId && paymentId);
                              const unallocatedAmount = unallocatedPaymentAmount(payment);
                              const status = payment.reversedAt
                                ? "REVERSED"
                                : stringValue(payment.status, "RECORDED");
                              return (
                                <tr key={paymentId || `property-payment-${index}`}>
                                  <td>{dateLabel(payment.receivedAt ?? payment.createdAt)}</td>
                                  <td>
                                    <div className="maintenance-tenant-cell">
                                      <strong>{tenantName}</strong>
                                      <span>Unit {unitNumber}</span>
                                    </div>
                                  </td>
                                  <td>
                                    {payment.paymentType === "SECURITY_DEPOSIT"
                                      ? "Security deposit"
                                      : rentPeriods.map(rentPeriodLabel).join(", ") || "—"}
                                  </td>
                                  <td>
                                    <div className="property-payment-method-cell">
                                      <strong>{paymentMethod}</strong>
                                      {paymentReference && <small>Ref: {paymentReference}</small>}
                                    </div>
                                  </td>
                                  <td className="property-payment-amount">{formatAmount(payment.amount, currency)}</td>
                                  <td>
                                    <span className={`landlord-status-pill status-${status.toLowerCase()}`}>
                                      {status.replaceAll("_", " ")}
                                    </span>
                                  </td>
                                  <td>
                                    {payment.reversedAt ? (
                                      <div className="property-payment-row-actions">
                                        <button
                                          className="landlord-text-action property-payment-rerecord-action"
                                          type="button"
                                          disabled={!canRerecord}
                                          title={!canRerecord
                                            ? "Re-recording requires an active tenancy for this payment."
                                            : undefined}
                                          onClick={() => onRerecordPayment(paymentUnitId, paymentId)}
                                        >
                                          Re-record
                                        </button>
                                      </div>
                                    ) : reversalPaymentId === paymentId ? (
                                      <div className="property-action-reversal property-payment-reversal-form">
                                        <input
                                          aria-label={`Reason for reversing payment ${paymentId}`}
                                          maxLength={500}
                                          value={reversalReason}
                                          onChange={(event) => setReversalReason(event.currentTarget.value)}
                                          placeholder="Reason for reversal"
                                        />
                                        {error && <p className="property-onboarding-error" role="alert">{error}</p>}
                                        <button
                                          type="button"
                                          disabled={saving || !reversalReason.trim()}
                                          onClick={() => void reversePayment(paymentId)}
                                        >
                                          Confirm reversal
                                        </button>
                                        <button
                                          type="button"
                                          disabled={saving}
                                          onClick={() => {
                                            setReversalPaymentId(null);
                                            setReversalReason("");
                                            setError(null);
                                          }}
                                        >
                                          Cancel
                                        </button>
                                      </div>
                                    ) : (
                                      <div className="property-payment-row-actions">
                                        {onReconcilePayment && unallocatedAmount > BigInt(0) && (
                                          <button
                                            className="landlord-text-action"
                                            type="button"
                                            onClick={() => onReconcilePayment(payment)}
                                          >
                                            Reconcile {formatAmount(unallocatedAmount, currency)} credit
                                          </button>
                                        )}
                                        {canEdit && (
                                          <button
                                            className="landlord-text-action property-payment-reverse-action"
                                            type="button"
                                            onClick={() => {
                                              setReversalPaymentId(paymentId);
                                              setReversalReason("");
                                              setError(null);
                                            }}
                                          >
                                            Reverse
                                          </button>
                                        )}
                                      </div>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                            {!paymentTableRows.length && (
                              <tr>
                                <td className="property-payment-empty-filter" colSpan={7}>
                                  No payments match this filter.
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="property-reference-empty">
                        No rent payments recorded for this {scopedUnitId ? "unit" : "property"} yet.
                      </p>
                    )}
                  </section>
                </div>
              )}
              {tab === "inspections" && (
                propertyInspectionUnit ? (
                  <div className="property-management-record-list">
                    <UnitInspectionsWorkspace
                      unit={propertyInspectionUnit}
                      tenant={propertyInspectionTenant}
                      lease={propertyInspectionLease}
                      rows={propertyUnitInspections}
                      base={base}
                      canEdit={canEdit}
                      apiRequest={apiRequest}
                      onDownload={onOpenFile}
                      onRefresh={onRefresh}
                    />
                  </div>
                ) : (
                  <div className="property-management-record-list">
                    <section className="unit-overview-card">
                      <header>
                        <h3><i className="is-indigo" /> {scopedUnitId ? "Unit" : "Property"} Inspections</h3>
                        <span>{propertyInspections.length} {propertyInspections.length === 1 ? "Record" : "Records"}</span>
                      </header>
                      {propertyInspections.length ? (
                        <div className="property-management-record-list">
                          {propertyInspections
                            .sort((left, right) => stringValue(right.scheduledAt ?? right.createdAt, "").localeCompare(stringValue(left.scheduledAt ?? left.createdAt, "")))
                            .map((inspection) => (
                              <article className="property-management-record" key={stringValue(inspection.id)}>
                                <span className="unit-spec-icon is-indigo"><ClipboardCheck size={16} /></span>
                                <div>
                                  <strong>{stringValue(inspection.type, "Inspection").replaceAll("_", " ")}</strong>
                                  <small>
                                    Unit {stringValue(nested(inspection, "unit", "unitNumber"), "Rental space")}
                                    {" · "}{stringValue(inspection.status, "PENDING").replaceAll("_", " ")}
                                    {" · "}{dateLabel(inspection.scheduledAt ?? inspection.createdAt)}
                                  </small>
                                </div>
                              </article>
                            ))}
                        </div>
                      ) : (
                        <div className="unit-lease-empty">
                          <span><ClipboardCheck size={22} /></span>
                          <strong>No inspections recorded</strong>
                          <p>Move-in, routine, and move-out inspections will appear here.</p>
                        </div>
                      )}
                    </section>
                  </div>
                )
              )}
              {tab === "maintenance" && (
                <div className="property-management-record-list">
                  <MaintenanceWorkspace
                    rows={propertyMaintenance}
                    units={propertyUnits}
                    tenancies={propertyTenancies}
                    canEdit={canEdit}
                    onUpdate={onMaintenanceUpdate}
                    onCreate={async (input: CreateMaintenanceInput) => {
                      try {
                        await apiRequest(`${base}/maintenance`, {
                          method: "POST",
                          body: JSON.stringify(input),
                        });
                        onRefresh();
                        return null;
                      } catch (requestError) {
                        return requestError instanceof Error
                          ? requestError.message
                          : "The maintenance request could not be logged.";
                      }
                    }}
                    onViewLease={() => setTab("leases")}
                    onGetPhotoUrl={getMaintenancePhotoUrl}
                  />
                </div>
              )}
              {tab === "notifications" && (
                <PropertyNotificationPanel
                  items={attentionItems}
                  readError={attentionReadError}
                  scope={scopedUnitId ? "unit" : "property"}
                  onOpen={onAttentionOpen}
                />
              )}
            </div>
            <footer className="property-manage-footer">
              <button type="button" className="unit-manage-footer-close" onClick={onClose}>Close</button>
            </footer>
          </div>
        )}

        {action.type === "manage" && unit && details && (
          <div className="property-action-manager property-manage-layout unit-management-layout">
            <div className="property-action-tabs property-manage-tabs" role="tablist" aria-label="Unit management">
              <button type="button" role="tab" aria-selected={tab === "overview"} className={tab === "overview" ? "is-active" : ""} onClick={() => setTab("overview")}>Overview</button>
              <button type="button" role="tab" aria-selected={tab === "leases"} className={tab === "leases" ? "is-active" : ""} onClick={() => setTab("leases")}>Leases</button>
              <button type="button" role="tab" aria-selected={tab === "ledger"} className={tab === "ledger" ? "is-active" : ""} onClick={() => setTab("ledger")}>Rent &amp; Deposits</button>
              <button type="button" role="tab" aria-selected={tab === "inspections"} className={tab === "inspections" ? "is-active" : ""} onClick={() => setTab("inspections")}>Inspections</button>
              <button type="button" role="tab" aria-selected={tab === "maintenance"} className={tab === "maintenance" ? "is-active" : ""} onClick={() => setTab("maintenance")}>Maintenance</button>
              <button type="button" role="tab" aria-selected={tab === "notifications"} className={tab === "notifications" ? "is-active" : ""} onClick={() => setTab("notifications")}>Notifications ({attentionItems.length})</button>
            </div>
            <div className="property-action-manager-content property-manage-content">
              {tab === "notifications" && (
                <PropertyNotificationPanel
                  items={attentionItems}
                  readError={attentionReadError}
                  scope="unit"
                  onOpen={onAttentionOpen}
                />
              )}
              {tab === "overview" && (
                unitEditOpen ? renderUnitEditForm() : (
                  <div className="unit-overview">
                    {!details.activeTenancy && !details.upcomingTenancy && (
                      <section className="unit-vacancy-banner">
                        <span className="unit-vacancy-icon" aria-hidden="true"><CircleAlert size={20} /></span>
                        <div>
                          <h3>This unit is currently unoccupied</h3>
                          <p>No active tenant or billing lease is assigned. Assign a tenant to start managing rent and lease activity.</p>
                        </div>
                        <button type="button" onClick={() => onAssignTenant()} disabled={!canEdit}>
                          <Users size={15} /> Assign Tenant Now
                        </button>
                      </section>
                    )}

                    <section className="unit-overview-card">
                      <header>
                        <h3><i className="is-indigo" /> Unit Specifications</h3>
                        <button
                          type="button"
                          onClick={openUnitEditForm}
                          disabled={!canEdit}
                        >
                          <Pencil size={13} /> Edit Details
                        </button>
                      </header>
                      <div className="unit-spec-grid">
                        <div className="unit-spec-item">
                          <span className="unit-spec-icon is-blue"><Home size={18} /></span>
                          <span><small>Unit Type</small><strong>{isHouse ? "House" : unitPropertyType}</strong></span>
                        </div>
                        {!isCommercial && (
                          <>
                            <div className="unit-spec-item">
                              <span className="unit-spec-icon is-indigo"><BedDouble size={18} /></span>
                              <span><small>Bedrooms</small><strong>{unitBedroomCount || "Not specified"}</strong></span>
                            </div>
                            <div className="unit-spec-item">
                              <span className="unit-spec-icon is-teal"><Bath size={18} /></span>
                              <span><small>Bathrooms</small><strong>{unitBathroomCount || "Not specified"}</strong></span>
                            </div>
                          </>
                        )}
                        <div className="unit-spec-item">
                          <span className="unit-spec-icon is-green"><Ruler size={18} /></span>
                          <span><small>Floor Area</small><strong>{unitArea ? `${unitArea} m²` : "Not specified"}</strong></span>
                        </div>
                        {!isHouse && stringValue(unit.floor, "") && (
                          <div className="unit-spec-item">
                            <span className="unit-spec-icon is-slate"><Building2 size={18} /></span>
                            <span><small>Floor</small><strong>{stringValue(unit.floor)}</strong></span>
                          </div>
                        )}
                      </div>
                      {hasLease && (
                        <p className="unit-overview-note">
                          Lease rent and deposit remain controlled by the active or upcoming tenancy.
                        </p>
                      )}
                    </section>

                    <section className="unit-overview-card">
                      <header>
                        <h3><i className="is-green" /> Financial &amp; Billing Overview</h3>
                        <span>Currency: {currency}</span>
                      </header>
                      <div className="unit-financial-grid">
                        <article>
                          <small>{hasLease ? "Monthly Rent" : "Target Monthly Rent"}</small>
                          <strong>{formatAmount(details.rentAmount ?? unit.rentAmount, currency)}</strong>
                          <p>{hasLease ? "Current lease rate" : `Standard rate for ${stringValue(property.name, "this property")}`}</p>
                        </article>
                        <article className={unitOpenBalance > BigInt(0) ? "has-balance" : "is-clear"}>
                          <small>Open Balance</small>
                          <strong>
                            {formatAmount(unitOpenBalance, currency)}
                            {unitOpenBalance === BigInt(0) && <em>All Clear</em>}
                          </strong>
                          <p>{unitOpenBalance > BigInt(0) ? "Outstanding rent across this unit’s tenancies" : "No outstanding arrears"}</p>
                        </article>
                        <article>
                          <small>Security Deposit Held</small>
                          <strong>{formatAmount(totalUnitDepositHeld ?? details.depositHeld, currency)}</strong>
                          <p>
                            {formatAmount(currentUnitDeposit?.requiredAmount ?? details.depositRequired ?? unit.depositAmount, currency)} required on lease
                          </p>
                        </article>
                      </div>
                    </section>

                    <section className="unit-overview-card unit-lease-history">
                      <header>
                        <h3><i className="is-slate" /> Lease &amp; Tenancy History</h3>
                        <span>{unitTenancyIds.size} Recorded {unitTenancyIds.size === 1 ? "Tenancy" : "Tenancies"}</span>
                      </header>
                      {unitLeases.length ? (
                        <div className="unit-lease-history-list">
                          {unitLeases.map((lease) => {
                            const leaseId = stringValue(lease.id, "");
                            const tenantName = stringValue(
                              nested(lease, "tenancy", "tenant", "legalName"),
                              "Tenant",
                            );
                            const hasGeneratedAgreement = rowsFor(
                              record(lease.tenantLeaseOnboarding),
                              "snapshots",
                            ).length > 0;
                            const latestTerminationRequest = rowsFor(
                              lease,
                              "terminationRequests",
                            )[0];
                            const terminationExpiresAt = latestTerminationRequest
                              ? new Date(String(latestTerminationRequest.expiresAt ?? ""))
                              : null;
                            const terminationRequestPending = Boolean(
                              latestTerminationRequest &&
                              !latestTerminationRequest.respondedAt &&
                              terminationExpiresAt &&
                              terminationExpiresAt > new Date(),
                            );
                            const terminationRequestStatus = latestTerminationRequest
                              ? latestTerminationRequest.respondedAt
                                ? latestTerminationRequest.accepted === true
                                  ? "Tenant confirmed termination"
                                  : "Tenant declined termination"
                                : terminationRequestPending
                                  ? `Awaiting tenant confirmation until ${dateLabel(latestTerminationRequest.expiresAt)}`
                                  : "Termination request expired"
                              : null;
                            const canRequestTermination =
                              canEdit &&
                              ["ACTIVE", "TENANT_ACCEPTED"].includes(
                                stringValue(lease.status, ""),
                              ) &&
                              !terminationRequestPending;
                            const status = stringValue(lease.status, "");
                            const hasChangeRequest = status === "CHANGES_REQUESTED";
                            const canEditLease = canEdit && [
                              "PENDING_TENANT_REVIEW",
                              "CHANGES_REQUESTED",
                              "ACTIVE",
                              "TENANT_ACCEPTED",
                            ].includes(status);
                            return (
                              <article key={leaseId}>
                                <span className="unit-lease-history-icon"><FileText size={17} /></span>
                                <div>
                                  <strong>{tenantName}</strong>
                                  <small>
                                    <span className={hasChangeRequest ? "is-lease-change-request" : undefined}>
                                      {leaseStatusLabel(status)}
                                    </span>
                                    {" · "}
                                    {dateLabel(lease.startDate)} – {dateLabel(lease.endDate)}
                                  </small>
                                  {hasGeneratedAgreement && (
                                    leasePreview?.leaseId === leaseId ? (
                                      <LeaseAgreementDocumentReader
                                        key={leasePreview.leaseId}
                                        document={leasePreview.document}
                                        fileName={`PropEase-Lease-${leasePreview.document.reference}.pdf`}
                                        onReady={onLeasePreviewReady}
                                        openLabel="Open lease"
                                      />
                                    ) : (
                                      <button
                                        className="unit-lease-view-agreement"
                                        type="button"
                                        disabled={leasePreviewLoadingId === leaseId}
                                        onClick={() => void viewLeaseAgreement(leaseId)}
                                        aria-label={`Open lease agreement for ${tenantName}`}
                                      >
                                        <Eye size={13} />
                                        {leasePreviewLoadingId === leaseId ? "Opening lease…" : "Open lease"}
                                      </button>
                                    )
                                  )}
                                  {terminationRequestStatus && (
                                    <small className="unit-termination-request-status">
                                      {terminationRequestStatus}
                                    </small>
                                  )}
                                  {canRequestTermination && (
                                    <button
                                      className="unit-lease-view-agreement unit-lease-terminate"
                                      type="button"
                                      onClick={() => onRequestTermination(lease)}
                                    >
                                      Terminate lease
                                    </button>
                                  )}
                                  {canEditLease && (
                                    <button
                                      className="unit-lease-edit-button"
                                      type="button"
                                      onClick={() => hasChangeRequest
                                        ? onViewLeaseRequest(lease)
                                        : onEditLease(lease)}
                                    >
                                      {hasChangeRequest
                                        ? "View request"
                                        : status === "PENDING_TENANT_REVIEW"
                                          ? "Edit and resend"
                                          : "Propose changes"}
                                    </button>
                                  )}
                                </div>
                                <b>{formatAmount(lease.rentAmount, currency)}<small>/month</small></b>
                              </article>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="unit-lease-empty">
                          <span><FileText size={22} /></span>
                          <strong>No active or archived leases for this unit</strong>
                          <p>Once you assign a tenant, rent statements, invoices, and payment receipts will appear here automatically.</p>
                        </div>
                      )}
                    </section>
                  </div>
                )
              )}
              {tab === "leases" && (
                <div className="property-management-record-list">
                  <section className="unit-overview-card">
                    <header>
                      <h3><i className="is-slate" /> Leases &amp; Tenancies</h3>
                      <span>{unitLeases.length} {unitLeases.length === 1 ? "Lease" : "Leases"}</span>
                    </header>
                    {unitLeases.length ? (
                      <div className="unit-lease-history-list unit-lease-summary-list">
                        {unitLeases.map((lease) => {
                          const leaseId = stringValue(lease.id, "");
                          const status = stringValue(lease.status, "");
                          const hasChangeRequest = status === "CHANGES_REQUESTED";
                          const tenantName = stringValue(
                            nested(lease, "tenancy", "tenant", "legalName"),
                            "Tenant",
                          );
                          const unitNumber = stringValue(
                            nested(lease, "tenancy", "unit", "unitNumber"),
                            "",
                          );
                          const rentalSpaceLabel = stringValue(
                            nested(lease, "tenancy", "rentalSpaceLabel"),
                            "Rental space",
                          );
                          const latestSnapshot = rowsFor(
                            record(lease.tenantLeaseOnboarding),
                            "snapshots",
                          )[0];
                          const hasGeneratedAgreement = Boolean(latestSnapshot);
                          const snapshotLease = record(
                            nested(latestSnapshot, "agreement", "lease"),
                          );
                          const depositAmount =
                            snapshotLease.depositAmount ??
                            nested(lease, "tenancy", "deposit", "requiredAmount") ??
                            "0";
                          const dueDay = lease.dueDay ?? leaseActivationDay(lease.startDate);
                          const canEditLease = canEdit && [
                            "PENDING_TENANT_REVIEW",
                            "CHANGES_REQUESTED",
                            "ACTIVE",
                            "TENANT_ACCEPTED",
                          ].includes(status);
                          return (
                            <article className="unit-lease-summary-card" key={leaseId}>
                              <span className="unit-lease-history-icon"><FileText size={17} /></span>
                              <div className="unit-lease-summary-content">
                                <div className="unit-lease-summary-heading">
                                  <div>
                                    <strong>{tenantName}</strong>
                                    <small>{unitNumber ? `Unit ${unitNumber}` : rentalSpaceLabel}</small>
                                  </div>
                                  <span className={`unit-lease-summary-status ${
                                    status === "PENDING_TENANT_REVIEW" ? "is-pending" :
                                      status === "ACTIVE" || status === "TENANT_ACCEPTED" ? "is-active" :
                                        status === "CHANGES_REQUESTED" ? "is-attention" : ""
                                  }`}>
                                    {leaseStatusLabel(status)}
                                  </span>
                                </div>
                                <dl className="unit-lease-summary-fields">
                                  <div>
                                    <dt>Lease period</dt>
                                    <dd>{dateLabel(lease.startDate)} – {dateLabel(lease.endDate)}</dd>
                                  </div>
                                  <div>
                                    <dt>Monthly rent</dt>
                                    <dd>{formatAmount(lease.rentAmount, currency)}</dd>
                                  </div>
                                  <div>
                                    <dt>Security deposit</dt>
                                    <dd>{formatAmount(depositAmount, currency)}</dd>
                                  </div>
                                  <div>
                                    <dt>Rent due</dt>
                                    <dd>{dueDay ? `Day ${dueDay} of each month` : "Not set"}</dd>
                                  </div>
                                </dl>
                                <div className="unit-lease-summary-actions">
                                  {hasGeneratedAgreement && (
                                    leasePreview?.leaseId === leaseId ? (
                                      <LeaseAgreementDocumentReader
                                        key={leasePreview.leaseId}
                                        document={leasePreview.document}
                                        fileName={`PropEase-Lease-${leasePreview.document.reference}.pdf`}
                                        onReady={onLeasePreviewReady}
                                        openLabel="Open lease"
                                      />
                                    ) : (
                                      <button
                                        className="unit-lease-action-button is-primary"
                                        type="button"
                                        disabled={leasePreviewLoadingId === leaseId}
                                        onClick={() => void viewLeaseAgreement(leaseId)}
                                      >
                                        <Eye size={14} />
                                        {leasePreviewLoadingId === leaseId ? "Opening lease…" : "Open lease"}
                                      </button>
                                    )
                                  )}
                                  {canEditLease && hasChangeRequest && (
                                    <button
                                      className="unit-lease-action-button"
                                      type="button"
                                      onClick={() => onViewLeaseRequest(lease)}
                                    >
                                      Review requested changes
                                    </button>
                                  )}
                                  {canEditLease && !hasChangeRequest && (
                                    <button
                                      className="unit-lease-action-button"
                                      type="button"
                                      onClick={() => onEditLease(lease)}
                                    >
                                      {status === "PENDING_TENANT_REVIEW" ? "Edit lease" : "Propose changes"}
                                    </button>
                                  )}
                                  {canEdit && status === "PENDING_TENANT_REVIEW" && (
                                  <button
                                    className="unit-lease-action-button"
                                    type="button"
                                    disabled={leaseResendingId === leaseId}
                                    onClick={() => void resendLeaseOffer(lease)}
                                  >
                                    <Send size={14} />
                                    {leaseResendingId === leaseId ? "Resending…" : "Resend current offer"}
                                  </button>
                                  )}
                                </div>
                                {leaseResendFeedback?.leaseId === leaseId && (
                                  <p
                                    className={`unit-lease-resend-feedback is-${leaseResendFeedback.status}`}
                                    role={leaseResendFeedback.status === "error" ? "alert" : "status"}
                                  >
                                    {leaseResendFeedback.message}
                                  </p>
                                )}
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="unit-lease-empty">
                        <span><FileText size={22} /></span>
                        <strong>No leases recorded for this unit</strong>
                        <p>Lease records for this unit will appear here after a tenant is assigned.</p>
                      </div>
                    )}
                  </section>
                </div>
              )}
              {tab === "ledger" && (
                <div className="unit-rent-ledger">
                  <section className="unit-deposit-held-card" aria-label="Security deposit held in escrow">
                    <span className="unit-deposit-shield" aria-hidden="true"><ShieldCheck size={18} /></span>
                    <div className="unit-deposit-held-copy">
                      <strong>Security Deposit Held (Escrow Liability)</strong>
                      <small>Tracked separately from rent · Required: {formatAmount(currentUnitDeposit?.requiredAmount ?? details.depositRequired, currency)}</small>
                    </div>
                    <b>{formatAmount(totalUnitDepositHeld ?? details.depositHeld, currency)}</b>
                  </section>
                  <div className="unit-rent-ledger-heading">
                    <h3>Rent Payment Ledger</h3>
                    <button type="button" onClick={() => onRecordRent()} disabled={!canEdit}>+ Record Rent</button>
                  </div>
                  <div className="unit-ledger-filters" role="search">
                    <label className="unit-ledger-search">
                      <Search size={15} aria-hidden="true" />
                      <input
                        type="search"
                        value={ledgerSearch}
                        onChange={(event) => setLedgerSearch(event.target.value)}
                        placeholder="Search money history"
                        aria-label="Search money history"
                      />
                    </label>
                    <label>
                      <span>Type</span>
                      <select value={ledgerTypeFilter} onChange={(event) => setLedgerTypeFilter(event.target.value)}>
                        <option value="all">All activity</option>
                        <option value="payment">Rent payments</option>
                        <option value="charge">Rent charges</option>
                        <option value="deposit">Deposit transactions</option>
                      </select>
                    </label>
                    <label className="unit-ledger-date-filter">
                      <span>From date</span>
                      <span className="unit-ledger-date-input">
                        <input type="date" value={ledgerFromDate} onChange={(event) => setLedgerFromDate(event.target.value)} />
                        <CalendarDays size={14} aria-hidden="true" />
                      </span>
                    </label>
                    <label className="unit-ledger-date-filter">
                      <span>To date</span>
                      <span className="unit-ledger-date-input">
                        <input type="date" value={ledgerToDate} onChange={(event) => setLedgerToDate(event.target.value)} />
                        <CalendarDays size={14} aria-hidden="true" />
                      </span>
                    </label>
                  </div>
                  <div className="unit-ledger-history-list" aria-live="polite">
                    {filteredLedgerHistory.length ? filteredLedgerHistory.map((entry) => entry.kind === "payment" ? (
                    (() => {
                      const payment = entry.record;
                      const method = stringValue(payment.method);
                      const methodLabel = method === "MTN_MOMO"
                        ? "MTN MoMo"
                        : method === "AIRTEL_MONEY"
                          ? "Airtel Money"
                          : method === "BANK_TRANSFER"
                            ? "Bank Transfer"
                            : method === "CASH"
                              ? "Cash"
                              : method.replaceAll("_", " ");
                      const recorderName = stringValue(nested(payment, "recorder", "name"), "Property manager");
                      const recorderNameParts = recorderName.trim().split(/\s+/).filter(Boolean);
                      const recorderLabel = recorderNameParts.length > 1
                        ? `${recorderNameParts[0][0]}. ${recorderNameParts.slice(1).join(" ")}`
                        : recorderName;
                      const recorderRole = stringValue(nested(payment, "recorder", "memberships", "0", "role"), "")
                        .toLowerCase()
                        .replace(/\b\w/g, (letter) => letter.toUpperCase());
                      const paymentId = stringValue(payment.id, "");
                      const proofId = stringValue(nested(payment, "proofFile", "id"), "");
                      return (
                        <article className={`unit-rent-payment-card${payment.reversedAt ? " is-reversed" : ""}`} key={entry.id}>
                          <div className="unit-rent-payment-main">
                            <div>
                              <strong className="unit-rent-payment-title">{entry.title}</strong>
                            </div>
                            <strong className="unit-rent-payment-amount">{formatAmount(payment.amount, currency)}</strong>
                          </div>
                          <div className="unit-rent-payment-meta-row">
                            <small className="unit-rent-payment-meta">
                              {entry.date} · {methodLabel}
                              {payment.reference ? ` (${stringValue(payment.reference)})` : " (MANUAL-ENTRY)"}
                            </small>
                            <span className="unit-rent-user-recorded">User Recorded</span>
                          </div>
                          <div className="unit-rent-payment-bottom">
                            <div className="unit-rent-payment-attribution">
                              <small>By {recorderLabel}{recorderRole ? ` (${recorderRole})` : ""}</small>
                              {proofId && (
                                <button type="button" className="unit-rent-proof-link" onClick={() => onOpenFile(proofId)}>
                                  View proof · {stringValue(nested(payment, "proofFile", "fileName"), "attachment")}
                                </button>
                              )}
                            </div>
                            {payment.reversedAt ? (
                              <span className="unit-rent-reversed-label">Reversed</span>
                            ) : reversalPaymentId === paymentId ? (
                              <div className="property-action-reversal">
                                <input aria-label="Reversal reason" value={reversalReason} onChange={(event) => setReversalReason(event.target.value)} placeholder="Reason for reversal" />
                                <button type="button" disabled={saving} onClick={() => void reversePayment(paymentId)}>Confirm</button>
                                <button type="button" disabled={saving} onClick={() => { setReversalPaymentId(null); setReversalReason(""); }}>Cancel</button>
                              </div>
                            ) : (
                              <>
                                {onReconcilePayment &&
                                  unallocatedPaymentAmount(payment) > BigInt(0) && (
                                    <button
                                      className="landlord-text-action"
                                      type="button"
                                      onClick={() => onReconcilePayment(payment)}
                                    >
                                      Reconcile to rent month
                                    </button>
                                  )}
                                <button className="unit-rent-reverse-button" type="button" onClick={() => setReversalPaymentId(paymentId)}>
                                  <RotateCcw size={12} /> Reverse Entry
                                </button>
                              </>
                            )}
                          </div>
                        </article>
                      );
                    })()
                    ) : (
                      <article className={`unit-ledger-activity-card is-${entry.kind}`} key={entry.id}>
                        <div>
                          <strong>{entry.title}</strong>
                          <small>{entry.details}</small>
                        </div>
                        <strong>
                          {entry.kind === "deposit" && stringValue(entry.record.type) === "RECEIPT" ? "+ " : ""}
                          {entry.kind === "deposit" && ["REFUND", "DEDUCTION"].includes(stringValue(entry.record.type)) ? "− " : ""}
                          {formatAmount(entry.amount, currency)}
                        </strong>
                      </article>
                    )) : (
                      <p className="unit-ledger-empty">
                        {ledgerHistory.length ? "No money history matches these filters." : "No financial history has been recorded for this unit yet."}
                      </p>
                    )}
                  </div>
                </div>
              )}
              {tab === "inspections" && (
                <div className="property-management-record-list">
                  <UnitInspectionsWorkspace
                    unit={unit}
                    tenant={inspectionTenancy}
                    lease={inspectionLease}
                    rows={unitInspections}
                    base={base}
                    canEdit={canEdit}
                    apiRequest={apiRequest}
                    onDownload={onOpenFile}
                    onRefresh={onRefresh}
                  />
                </div>
              )}
              {tab === "maintenance" && (
                <div className="property-management-record-list">
                  <MaintenanceWorkspace
                    rows={unitRepairs}
                    ticketCodeRows={propertyMaintenance}
                    units={unit ? [unit] : []}
                    tenancies={unitTenancies}
                    canEdit={canEdit}
                    scope="unit"
                    fixedUnitId={unitId}
                    onUpdate={onMaintenanceUpdate}
                    onCreate={async (input: CreateMaintenanceInput) => {
                      try {
                        await apiRequest(`${base}/maintenance`, {
                          method: "POST",
                          body: JSON.stringify(input),
                        });
                        onRefresh();
                        return null;
                      } catch (requestError) {
                        return requestError instanceof Error
                          ? requestError.message
                          : "The maintenance request could not be logged.";
                      }
                    }}
                    onGetPhotoUrl={getMaintenancePhotoUrl}
                  />
                </div>
              )}
            </div>
            {error && <p className="property-onboarding-error" role="alert">{error}</p>}
            {!unitEditOpen && (
              <footer className="property-manage-footer">
                <button type="button" className="unit-manage-footer-close" onClick={onClose}>Back to properties</button>
              </footer>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function allocateRent(
  charges: ValueRecord[],
  paymentAmount: bigint,
  currency: string,
): Array<{ rentChargeId: string; amount: string }> {
  let remaining = paymentAmount;
  const allocations: Array<{ rentChargeId: string; amount: string }> = [];
  for (const charge of charges) {
    if (remaining <= BigInt(0)) break;
    const balance = amountMinorUnits(charge.balance);
    const amount = remaining < balance ? remaining : balance;
    if (amount <= BigInt(0)) continue;
    allocations.push({
      rentChargeId: stringValue(charge.id, ""),
      amount: minorUnitsInput(amount, currency),
    });
    remaining -= amount;
  }
  return allocations;
}

function ConfirmActionDialog({
  title,
  description,
  confirmLabel,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialogRef = useRef<HTMLElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const onCancelRef = useRef(onCancel);
  const busyRef = useRef(busy);
  onCancelRef.current = onCancel;
  busyRef.current = busy;

  useEffect(() => {
    const previousActiveElement = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    cancelButtonRef.current?.focus();
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busyRef.current) {
        event.preventDefault();
        onCancelRef.current();
      } else if (event.key === "Tab") {
        const focusable = [cancelButtonRef.current, confirmButtonRef.current]
          .filter((element): element is HTMLButtonElement => element !== null && !element.disabled);
        if (focusable.length === 0) {
          event.preventDefault();
          dialogRef.current?.focus();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      previousActiveElement?.focus();
    };
  }, []);
  useEffect(() => {
    if (busy) dialogRef.current?.focus();
    else cancelButtonRef.current?.focus();
  }, [busy]);

  return (
    <div
      className="landlord-form-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <section
        className="landlord-form-modal landlord-confirm-action-modal"
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-action-title"
        aria-describedby="confirm-action-description"
        tabIndex={-1}
      >
        <div className="landlord-form-modal-header">
          <span className="landlord-form-modal-icon" aria-hidden="true"><Users size={20} /></span>
          <div>
            <span className="dashboard-date">PROPEASE WORKSPACE</span>
            <h2 id="confirm-action-title">{title}</h2>
            <p id="confirm-action-description">{description}</p>
          </div>
        </div>
        {error && <div className="landlord-alert is-error" role="alert">{error}</div>}
        <div className="landlord-form-actions">
          <button
            className="landlord-form-cancel-button"
            type="button"
            ref={cancelButtonRef}
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            className="dashboard-primary-button landlord-confirm-danger-button"
            type="button"
            ref={confirmButtonRef}
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? "Removing…" : confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}

function TextEntryDialog({
  request,
  onCancel,
  onSubmit,
}: {
  request: TextRequest;
  onCancel: () => void;
  onSubmit: (value: string | null) => void;
}) {
  const [value, setValue] = useState(request.initialValue ?? "");
  const [mounted, setMounted] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    setValue(request.initialValue ?? "");
  }, [request]);

  useEffect(() => {
    if (!mounted) return;
    const previousActiveElement = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    (inputRef.current ?? textareaRef.current)?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancelRef.current();
      } else if (event.key === "Tab") {
        const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
          "button:not([disabled]), input:not([disabled]), textarea:not([disabled])",
        );
        if (!focusable?.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
      previousActiveElement?.focus();
    };
  }, [mounted]);

  if (!mounted || typeof document === "undefined") return null;

  return createPortal((
    <div
      className="landlord-form-modal-backdrop landlord-text-entry-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div
        className="landlord-form-modal landlord-text-entry-modal"
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="landlord-text-entry-title"
        tabIndex={-1}
      >
        <div className="landlord-form-modal-header">
          <span className="landlord-form-modal-icon" aria-hidden="true"><FileText size={20} /></span>
          <div>
            <span className="dashboard-date">PROPEASE WORKSPACE</span>
            <h2 id="landlord-text-entry-title">{request.title}</h2>
            <p>{request.description}</p>
          </div>
          <button className="landlord-form-modal-close" type="button" aria-label="Close dialog" onClick={onCancel}>
            <X size={19} />
          </button>
        </div>
        <form
          className="landlord-prompt-form"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit(value);
          }}
        >
          <label className="landlord-field">
            <span>{request.label}{request.required && <i aria-hidden="true"> *</i>}</span>
            {request.multiline ? (
              <textarea
                onChange={(event) => setValue(event.currentTarget.value)}
                ref={textareaRef}
                required={request.required}
                rows={4}
                value={value}
              />
            ) : (
              <input
                onChange={(event) => setValue(event.currentTarget.value)}
                ref={inputRef}
                required={request.required}
                type={request.type ?? "text"}
                value={value}
              />
            )}
          </label>
          <div className="landlord-form-actions">
            <button className="dashboard-primary-button" type="submit">Continue</button>
            <button className="landlord-form-cancel-button" type="button" onClick={onCancel}>Cancel</button>
          </div>
        </form>
      </div>
    </div>
  ), document.body);
}

function TenantLeaseExistingTenancyDialog({
  organisationId,
  tenancies,
  units,
  currency,
  onClose,
  onComplete,
}: {
  organisationId: string;
  tenancies: ValueRecord[];
  units: ValueRecord[];
  currency: string;
  onClose: () => void;
  onComplete: (emailSent: boolean) => void;
}) {
  const [tenancyId, setTenancyId] = useState("");
  const tenancy = tenancies.find((row) => stringValue(row.id, "") === tenancyId);
  if (tenancy) {
    const property = record(
      nested(tenancy, "property") ?? nested(tenancy, "unit", "property"),
    );
    return (
      <TenantLeaseOnboardingDialog
        organisationId={organisationId}
        property={property}
        units={units.filter((unit) => propertyIdFrom(unit) === stringValue(property.id, ""))}
        tenancies={tenancies}
        initialUnitId={stringValue(nested(tenancy, "unit", "id"), "") || null}
        initialTenant={record(nested(tenancy, "tenant"))}
        existingTenancy={tenancy}
        currency={currency}
        onClose={onClose}
        onComplete={onComplete}
      />
    );
  }
  const eligibleTenancies = tenancies.filter((row) =>
    ["ACTIVE", "UPCOMING"].includes(stringValue(row.status, "")),
  );
  return (
    <div className="landlord-form-modal-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="landlord-form-modal property-onboarding-dialog" role="dialog" aria-modal="true" aria-labelledby="lease-existing-tenancy-title">
        <header className="landlord-form-modal-header">
          <span className="landlord-form-modal-icon" aria-hidden="true"><FileText size={20} /></span>
          <div>
            <span className="dashboard-date">LEASE SETUP</span>
            <h2 id="lease-existing-tenancy-title">Choose a tenancy</h2>
            <p>Create an agreement for an existing tenant and rental space.</p>
          </div>
          <button type="button" className="landlord-form-modal-close" aria-label="Close tenancy selection" onClick={onClose}><X size={19} /></button>
        </header>
        <div className="property-onboarding-content">
          <label className="landlord-field">
            <span>Active or upcoming tenancy <i aria-hidden="true">*</i></span>
            <select required value={tenancyId} onChange={(event) => setTenancyId(event.target.value)}>
              <option value="">Select a tenancy</option>
              {eligibleTenancies.map((row) => (
                <option key={stringValue(row.id)} value={stringValue(row.id)}>
                  {stringValue(nested(row, "tenant", "legalName"), "Tenant")} · {stringValue(nested(row, "property", "name"), stringValue(nested(row, "unit", "property", "name"), "Property"))} · {stringValue(nested(row, "unit", "unitNumber"), "Entire property")}
                </option>
              ))}
            </select>
          </label>
          {!eligibleTenancies.length && <p className="property-onboarding-error" role="alert">Create an active or upcoming tenancy before adding a lease.</p>}
        </div>
        <footer className="landlord-form-actions">
          <button className="dashboard-secondary-button" type="button" onClick={onClose}>Cancel</button>
        </footer>
      </section>
    </div>
  );
}

function TenantLeaseAssignmentDialog({
  organisationId,
  tenant,
  tenants,
  properties,
  units,
  tenancies,
  currency,
  onClose,
  onComplete,
}: {
  organisationId: string;
  tenant?: ValueRecord;
  tenants: ValueRecord[];
  properties: ValueRecord[];
  units: ValueRecord[];
  tenancies: ValueRecord[];
  currency: string;
  onClose: () => void;
  onComplete: (emailSent: boolean) => void;
}) {
  const [propertyId, setPropertyId] = useState(() =>
    properties.length === 1 ? stringValue(properties[0].id, "") : "",
  );
  const [tenantId, setTenantId] = useState(stringValue(tenant?.id, ""));
  const [selectionConfirmed, setSelectionConfirmed] = useState(false);
  const [selectionError, setSelectionError] = useState("");
  const property = properties.find((row) => stringValue(row.id, "") === propertyId);
  const selectedTenant =
    (tenant?.id ? tenant : tenants.find((row) => stringValue(row.id, "") === tenantId));
  if (selectionConfirmed && property && selectedTenant) {
    return (
      <TenantLeaseOnboardingDialog
        organisationId={organisationId}
        property={property}
        units={units.filter((unit) => propertyIdFrom(unit) === propertyId)}
        tenancies={tenancies}
        initialUnitId={null}
        initialTenant={selectedTenant}
        currency={currency}
        onClose={onClose}
        onComplete={onComplete}
      />
    );
  }
  return (
    <div className="landlord-form-modal-backdrop property-setup-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="landlord-form-modal property-onboarding-dialog property-setup-drawer tenant-lease-selection-drawer" role="dialog" aria-modal="true" aria-labelledby="tenant-lease-assignment-title">
        <header className="landlord-form-modal-header">
          <span className="landlord-form-modal-icon" aria-hidden="true"><Building2 size={20} /></span>
          <div>
            <span className="dashboard-date">ASSIGN TENANT</span>
            <h2 id="tenant-lease-assignment-title">Choose a property</h2>
            <p>Choose the property and tenant to start a lease offer.</p>
          </div>
          <button type="button" className="landlord-form-modal-close" aria-label="Close property selection" onClick={onClose}><X size={19} /></button>
        </header>
        <div className="property-onboarding-content">
          <label className="landlord-field">
            <span>Property <i aria-hidden="true">*</i></span>
            <select required value={propertyId} onChange={(event) => {
              setPropertyId(event.target.value);
              setSelectionError("");
            }}>
              <option value="">Select a property</option>
              {properties.map((row) => (
                <option key={stringValue(row.id)} value={stringValue(row.id)}>
                  {stringValue(row.name, "Property")}
                </option>
              ))}
            </select>
          </label>
          {!tenant?.id && (
            <label className="landlord-field">
              <span>Tenant <i aria-hidden="true">*</i></span>
              <select required value={tenantId} onChange={(event) => {
                setTenantId(event.target.value);
                setSelectionError("");
              }}>
                <option value="">Select a tenant</option>
                {tenants.map((row) => (
                  <option key={stringValue(row.id)} value={stringValue(row.id)}>
                    {stringValue(row.legalName, "Tenant")} · {stringValue(row.email)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!properties.length && <p className="property-onboarding-error" role="alert">Create a property before assigning a tenant.</p>}
          {selectionError && <p className="property-onboarding-error" role="alert">{selectionError}</p>}
        </div>
        <footer className="landlord-form-actions">
          <button className="dashboard-secondary-button" type="button" onClick={onClose}>Cancel</button>
          <button
            className="dashboard-primary-button"
            type="button"
            disabled={!properties.length || !propertyId || (!tenant?.id && !tenantId)}
            onClick={() => {
              if (!propertyId) {
                setSelectionError("Select a property.");
                return;
              }
              if (!tenant?.id && !tenantId) {
                setSelectionError("Select a tenant.");
                return;
              }
              setSelectionError("");
              setSelectionConfirmed(true);
            }}
          >
            Continue
          </button>
        </footer>
      </section>
    </div>
  );
}

function TenantLeaseOnboardingDialog({
  organisationId,
  property,
  units,
  tenancies,
  initialUnitId,
  fixedUnitId = null,
  initialTenant,
  existingTenancy,
  currency,
  onClose,
  onComplete,
}: {
  organisationId: string;
  property: ValueRecord;
  units: ValueRecord[];
  tenancies: ValueRecord[];
  initialUnitId: string | null;
  fixedUnitId?: string | null;
  initialTenant?: ValueRecord;
  existingTenancy?: ValueRecord;
  currency: string;
  onClose: () => void;
  onComplete: (emailSent: boolean) => void;
}) {
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const [previewDocument, setPreviewDocument] = useState<LeaseAgreementDocumentData | null>(null);
  const [previewReady, setPreviewReady] = useState(false);
  const [agreementStage, setAgreementStage] = useState(0);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [editingCompletedRentAmount, setEditingCompletedRentAmount] = useState(false);
  const [editedStage, setEditedStage] = useState<number | null>(null);
  const suppressAutoAdvanceStageRef = useRef<number | null>(null);
  const [autoAdvanceToast, setAutoAdvanceToast] = useState("");
  const [savedLandlordProfile, setSavedLandlordProfile] = useState<SavedLandlordProfile | null>(null);
  const [organisationType, setOrganisationType] = useState("");
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileError, setProfileError] = useState("");
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [draftStatus, setDraftStatus] = useState("Checking for a saved draft…");
  const [draftError, setDraftError] = useState("");
  const [draftRestoreError, setDraftRestoreError] = useState("");
  const [isOnline, setIsOnline] = useState(true);
  const leaseWasSentRef = useRef(false);
  const [agreementValues, setAgreementValues] = useState<LeaseAgreementFormValues>(() => ({
    ...defaultLeaseAgreementValues(currency),
    tenantId: stringValue(
      initialTenant?.idOrPassportNumber ?? initialTenant?.tenantId,
      "",
    ),
    tenantIdPlace: stringValue(
      initialTenant?.idPlaceOfIssue ?? initialTenant?.tenantIdPlace,
      "",
    ),
  }));
  const formRef = useRef<HTMLFormElement>(null);
  const today = new Date().toISOString().slice(0, 10);
  const yearAhead = `${new Date().getFullYear() + 1}-${today.slice(5)}`;
  const fixedUnit = fixedUnitId
    ? units.find((unit) => stringValue(unit.id, "") === fixedUnitId)
    : undefined;
  const isExistingTenancy = Boolean(existingTenancy?.id);
  const [values, setValues] = useState({
    unitId: initialUnitId ?? stringValue(nested(existingTenancy, "unit", "id"), ""),
    legalName: stringValue(initialTenant?.legalName, ""),
    email: stringValue(initialTenant?.email, ""),
    phone: stringValue(initialTenant?.phone, ""),
    tenantId: stringValue(
      initialTenant?.idOrPassportNumber ?? initialTenant?.tenantId,
      "",
    ),
    tenantIdPlace: stringValue(
      initialTenant?.idPlaceOfIssue ?? initialTenant?.tenantIdPlace,
      "",
    ),
    emergencyContactName: stringValue(initialTenant?.emergencyContactName, ""),
    emergencyContactPhone: stringValue(initialTenant?.emergencyContactPhone, ""),
    moveInDate: stringValue(existingTenancy?.moveInDate, today).slice(0, 10),
    startDate: today,
    endDate: yearAhead,
    rentAmount: String(fixedUnit?.rentAmount ?? ""),
    depositAmount: String(fixedUnit?.depositAmount ?? ""),
    dueDay: String(leaseActivationDay(today) ?? ""),
    paymentFrequency: "MONTHLY",
    terms: "",
  });
  const propertyId = stringValue(property.id, "");
  const draftStorageKey = [
    "propease",
    "lease-draft",
    "v1",
    organisationId,
    propertyId,
    stringValue(existingTenancy?.id, fixedUnitId ?? initialUnitId ?? "property"),
    stringValue(initialTenant?.id, "new-tenant"),
  ].join(":");
  const availableUnits = units.filter((unit) =>
    unit.status === "AVAILABLE" &&
    !tenancies.some(
      (tenancy) =>
        stringValue(nested(tenancy, "unit", "id"), "") === stringValue(unit.id, "") &&
        ["ACTIVE", "UPCOMING"].includes(stringValue(tenancy.status, "")),
    ),
  );
  const isStandaloneHouse =
    stringValue(property.type, "").toUpperCase() === "HOUSE" &&
    !units.some((unit) => unit.status !== "ARCHIVED");
  const standalone =
    units.length === 0 ||
    isStandaloneHouse ||
    (isExistingTenancy && !nested(existingTenancy, "unit", "id"));
  const existingUnit = nested(existingTenancy, "unit");
  const selectedUnit = fixedUnitId
    ? fixedUnit
    : isExistingTenancy
      ? existingUnit ? record(existingUnit) : undefined
      : availableUnits.find((unit) => stringValue(unit.id, "") === values.unitId);
  function markAgreementStageEdited() {
    if (suppressAutoAdvanceStageRef.current === agreementStage) {
      setEditedStage(null);
      return;
    }
    if (getLeaseWizardStageIssues(agreementStage, values, agreementValues, currency, managementMode).length) {
      setEditedStage(agreementStage);
    }
  }
  const update = (name: keyof typeof values, value: string) => {
    invalidatePreview();
    markAgreementStageEdited();
    setValues((current) => ({
      ...current,
      [name]: value,
      ...(name === "startDate"
        ? { dueDay: String(leaseActivationDay(value) ?? "") }
        : {}),
    }));
    if (name === "tenantId" || name === "tenantIdPlace") {
      setAgreementValues((current) => ({ ...current, [name]: value }));
    }
  };
  function invalidatePreview() {
    setPreviewDocument(null);
    setPreviewReady(false);
  }
  function updateAgreement(name: string, value: string) {
    invalidatePreview();
    markAgreementStageEdited();
    setAgreementValues((current) => ({ ...current, [name]: value }));
    if (name === "tenantId" || name === "tenantIdPlace") {
      setValues((current) => ({ ...current, [name]: value }));
    }
  }
  const tenantStep = fixedUnitId || isExistingTenancy || isStandaloneHouse ? 0 : 1;
  const agreementStep = tenantStep + 1;
  const reviewStep = agreementStep + 1;
  const steps = fixedUnitId || isExistingTenancy || isStandaloneHouse
    ? ["Tenant details", "Lease & agreement", "Full document & send"]
    : ["Rental space", "Tenant", "Lease & agreement", "Full document & send"];
  const isAssignmentDrawer = Boolean(
    fixedUnitId || isExistingTenancy || isStandaloneHouse,
  );
  const managementMode = organisationType === "PROPERTY_MANAGEMENT_COMPANY";

  const saveDraftLocally = useCallback((): boolean => {
    if (!draftLoaded || draftRestoreError || leaseWasSentRef.current) return false;
    try {
      window.localStorage.setItem(
        draftStorageKey,
        JSON.stringify({
          version: 1,
          savedAt: new Date().toISOString(),
          step,
          agreementStage,
          values,
          agreementValues,
        }),
      );
      setDraftStatus("Draft saved on this device");
      setDraftError("");
      return true;
    } catch (saveError) {
      const message =
        saveError instanceof Error
          ? saveError.message
          : "Browser storage is unavailable.";
      setDraftStatus("Draft could not be saved");
      setDraftError(`Draft could not be saved on this device: ${message}`);
      return false;
    }
  }, [
    agreementStage,
    agreementValues,
    draftLoaded,
    draftRestoreError,
    draftStorageKey,
    step,
    values,
  ]);

  useEffect(() => {
    try {
      const serializedDraft = window.localStorage.getItem(draftStorageKey);
      if (serializedDraft) {
        const parsed: unknown = JSON.parse(serializedDraft);
        const draft = record(parsed);
        if (
          draft.version !== 1 ||
          !draft.values ||
          typeof draft.values !== "object" ||
          Array.isArray(draft.values) ||
          !draft.agreementValues ||
          typeof draft.agreementValues !== "object" ||
          Array.isArray(draft.agreementValues)
        ) {
          throw new Error("The saved lease draft has an unsupported format.");
        }
        setValues((current) =>
          restoreStringFields(current, record(draft.values)),
        );
        setAgreementValues((current) =>
          restoreStringFields(current, record(draft.agreementValues)),
        );
        if (
          Number.isInteger(Number(draft.step)) &&
          Number(draft.step) >= 0 &&
          Number(draft.step) <= reviewStep
        ) {
          setStep(Number(draft.step));
        }
        if (
          Number.isInteger(Number(draft.agreementStage)) &&
          Number(draft.agreementStage) >= 0 &&
          Number(draft.agreementStage) < leaseWizardStageLabels.length
        ) {
          setAgreementStage(Number(draft.agreementStage));
        }
        setDraftStatus("Saved draft restored from this device");
      } else {
        setDraftStatus("Draft autosave is ready on this device");
      }
    } catch (restoreError) {
      const message =
        restoreError instanceof Error
          ? restoreError.message
          : "Browser storage is unavailable.";
      setDraftRestoreError(message);
      setDraftStatus("Saved draft could not be restored");
      setDraftError(`Saved draft could not be restored: ${message}`);
    } finally {
      setDraftLoaded(true);
    }
  }, [draftStorageKey, reviewStep]);

  useEffect(() => {
    if (!draftLoaded || draftRestoreError || leaseWasSentRef.current) return;
    setDraftStatus("Saving draft…");
    const timer = window.setTimeout(saveDraftLocally, 300);
    return () => window.clearTimeout(timer);
  }, [draftLoaded, draftRestoreError, saveDraftLocally]);

  useEffect(() => {
    const updateConnectionStatus = () => setIsOnline(navigator.onLine);
    const saveDraftWhenOffline = () => {
      setIsOnline(false);
      saveDraftLocally();
    };
    updateConnectionStatus();
    window.addEventListener("online", updateConnectionStatus);
    window.addEventListener("offline", saveDraftWhenOffline);
    window.addEventListener("pagehide", saveDraftLocally);
    return () => {
      window.removeEventListener("online", updateConnectionStatus);
      window.removeEventListener("offline", saveDraftWhenOffline);
      window.removeEventListener("pagehide", saveDraftLocally);
    };
  }, [saveDraftLocally]);

  function closeAndSaveDraft() {
    if (!draftLoaded) {
      setDraftError("The saved draft is still loading. Please try closing again.");
      return;
    }
    if (draftRestoreError) {
      setDraftError(
        "The existing draft could not be restored. Start a new draft before closing.",
      );
      return;
    }
    if (saveDraftLocally()) onClose();
  }

  function startNewDraft() {
    try {
      window.localStorage.removeItem(draftStorageKey);
      setDraftRestoreError("");
      setDraftError("");
      setDraftStatus("Starting a new draft…");
    } catch (removeError) {
      const message =
        removeError instanceof Error
          ? removeError.message
          : "Browser storage is unavailable.";
      setDraftError(`The damaged draft could not be cleared: ${message}`);
    }
  }

  useEffect(() => {
    let cancelled = false;
    setProfileLoading(true);
    void apiRequest<{ organisation?: ValueRecord }>(
      `/organisations/${organisationId}/landlord/settings`,
    )
      .then(({ organisation }) => {
        if (cancelled) return;
        const profile = record(organisation);
        const type = stringValue(profile.type, "");
        setOrganisationType(type);
        setSavedLandlordProfile({
          landlordLegalName: stringValue(profile.landlordLegalName, ""),
          landlordId: stringValue(profile.landlordId, ""),
          landlordIdPlace: stringValue(profile.landlordIdPlace, ""),
          landlordTel: stringValue(profile.landlordTel, ""),
          landlordApprovalEmail: stringValue(profile.landlordApprovalEmail, ""),
          landlordPaymentMethod: stringValue(profile.landlordPaymentMethod, ""),
          landlordBankName: stringValue(profile.landlordBankName, ""),
          landlordBankAccount: stringValue(profile.landlordBankAccount, ""),
          landlordBankAccountOwner: stringValue(profile.landlordBankAccountOwner, ""),
        });
        setProfileError("");
      })
      .catch((requestError: unknown) => {
        if (cancelled) return;
        setProfileError(
          requestError instanceof Error
            ? requestError.message
            : "The saved landlord profile could not be loaded.",
        );
      })
      .finally(() => {
        if (!cancelled) setProfileLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [organisationId]);

  useEffect(() => {
    if (
      !autoAdvance ||
      step !== agreementStep ||
      editedStage !== agreementStage ||
      editingCompletedRentAmount ||
      suppressAutoAdvanceStageRef.current === agreementStage ||
      getLeaseWizardStageIssues(agreementStage, values, agreementValues, currency, managementMode).length
    ) return;
    const timer = window.setTimeout(() => {
      if (suppressAutoAdvanceStageRef.current === agreementStage) return;
      setEditedStage(null);
      setAutoAdvanceToast(`${leaseWizardStageLabels[agreementStage]} complete.`);
      if (agreementStage === leaseWizardStageLabels.length - 1) {
        const firstIncompleteStage = leaseWizardStageLabels.findIndex(
          (_, stageIndex) =>
            getLeaseWizardStageIssues(stageIndex, values, agreementValues, currency, managementMode).length > 0,
        );
        if (firstIncompleteStage === -1) {
          setStep(reviewStep);
          void generatePreview();
        } else {
          setAgreementStage(firstIncompleteStage);
          setAutoAdvanceToast(
            `Complete ${leaseWizardStageLabels[firstIncompleteStage]} before reviewing.`,
          );
        }
      } else {
        setAgreementStage((current) => current + 1);
      }
    }, 500);
    return () => window.clearTimeout(timer);
  }, [
    agreementStage,
    agreementValues,
    autoAdvance,
    currency,
    editingCompletedRentAmount,
    editedStage,
    managementMode,
    reviewStep,
    step,
    values,
  ]);

  useEffect(() => {
    if (!autoAdvanceToast) return;
    const timer = window.setTimeout(() => setAutoAdvanceToast(""), 2400);
    return () => window.clearTimeout(timer);
  }, [autoAdvanceToast]);

  function applySavedLandlordProfile() {
    if (!savedLandlordProfile || !Object.values(savedLandlordProfile).some(Boolean)) {
      setProfileError("No saved landlord profile is available. Add it under Organisation settings.");
      return;
    }
    invalidatePreview();
    setAgreementValues((current) => ({
      ...current,
      landlordName: savedLandlordProfile.landlordLegalName || current.landlordName,
      landlordId: savedLandlordProfile.landlordId || current.landlordId,
      landlordIdPlace: savedLandlordProfile.landlordIdPlace || current.landlordIdPlace,
      landlordTel: savedLandlordProfile.landlordTel || current.landlordTel,
      landlordApprovalEmail:
        savedLandlordProfile.landlordApprovalEmail || current.landlordApprovalEmail,
      paymentMethod: savedLandlordProfile.landlordPaymentMethod || current.paymentMethod,
      paymentBankName: savedLandlordProfile.landlordBankName || current.paymentBankName,
      paymentAccount: savedLandlordProfile.landlordBankAccount || current.paymentAccount,
      paymentAccountOwner:
        savedLandlordProfile.landlordBankAccountOwner || current.paymentAccountOwner,
    }));
    setProfileError("");
    markAgreementStageEdited();
  }

  function applyKigaliDefaults() {
    const landlordProfile = savedLandlordProfile;
    invalidatePreview();
    setValues((current) => ({ ...current, depositAmount: current.rentAmount }));
    setAgreementValues((current) => ({
      ...current,
      ...(landlordProfile?.landlordLegalName
        ? { landlordName: landlordProfile.landlordLegalName }
        : {}),
      ...(landlordProfile?.landlordId
        ? { landlordId: landlordProfile.landlordId }
        : {}),
      ...(landlordProfile?.landlordIdPlace
        ? { landlordIdPlace: landlordProfile.landlordIdPlace }
        : {}),
      ...(landlordProfile?.landlordTel
        ? { landlordTel: landlordProfile.landlordTel }
        : {}),
      ...(landlordProfile?.landlordApprovalEmail
        ? { landlordApprovalEmail: landlordProfile.landlordApprovalEmail }
        : {}),
      ...(landlordProfile?.landlordPaymentMethod
        ? { paymentMethod: landlordProfile.landlordPaymentMethod }
        : {}),
      ...(landlordProfile?.landlordBankName
        ? { paymentBankName: landlordProfile.landlordBankName }
        : {}),
      ...(landlordProfile?.landlordBankAccount
        ? { paymentAccount: landlordProfile.landlordBankAccount }
        : {}),
      ...(landlordProfile?.landlordBankAccountOwner
        ? { paymentAccountOwner: landlordProfile.landlordBankAccountOwner }
        : {}),
      renewalNoticeDays: "30",
      depositReturnDays: "30",
      inspectionNoticeHours: "48",
      tenantExitNoticeDays: "30",
      increaseNoticeDays: "60",
    }));
    setProfileError(
      landlordProfile && Object.values(landlordProfile).some(Boolean)
        ? ""
        : "Save the landlord profile in Organisation settings to auto-fill legal identity details.",
    );
    markAgreementStageEdited();
    setAutoAdvanceToast("Standard Kigali terms applied. Review the filled details.");
  }

  function setLeaseDuration(months: number) {
    const endDate = dateAfterMonths(values.startDate, months);
    if (!endDate) return;
    invalidatePreview();
    setValues((current) => ({ ...current, endDate }));
    markAgreementStageEdited();
  }

  function continueToNextStep() {
    const invalidField = formRef.current?.querySelector<HTMLElement>(
      step === agreementStep
        ? ".lease-guided-stage :invalid"
        : ".property-onboarding-content :invalid",
    );
    if (invalidField) {
      const fieldLabel = invalidField
        .closest(".landlord-field")
        ?.querySelector("span")
        ?.textContent?.replace(/\*/g, "")
        .trim();
      setError(
        `${fieldLabel || "This field"} is required or invalid. Correct it before continuing.`,
      );
      invalidField.focus();
      if (
        invalidField instanceof HTMLInputElement ||
        invalidField instanceof HTMLSelectElement ||
        invalidField instanceof HTMLTextAreaElement
      ) {
        invalidField.reportValidity();
      }
      return;
    }
    if (step === agreementStep) {
      const currentIssues = getLeaseWizardStageIssues(
        agreementStage,
        values,
        agreementValues,
        currency,
        managementMode,
      );
      if (currentIssues.length) {
        setError(`${currentIssues[0]} is required or invalid. Correct it before continuing.`);
        return;
      }
      setError("");
      setEditedStage(null);
      setAutoAdvanceToast("");
      if (agreementStage < leaseWizardStageLabels.length - 1) {
        setAgreementStage((current) => current + 1);
        return;
      }
      const firstIncompleteStage = leaseWizardStageLabels.findIndex(
        (_, stageIndex) =>
          getLeaseWizardStageIssues(stageIndex, values, agreementValues, currency, managementMode).length > 0,
      );
      if (firstIncompleteStage !== -1) {
        setAgreementStage(firstIncompleteStage);
        setError(
          `Complete the required fields in ${leaseWizardStageLabels[firstIncompleteStage]} before continuing.`,
        );
        return;
      }
      setStep(reviewStep);
      void generatePreview();
      return;
    }
    if (!fixedUnitId && !isExistingTenancy && step === 0 && !standalone && !availableUnits.some((unit) => stringValue(unit.id, "") === values.unitId)) {
      setError("Select an available rental space.");
      return;
    }
    if (fixedUnitId && (!selectedUnit || ["ARCHIVED", "UNAVAILABLE"].includes(stringValue(selectedUnit.status, "")))) {
      setError("This unit is no longer available for a tenancy.");
      return;
    }
    if (
      step === tenantStep &&
      (
        !values.legalName.trim() ||
        !values.email.trim() ||
        !values.tenantId.trim() ||
        !values.tenantIdPlace.trim() ||
        !values.moveInDate
      )
    ) {
      setError("Enter the tenant name, email, ID or passport number, place of issue and move-in date.");
      return;
    }
    setError("");
    setEditedStage(null);
    setStep((current) => Math.min(reviewStep, current + 1));
  }

  function buildLeasePayload() {
    return {
      propertyId,
      unitId: values.unitId || null,
      ...(isExistingTenancy ? { tenancyId: stringValue(existingTenancy?.id, "") } : {}),
      tenant: {
        legalName: values.legalName.trim(),
        email: values.email.trim(),
        phone: values.phone.trim(),
        emergencyContactName: values.emergencyContactName.trim() || undefined,
        emergencyContactPhone: values.emergencyContactPhone.trim() || undefined,
      },
      moveInDate: isExistingTenancy
        ? stringValue(existingTenancy?.moveInDate, values.moveInDate).slice(0, 10)
        : values.moveInDate,
      lease: {
        startDate: values.startDate,
        endDate: values.endDate,
        rentAmount: values.rentAmount,
        depositAmount: values.depositAmount,
        dueDay: Number(values.dueDay),
        paymentFrequency: values.paymentFrequency,
        terms: values.terms.trim()
          ? { additionalTerms: values.terms.trim() }
          : undefined,
        agreement: {
          ...serializeLeaseAgreementValues(agreementValues),
          managementCompanyMode: managementMode,
        },
      },
    };
  }

  function buildLeaseDocumentData(): LeaseAgreementDocumentData {
    const agreement = serializeLeaseAgreementValues(agreementValues);
    const utilityPayers = record(agreement.utilities);
    const utilityLabels: Array<[string, string]> = [
      ["Water", "water"],
      ["Electricity", "electricity"],
      ["Garbage collection", "garbage"],
      ["Security", "security"],
      ["Internet / Wi-Fi", "internet"],
      ["Cooking gas", "cookingGas"],
    ];
    const utilities = utilityLabels
      .filter(([, key]) => utilityPayers[key] === "LANDLORD" || utilityPayers[key] === "TENANT")
      .map(([label, key]) => ({
        label,
        payer: String(utilityPayers[key]),
      }));
    const customUtilities = Array.isArray(agreement.customUtilities)
      ? agreement.customUtilities.map((item) => {
          const utility = record(item);
          return {
            label: stringValue(utility.name, "Utility"),
            payer: stringValue(utility.payer, "TENANT"),
          };
        })
      : [];
    const currencyCode = agreementValues.currency || currency;
    const safeAmount = (value: string) =>
      tryAmountMinorUnits(value) === null ? "—" : formatAmount(value, currencyCode);
    const monthlyRent = safeAmount(values.rentAmount);
    const deposit = safeAmount(values.depositAmount);
    const moveInRent = breakdownRentMinor === null
      ? "—"
      : formatAmount(breakdownRentAmount, currencyCode);
    const total = breakdownTotal === null
      ? "—"
      : formatAmount(breakdownTotal, currencyCode);
    const space = standalone
      ? "Entire property"
      : `Unit ${stringValue(selectedUnit?.unitNumber, "—")}`;
    const landlordUtilityNames = [...utilities, ...customUtilities]
      .filter((utility) => utility.payer === "LANDLORD")
      .map((utility) => utility.label);
    const tenantUtilityNames = [...utilities, ...customUtilities]
      .filter((utility) => utility.payer === "TENANT")
      .map((utility) => utility.label);
    const dueDayValue = Number(values.dueDay);
    const dueDayOrdinal = Number.isInteger(dueDayValue) && dueDayValue > 0
      ? `${dueDayValue}${dueDayValue % 100 >= 11 && dueDayValue % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[dueDayValue % 10] ?? "th"}`
      : values.dueDay || "—";
    const paymentMethods: Record<string, string> = {
      BANK_TRANSFER: "Bank transfer",
      MOBILE_MONEY: "Mobile money",
      CASH: "Cash",
    };
    const referenceSpace = space.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "");
    const advanceMonths = advanceMonthsCovered.replace(/\s+months?$/, "");
    return {
      reference: `PE-${new Date().getFullYear()}-${referenceSpace || "Rental-Space"}`,
      generatedDate: dateLabel(new Date().toISOString()),
      currency: currencyCode,
      paymentFrequency: values.paymentFrequency.replaceAll("_", " "),
      landlordName: agreementValues.landlordName || "Not provided",
      landlordId: agreementValues.landlordId || "Not provided",
      landlordIssuePlace: agreementValues.landlordIdPlace || "Not provided",
      landlordPhone: agreementValues.landlordTel || "Not provided",
      landlordEmail: agreementValues.landlordApprovalEmail || "Not provided",
      managementCompanyMode: managementMode,
      tenantName: values.legalName || "Not provided",
      tenantId: agreementValues.tenantId || "Not provided",
      tenantIssuePlace: agreementValues.tenantIdPlace || "Not provided",
      tenantEmail: values.email || "Not provided",
      premises: `${stringValue(property.name, "Property")} · ${space}`,
      propertyAddress: stringValue(property.address, "Address not provided"),
      leaseStart: dateLabel(values.startDate),
      leaseEnd: dateLabel(values.endDate),
      monthlyRent,
      dueDay: dueDayOrdinal,
      advanceEnabled: agreementValues.advancePaid === "true",
      advanceRent: agreementValues.advancePaid === "true"
        ? safeAmount(agreementValues.advanceAmount)
        : "—",
      advanceMonths,
      securityDeposit: deposit,
      depositReturnDays: agreementValues.depositReturnDays || "Not specified",
      totalMoveInPayable: total,
      paymentMethod: paymentMethods[agreementValues.paymentMethod] ?? "Not specified",
      bankProvider: agreementValues.paymentBankName || "Not provided",
      accountNumber: agreementValues.paymentAccount || "Not provided",
      accountOwner: agreementValues.paymentAccountOwner || "Not provided",
      paymentReference: agreementValues.paymentReference || "Not provided",
      landlordUtilities: landlordUtilityNames,
      tenantUtilities: tenantUtilityNames,
      maxOccupants: agreementValues.maxOccupants || "Not specified",
      petsAllowed: agreementValues.petsAllowed === "true"
        ? "allowed"
        : agreementValues.petsAllowed === "false"
          ? "not allowed"
          : "not specified",
      sublettingAllowed: agreementValues.subletAllowed === "true"
        ? "permitted"
        : "not permitted",
      inspectionNoticeHours: agreementValues.inspectionNoticeHours || "Not specified",
      renewalNoticeDays: agreementValues.renewalNoticeDays || "Not specified",
      renewalIncreasePercent: agreementValues.renewalIncreasePercent || "Not specified",
      rentIncreaseNoticeDays: agreementValues.increaseNoticeDays || "Not specified",
      earlyExitNoticeDays: agreementValues.tenantExitNoticeDays || "Not specified",
      earlyExitPenaltyPercent: agreementValues.earlyExitPenalty || "Not specified",
      inspectionAndConditions: agreementValues.specialConditions.trim(),
      includeWitness: agreementValues.witnessRequired === "true",
    };
  }

  async function generatePreview() {
    setPreviewing(true);
    setError("");
    try {
      invalidatePreview();
      const document = buildLeaseDocumentData();
      setPreviewDocument(document);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The agreement preview could not be generated.");
    } finally {
      setPreviewing(false);
    }
  }

  async function sendLease(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!previewDocument || !previewReady) {
      setError("Wait for the agreement preview to finish rendering before sending it.");
      return;
    }
    if (!draftLoaded || draftRestoreError) {
      setError("The lease draft could not be secured on this device. Resolve the draft warning before sending.");
      return;
    }
    const draftSaved = saveDraftLocally();
    setError("");
    setSaving(true);
    try {
      const result = await apiRequest<{ emailSent?: boolean }>(
        `/organisations/${organisationId}/landlord/tenant-lease-onboardings`,
        {
          method: "POST",
          body: JSON.stringify(buildLeasePayload()),
        },
      );
      leaseWasSentRef.current = true;
      try {
        window.localStorage.removeItem(draftStorageKey);
      } catch (removeError) {
        const message =
          removeError instanceof Error
            ? removeError.message
            : "Browser storage is unavailable.";
        setDraftError(`Lease sent, but its local draft could not be cleared: ${message}`);
      }
      onComplete(result.emailSent === true);
    } catch (requestError) {
      const message =
        requestError instanceof Error
          ? requestError.message
          : "The lease could not be sent.";
      setError(
        `${message} ${
          draftSaved
            ? "Your lease is saved as a draft on this device."
            : "Your lease could not be saved locally."
        }`,
      );
    } finally {
      setSaving(false);
    }
  }

  const hasSavedLandlordProfile = Boolean(
    savedLandlordProfile && Object.values(savedLandlordProfile).some(Boolean),
  );
  const breakdownRentAmount =
    agreementValues.advancePaid === "true"
      ? agreementValues.advanceAmount
      : values.rentAmount;
  const monthlyRentMinor = tryAmountMinorUnits(values.rentAmount);
  const breakdownRentMinor = tryAmountMinorUnits(breakdownRentAmount);
  const breakdownDepositMinor = tryAmountMinorUnits(values.depositAmount);
  const breakdownTotal =
    breakdownRentMinor !== null && breakdownDepositMinor !== null
      ? minorUnitsInput(
          breakdownRentMinor + breakdownDepositMinor,
          agreementValues.currency || currency,
        )
      : null;
  const activeLeaseDuration = [6, 12, 24].find(
    (months) => dateAfterMonths(values.startDate, months) === values.endDate,
  );
  const advanceRentMinor = tryAmountMinorUnits(agreementValues.advanceAmount);
  const advanceMonthsCovered =
    agreementValues.advancePaid !== "true" ||
    monthlyRentMinor === null ||
    monthlyRentMinor <= BigInt(0) ||
    advanceRentMinor === null
      ? "—"
      : (() => {
          const hundredths = (advanceRentMinor * BigInt(100)) / monthlyRentMinor;
          const whole = hundredths / BigInt(100);
          const fraction = String(hundredths % BigInt(100))
            .padStart(2, "0")
            .replace(/0+$/, "");
          return `${whole}${fraction ? `.${fraction}` : ""} month${hundredths === BigInt(100) ? "" : "s"}`;
        })();
  const paymentReferenceSlug = agreementValues.paymentReference
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "Rental-Space";
  const tenantFirstName = values.legalName
    .trim()
    .split(/\s+/)[0]
    ?.replace(/[^a-zA-Z0-9-]/g, "") || "Tenant";
  const pdfFileName = `PropEase-Lease-${paymentReferenceSlug}-${tenantFirstName}.pdf`;

  function setAdvanceRentMonths(months: number) {
    const rentMinor = tryAmountMinorUnits(values.rentAmount);
    if (rentMinor === null || rentMinor <= BigInt(0)) {
      setError("Enter a valid monthly rent before setting advance rent.");
      return;
    }
    setError("");
    updateAgreement("advancePaid", "true");
    updateAgreement(
      "advanceAmount",
      minorUnitsInput(rentMinor * BigInt(months), agreementValues.currency || currency),
    );
  }

  return (
    <div
      className={`property-workspace-page${isAssignmentDrawer ? " lease-wizard-drawer-backdrop" : ""}`}
      onMouseDown={(event) => {
        if (
          isAssignmentDrawer &&
          event.target === event.currentTarget &&
          !saving
        ) {
          closeAndSaveDraft();
        }
      }}
    >
      <nav className="property-workspace-breadcrumb" aria-label="Breadcrumb">
        <button type="button" onClick={closeAndSaveDraft}>
          <ChevronLeft size={16} aria-hidden="true" />
          Properties
        </button>
        <span aria-hidden="true">/</span>
        <strong>{stringValue(property.name, "Property")}</strong>
        {selectedUnit && (
          <>
            <span aria-hidden="true">/</span>
            <span>Unit {stringValue(selectedUnit.unitNumber)}</span>
          </>
        )}
        <span aria-hidden="true">/</span>
        <span>Tenant and lease setup</span>
      </nav>
      <section className={`landlord-form-modal property-workspace-panel property-onboarding-dialog lease-guided-wizard${isAssignmentDrawer ? " tenant-lease-assignment-drawer" : ""}${step === reviewStep ? " is-preview" : ""}`} role="dialog" aria-modal="true" aria-labelledby="tenant-lease-onboarding-title">
        <header className="landlord-form-modal-header lease-wizard-modal-header">
          <span className="landlord-form-modal-icon" aria-hidden="true"><Users size={20} /></span>
          <div className="lease-wizard-header-copy">
            <div className="lease-wizard-header-meta">
              <span className="dashboard-date">{isAssignmentDrawer ? "LEASE SETUP" : "TENANT & LEASE SETUP"}</span>
              {isAssignmentDrawer && (
                <span className="lease-wizard-mode-switch" aria-label="Lease setup mode">
                  <span className={!managementMode ? "is-active" : ""}>Landlord Mode</span>
                  <span className={managementMode ? "is-active" : ""}>Management Co. Mode</span>
                </span>
              )}
            </div>
            <h2 id="tenant-lease-onboarding-title">{isExistingTenancy ? "Create a lease for this tenancy" : isAssignmentDrawer ? "Offer a lease to a tenant" : "Add tenant and create lease"}</h2>
            {!isAssignmentDrawer && (
              <p>{stringValue(property.name, "Property")}{selectedUnit ? ` · Unit ${stringValue(selectedUnit.unitNumber)}` : ""} · Send a lease for review; no payment is recorded.</p>
            )}
          </div>
          {step === agreementStep && (
            <button
              type="button"
              className="lease-kigali-defaults-button"
              onClick={applyKigaliDefaults}
              disabled={profileLoading}
            >
              <Sparkles size={15} aria-hidden="true" />
              Auto-Fill Standard Kigali Terms
            </button>
          )}
          <button type="button" className="landlord-form-modal-close" aria-label="Save draft and close tenant and lease setup" onClick={closeAndSaveDraft} disabled={saving}><X size={19} /></button>
        </header>
        <nav className={`property-onboarding-steps${isAssignmentDrawer ? " is-compact" : ""}`} aria-label="Registration steps">
          {steps.map((label, index) => (
            <button type="button" key={label} className={index === step ? "is-current" : index < step ? "is-complete" : ""} onClick={() => {
              if (index < step) {
                suppressAutoAdvanceStageRef.current = null;
                setStep(index);
                setEditedStage(null);
                setError("");
              }
            }}>
              <span>{index + 1}</span>{label}
            </button>
          ))}
        </nav>
        <form ref={formRef} className={`property-onboarding-form${isAssignmentDrawer ? " tenant-lease-assignment-form" : ""}`} onSubmit={sendLease}>
          {(step === agreementStep || step === reviewStep) && (
            <div className="lease-wizard-pinned-tenant">
              <span className="lease-wizard-tenant-icon"><UserRound size={17} aria-hidden="true" /></span>
              <div>
                <small>TENANT</small>
                <strong>{values.legalName || "Tenant details pending"}</strong>
                <span>{values.email || values.phone || "Contact details not added"}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setStep(tenantStep);
                  setError("");
                  setEditedStage(null);
                  setAutoAdvanceToast("");
                }}
              >
                Edit tenant
              </button>
            </div>
          )}
          <div className="property-onboarding-content">
            {!fixedUnitId && !isExistingTenancy && !isStandaloneHouse && step === 0 && (
              <>
                <h3>Choose a rental space</h3>
                {standalone ? (
                  <div className="property-onboarding-standalone">
                    <Building2 size={18} />
                    <span><strong>Entire property</strong><small>This property has no separate units. The tenancy will be linked directly to the property.</small></span>
                  </div>
                ) : (
                  <label className="landlord-field">
                    <span>Available unit <i aria-hidden="true">*</i></span>
                    <select
                      required
                      value={values.unitId}
                      onChange={(event) => {
                        const unit = availableUnits.find((item) => stringValue(item.id, "") === event.target.value);
                        invalidatePreview();
                        setValues((current) => ({
                          ...current,
                          unitId: event.target.value,
                          rentAmount: unit ? String(unit.rentAmount ?? "") : current.rentAmount,
                          depositAmount: unit ? String(unit.depositAmount ?? "") : current.depositAmount,
                        }));
                        setError("");
                      }}
                    >
                      <option value="">Select a vacant unit</option>
                      {availableUnits.map((unit) => (
                        <option key={stringValue(unit.id)} value={stringValue(unit.id)}>
                          Unit {stringValue(unit.unitNumber)} · {stringValue(unit.floor, "Floor not set")} · Vacant
                        </option>
                      ))}
                    </select>
                    {!availableUnits.length && <small>No vacant units are available. Mark a unit as available before registering a tenant.</small>}
                  </label>
                )}
              </>
            )}
            {step === tenantStep && (
              <>
                <h3>Tenant information</h3>
                <div className="property-onboarding-fields">
                  <label className="landlord-field"><span>Full name <i aria-hidden="true">*</i></span><input required value={values.legalName} onChange={(event) => update("legalName", event.target.value)} /></label>
                  <label className="landlord-field"><span>Email <i aria-hidden="true">*</i></span><input required type="email" value={values.email} onChange={(event) => update("email", event.target.value)} /></label>
                  <label className="landlord-field"><span>Phone <i aria-hidden="true">*</i></span><input required value={values.phone} onChange={(event) => update("phone", event.target.value)} /></label>
                  <label className="landlord-field"><span>ID or passport number <i aria-hidden="true">*</i></span><input required minLength={2} maxLength={180} value={values.tenantId} onChange={(event) => update("tenantId", event.target.value)} /></label>
                  <label className="landlord-field"><span>Place of issue <i aria-hidden="true">*</i></span><input required minLength={2} maxLength={120} placeholder="e.g. Kigali, Rwanda" value={values.tenantIdPlace} onChange={(event) => update("tenantIdPlace", event.target.value)} /></label>
                  <label className="landlord-field"><span>Move-in date <i aria-hidden="true">*</i></span><input required type="date" readOnly={isExistingTenancy} value={values.moveInDate} onChange={(event) => update("moveInDate", event.target.value)} /></label>
                  <label className="landlord-field"><span>Emergency contact</span><input value={values.emergencyContactName} onChange={(event) => update("emergencyContactName", event.target.value)} /></label>
                  <label className="landlord-field"><span>Emergency contact phone</span><input value={values.emergencyContactPhone} onChange={(event) => update("emergencyContactPhone", event.target.value)} /></label>
                </div>
              </>
            )}
            {step === agreementStep && (
              <div className="lease-guided-layout">
                <div className="lease-guided-main">
                  <div className="lease-wizard-stepper">
                    <div className="lease-wizard-stepper-pills" role="tablist" aria-label="Lease agreement sections">
                      {leaseWizardStageLabels.map((label, index) => (
                        <button
                          key={label}
                          id={`lease-wizard-tab-${index}`}
                          type="button"
                          role="tab"
                          aria-selected={agreementStage === index}
                          aria-controls="lease-wizard-active-stage"
                          className={agreementStage === index ? "is-current" : agreementStage > index ? "is-complete" : ""}
                          onClick={() => {
                            suppressAutoAdvanceStageRef.current = null;
                            setAgreementStage(index);
                            setEditedStage(null);
                            setAutoAdvanceToast("");
                            setError("");
                          }}
                        >
                          <span>{agreementStage > index ? <Check size={13} aria-hidden="true" /> : index + 1}</span>
                          {label}
                        </button>
                      ))}
                    </div>
                    <label className="lease-wizard-auto-advance">
                      <input
                        type="checkbox"
                        checked={autoAdvance}
                        onChange={(event) => setAutoAdvance(event.target.checked)}
                      />
                      <span>Auto-advance when complete</span>
                    </label>
                  </div>
                  <section
                    className="lease-guided-stage bg-white border border-slate-200 rounded-2xl p-6 shadow-2xs"
                    id="lease-wizard-active-stage"
                    role="tabpanel"
                    aria-labelledby={`lease-wizard-tab-${agreementStage}`}
                    onFocusCapture={() => {
                      if (suppressAutoAdvanceStageRef.current === agreementStage) return;
                      if (!getLeaseWizardStageIssues(agreementStage, values, agreementValues, currency, managementMode).length) {
                        suppressAutoAdvanceStageRef.current = agreementStage;
                        setEditedStage(null);
                      }
                    }}
                  >
                    <div className="lease-guided-stage-heading">
                      <div>
                        <span>SECTION {agreementStage + 1} OF 4</span>
                        <h3>{leaseWizardStageLabels[agreementStage]}</h3>
                      </div>
                      {agreementStage === 0 && (
                        <button
                          type="button"
                          className="lease-wizard-section-profile-button"
                          onClick={applySavedLandlordProfile}
                          disabled={profileLoading || !hasSavedLandlordProfile}
                        >
                          <UserRound size={14} aria-hidden="true" />
                          Fill Saved Landlord Profile
                        </button>
                      )}
                    </div>
                    {agreementStage === 0 && (
                      <>
                        {profileError && <p className="lease-profile-message" role="status">{profileError}</p>}
                        <LeaseAgreementFields
                          values={agreementValues}
                          onChange={updateAgreement}
                          stage={0}
                          managementMode={managementMode}
                        />
                      </>
                    )}
                    {agreementStage === 1 && (
                      <div className="lease-section2-cards">
                        <section className="lease-section2-card lease-period-card">
                          <div className="lease-section2-card-heading">
                            <CalendarDays size={18} aria-hidden="true" />
                            <h4>Lease period</h4>
                          </div>
                          <div className="lease-period-fields">
                            <label className="landlord-field">
                              <span>Lease start <i aria-hidden="true">*</i></span>
                              <input required type="date" value={values.startDate} onChange={(event) => update("startDate", event.target.value)} />
                            </label>
                            <label className="landlord-field">
                              <span>Lease end <i aria-hidden="true">*</i></span>
                              <input required type="date" value={values.endDate} onChange={(event) => update("endDate", event.target.value)} />
                            </label>
                          </div>
                          <div className="lease-duration-chips" aria-label="Quick lease duration">
                            {[["6 Months", 6], ["1 Year", 12], ["2 Years", 24]].map(([label, months]) => (
                              <button
                                type="button"
                                key={label}
                                className={activeLeaseDuration === Number(months) ? "is-active" : ""}
                                aria-pressed={activeLeaseDuration === Number(months)}
                                onClick={() => setLeaseDuration(Number(months))}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </section>

                        <section className="lease-section2-card lease-rent-schedule-card">
                          <div className="lease-section2-card-heading lease-rent-heading">
                            <div>
                              <Banknote size={18} aria-hidden="true" />
                              <h4>Rent schedule &amp; banking details</h4>
                            </div>
                            <label className="landlord-field lease-currency-field">
                              <span>Currency <i aria-hidden="true">*</i></span>
                              <select required value={agreementValues.currency} onChange={(event) => updateAgreement("currency", event.target.value)}>
                                <option value="RWF">RWF — Rwandan Franc</option>
                                <option value="USD">USD — US Dollar</option>
                                <option value="KES">KES — Kenyan Shilling</option>
                                <option value="UGX">UGX — Ugandan Shilling</option>
                                <option value="EUR">EUR — Euro</option>
                              </select>
                            </label>
                          </div>
                          <div className="lease-rent-fields">
                            <label className="landlord-field">
                              <span>Monthly rent <i aria-hidden="true">*</i></span>
                              <input required min="0" step={agreementValues.currency === "RWF" ? "1" : "0.01"} type="number" value={values.rentAmount} onChange={(event) => update("rentAmount", event.target.value)} />
                            </label>
                            <label className="landlord-field">
                              <span>Payment frequency <i aria-hidden="true">*</i></span>
                              <select required value={values.paymentFrequency} onChange={(event) => update("paymentFrequency", event.target.value)}>
                                <option value="MONTHLY">Monthly</option>
                                <option value="QUARTERLY">Quarterly</option>
                                <option value="SEMI_ANNUALLY">Semi-annually</option>
                                <option value="ANNUALLY">Annually</option>
                              </select>
                            </label>
                            <label className="landlord-field">
                              <span>Rent due day</span>
                              <input value={values.dueDay} readOnly />
                            </label>
                          </div>

                          <div className="lease-advance-rent">
                            <label className="lease-advance-toggle">
                              <input
                                type="checkbox"
                                checked={agreementValues.advancePaid === "true"}
                                onChange={(event) => {
                                  updateAgreement("advancePaid", String(event.target.checked));
                                  if (event.target.checked && !agreementValues.advanceAmount) {
                                    setAdvanceRentMonths(1);
                                  }
                                }}
                              />
                              <span>Tenant paying advance rent?</span>
                            </label>
                            {agreementValues.advancePaid === "true" && (
                              <>
                                <div className="lease-advance-presets" aria-label="Advance rent presets">
                                  {[1, 2, 3, 6].map((months) => (
                                    <button
                                      type="button"
                                      key={months}
                                      className={advanceRentMinor !== null && monthlyRentMinor !== null && advanceRentMinor === monthlyRentMinor * BigInt(months) ? "is-active" : ""}
                                      aria-pressed={advanceRentMinor !== null && monthlyRentMinor !== null && advanceRentMinor === monthlyRentMinor * BigInt(months)}
                                      onClick={() => setAdvanceRentMonths(months)}
                                    >
                                      {months} {months === 1 ? "month" : "months"}
                                    </button>
                                  ))}
                                </div>
                                <div className="lease-advance-summary">
                                  <label className="landlord-field">
                                    <span>Advance rent amount ({agreementValues.currency}) <i aria-hidden="true">*</i></span>
                                    <input required min="0.01" step={agreementValues.currency === "RWF" ? "1" : "0.01"} type="number" value={agreementValues.advanceAmount} onChange={(event) => updateAgreement("advanceAmount", event.target.value)} />
                                  </label>
                                  <label className="landlord-field">
                                    <span>Months covered</span>
                                    <input value={advanceMonthsCovered} readOnly />
                                  </label>
                                </div>
                              </>
                            )}
                          </div>

                          <div className="lease-banking-heading">
                            <Landmark size={16} aria-hidden="true" />
                            <h5>Banking &amp; transfer details</h5>
                          </div>
                          <div className="lease-banking-fields">
                            <label className="landlord-field">
                              <span>Payment method / Bank name <i aria-hidden="true">*</i></span>
                              <input required value={agreementValues.paymentBankName} placeholder="e.g. Bank of Kigali" onChange={(event) => updateAgreement("paymentBankName", event.target.value)} />
                            </label>
                            <label className="landlord-field">
                              <span>Account number / MoMo <i aria-hidden="true">*</i></span>
                              <input required value={agreementValues.paymentAccount} placeholder="Bank or mobile money account" onChange={(event) => updateAgreement("paymentAccount", event.target.value)} />
                            </label>
                            <label className="landlord-field">
                              <span>Account owner <i aria-hidden="true">*</i></span>
                              <input required value={agreementValues.paymentAccountOwner} placeholder="Name on the account" onChange={(event) => updateAgreement("paymentAccountOwner", event.target.value)} />
                            </label>
                            <label className="landlord-field">
                              <span>Payment reference <i aria-hidden="true">*</i></span>
                              <input required value={agreementValues.paymentReference} placeholder="Unit or house name" onChange={(event) => updateAgreement("paymentReference", event.target.value)} />
                            </label>
                          </div>
                        </section>

                        <section className="lease-section2-card lease-security-deposit-card">
                          <div className="lease-section2-card-heading">
                            <ShieldCheck size={18} aria-hidden="true" />
                            <h4>Security deposit</h4>
                          </div>
                          <div className="lease-deposit-fields">
                            <label className="landlord-field">
                              <span>Deposit amount ({agreementValues.currency}) <i aria-hidden="true">*</i></span>
                              <div className="lease-deposit-shortcut">
                                <input required min="0" step={agreementValues.currency === "RWF" ? "1" : "0.01"} type="number" value={values.depositAmount} onChange={(event) => update("depositAmount", event.target.value)} />
                                <button type="button" onClick={() => update("depositAmount", values.rentAmount)}>1 month</button>
                              </div>
                            </label>
                            <label className="landlord-field">
                              <span>Return deadline (days) <i aria-hidden="true">*</i></span>
                              <input required min="1" max="365" type="number" value={agreementValues.depositReturnDays} onChange={(event) => updateAgreement("depositReturnDays", event.target.value)} />
                            </label>
                          </div>
                          <div className="lease-payment-breakdown" aria-label="Payment breakdown">
                            <div>
                              <span>{agreementValues.advancePaid === "true" ? `Advance rent (${advanceMonthsCovered})` : "Monthly rent"}</span>
                              <strong>{breakdownRentMinor === null ? "—" : formatAmount(breakdownRentAmount, agreementValues.currency || currency)}</strong>
                            </div>
                            <div><span>Security deposit</span><strong>{breakdownDepositMinor === null ? "—" : formatAmount(values.depositAmount, agreementValues.currency || currency)}</strong></div>
                            <div className="is-total">
                              <span>Total due</span>
                              <strong>{breakdownTotal === null ? "—" : formatAmount(breakdownTotal, agreementValues.currency || currency)}</strong>
                            </div>
                          </div>
                        </section>
                      </div>
                    )}
                    {agreementStage === 2 && (
                      <LeaseAgreementFields values={agreementValues} onChange={updateAgreement} stage={2} />
                    )}
                    {agreementStage === 3 && (
                      <LeaseAgreementFields
                        values={agreementValues}
                        onChange={updateAgreement}
                        stage={3}
                        beforeContent={
                          <div className="lease-clause-chips" aria-label="Add standard clauses">
                          {[
                            ["Clean Move-In Condition", "Clean move-in condition: The property must be handed over clean and in the recorded move-in condition."],
                            ["Tenant-Caused Damage Clause", "Tenant-caused damage: The Tenant is responsible for damage beyond normal wear and tear."],
                            ["Key Handover", "Key handover: All keys and access devices must be returned at the end of the tenancy."],
                          ].map(([label, clause]) => {
                            const alreadyAdded = agreementValues.specialConditions.includes(clause);
                            return (
                              <button
                                type="button"
                                key={label}
                                disabled={alreadyAdded}
                                onClick={() => updateAgreement("specialConditions", `${agreementValues.specialConditions.trim()}${agreementValues.specialConditions.trim() ? "\n\n" : ""}${clause}`)}
                              >
                                {alreadyAdded ? <Check size={13} aria-hidden="true" /> : <Plus size={13} aria-hidden="true" />}
                                {alreadyAdded ? `${label} added` : `+ ${label}`}
                              </button>
                            );
                          })}
                          </div>
                        }
                      />
                    )}
                    {autoAdvanceToast && <p className="lease-wizard-toast" role="status"><Check size={14} aria-hidden="true" />{autoAdvanceToast}</p>}
                  </section>
                </div>
              </div>
            )}
            {step === reviewStep && (
              <div className="property-onboarding-review lease-document-review">
                {previewDocument ? (
                    <LeaseAgreementDocumentReader
                      document={previewDocument}
                      fileName={pdfFileName}
                      onReady={setPreviewReady}
                      onEdit={() => {
                        setAgreementStage(0);
                        setStep(agreementStep);
                      }}
                    />
                ) : (
                  <div className="lease-agreement-empty-state" role="status" aria-live="polite">
                    <span className="lease-agreement-empty-state-icon" aria-hidden="true">
                      {previewing
                        ? <LoaderCircle className="landlord-spinner" size={22} />
                        : <FileText size={22} />}
                    </span>
                    <strong>
                      {previewing ? "Generating lease preview…" : "Preview your lease agreement"}
                    </strong>
                    <p>
                      {previewing
                        ? "Preparing the full document for review."
                        : "Generate a preview to review the complete lease before sending it to the tenant."}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
          {error && <p className="property-onboarding-error" role="alert">{error}</p>}
          {draftError && <p className="property-onboarding-error lease-wizard-draft-error" role="alert">{draftError}</p>}
          {autoAdvanceToast && step !== agreementStep && <p className="lease-wizard-toast lease-wizard-toast-global" role="status"><Check size={14} aria-hidden="true" />{autoAdvanceToast}</p>}
          <footer className="landlord-form-actions">
            <span className="lease-wizard-footer-status">
              <span>
                {step === agreementStep
                  ? `Editing Section ${agreementStage + 1} of 4 · ${leaseWizardStageLabels[agreementStage]}`
                  : step === reviewStep
                    ? "Reviewing full written lease agreement"
                    : `Step ${step + 1} of ${steps.length} · ${steps[step] ?? "Lease setup"}`}
              </span>
              <span
                className={`lease-wizard-draft-status${!isOnline ? " is-offline" : ""}${draftError ? " has-error" : ""}`}
                role="status"
                aria-live="polite"
              >
                {draftError || (!isOnline ? `Offline · ${draftStatus.toLowerCase()}` : draftStatus)}
              </span>
              {draftRestoreError && (
                <button className="lease-wizard-start-draft" type="button" onClick={startNewDraft}>
                  Start a new draft
                </button>
              )}
            </span>
            <button
              className="dashboard-secondary-button"
              type="button"
              onClick={() => {
                if (step === agreementStep && agreementStage > 0) {
                  setAgreementStage((current) => current - 1);
                  setEditedStage(null);
                  setError("");
                  return;
                }
                if (step) {
                  setStep((current) => current - 1);
                  setEditedStage(null);
                  setError("");
                  return;
                }
                closeAndSaveDraft();
              }}
              disabled={saving}
            >
              {step === agreementStep && agreementStage > 0
                ? "Previous"
                : step
                  ? "Back"
                  : "Save draft & close"}
            </button>
            {step < reviewStep ? (
              <button className="dashboard-primary-button" type="button" onClick={continueToNextStep}>
                {step === agreementStep
                  ? agreementStage === leaseWizardStageLabels.length - 1 ? "Open lease PDF" : "Next section"
                  : "Continue"}
              </button>
            ) : (
              <>
                <button className="dashboard-secondary-button" type="button" onClick={() => void generatePreview()} disabled={saving || previewing}>
                  {previewing ? <LoaderCircle className="landlord-spinner" size={15} /> : <FileText size={15} />}
                  {previewing ? "Generating preview…" : previewDocument ? "Regenerate preview" : "Generate preview"}
                </button>
                <button className="dashboard-primary-button" type="submit" disabled={saving || previewing || !previewDocument || !previewReady}>
                  {saving ? <LoaderCircle className="landlord-spinner" size={15} /> : <Send size={15} />}
                  {saving
                    ? "Sending lease…"
                    : "Send lease for tenant review"}
                </button>
              </>
            )}
          </footer>
        </form>
      </section>
    </div>
  );
}

type PropertySetupUnit = {
  unitNumber: string;
  floor: string;
  rentAmount: string;
  depositAmount: string;
  bedrooms: string;
  bathrooms: string;
  sizeSqm: string;
};

const propertyLocationSuggestions = [
  "Bumbogo, Gasabo, Kigali, Rwanda",
  "Gatsata, Gasabo, Kigali, Rwanda",
  "Jabana, Gasabo, Kigali, Rwanda",
  "Jali, Gasabo, Kigali, Rwanda",
  "Gikomero, Gasabo, Kigali, Rwanda",
  "Gisozi, Gasabo, Kigali, Rwanda",
  "Kacyiru, Gasabo, Kigali, Rwanda",
  "Kimihurura, Gasabo, Kigali, Rwanda",
  "Kimironko, Gasabo, Kigali, Rwanda",
  "Kinyinya, Gasabo, Kigali, Rwanda",
  "Ndera, Gasabo, Kigali, Rwanda",
  "Nduba, Gasabo, Kigali, Rwanda",
  "Remera, Gasabo, Kigali, Rwanda",
  "Rusororo, Gasabo, Kigali, Rwanda",
  "Rutunga, Gasabo, Kigali, Rwanda",
  "Gahanga, Kicukiro, Kigali, Rwanda",
  "Gatenga, Kicukiro, Kigali, Rwanda",
  "Gikondo, Kicukiro, Kigali, Rwanda",
  "Kagarama, Kicukiro, Kigali, Rwanda",
  "Kanombe, Kicukiro, Kigali, Rwanda",
  "Kicukiro, Kigali, Rwanda",
  "Kigarama, Kicukiro, Kigali, Rwanda",
  "Masaka, Kicukiro, Kigali, Rwanda",
  "Niboye, Kicukiro, Kigali, Rwanda",
  "Nyarugunga, Kicukiro, Kigali, Rwanda",
  "Gitega, Nyarugenge, Kigali, Rwanda",
  "Kanyinya, Nyarugenge, Kigali, Rwanda",
  "Kigali, Nyarugenge, Kigali, Rwanda",
  "Kimisagara, Nyarugenge, Kigali, Rwanda",
  "Mageragere, Nyarugenge, Kigali, Rwanda",
  "Muhima, Nyarugenge, Kigali, Rwanda",
  "Nyakabanda, Nyarugenge, Kigali, Rwanda",
  "Nyamirambo, Nyarugenge, Kigali, Rwanda",
  "Nyarugenge, Kigali, Rwanda",
  "Rwezamenyo, Nyarugenge, Kigali, Rwanda",
  "Huye, Rwanda",
  "Karongi, Rwanda",
  "Kayonza, Rwanda",
  "Musanze, Rwanda",
  "Muhanga, Rwanda",
  "Nyagatare, Rwanda",
  "Nyamagabe, Rwanda",
  "Nyanza, Rwanda",
  "Rubavu, Rwanda",
  "Rusizi, Rwanda",
  "Rwamagana, Rwanda",
] as const;

function PropertySetupDrawer({
  organisationId,
  currency,
  onClose,
  onComplete,
}: {
  organisationId: string;
  currency: string;
  onClose: () => void;
  onComplete: (result: { property: ValueRecord; units: ValueRecord[] }) => void;
}) {
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [assignTenant, setAssignTenant] = useState(false);
  const [descriptionOpen, setDescriptionOpen] = useState(false);
  const [locationSuggestionsOpen, setLocationSuggestionsOpen] = useState(false);
  const [activeLocationSuggestion, setActiveLocationSuggestion] = useState(-1);
  const [property, setProperty] = useState({
    name: "",
    type: "HOUSE",
    address: "",
    description: "",
    status: "ACTIVE",
  });
  const isSingleUnitProperty = property.type === "HOUSE";
  const [unitDefaults, setUnitDefaults] = useState({ rentAmount: "", depositAmount: "" });
  const [unitRows, setUnitRows] = useState<PropertySetupUnit[]>([
    {
      unitNumber: "Main Residence",
      floor: "",
      rentAmount: "",
      depositAmount: "",
      bedrooms: "",
      bathrooms: "",
      sizeSqm: "",
    },
  ]);
  const visibleUnitRows = isSingleUnitProperty
    ? [{
        ...(unitRows[0] ?? {
          unitNumber: "Main Residence",
          floor: "",
          rentAmount: "",
          depositAmount: "",
          bedrooms: "",
          bathrooms: "",
          sizeSqm: "",
        }),
        unitNumber: "Main Residence",
      }]
    : unitRows.map((unit, index) =>
        index === 0 && unit.unitNumber === "Main Residence"
          ? { ...unit, unitNumber: "Unit A1" }
          : unit,
      );
  const steps = ["Property basics", "Rental spaces", "Tenant setup"];
  const amountStep = currency === "RWF" ? "1" : "0.01";
  const filteredLocationSuggestions = propertyLocationSuggestions
    .filter((location) =>
      !property.address.trim() ||
      location.toLowerCase().includes(property.address.trim().toLowerCase()),
    )
    .slice(0, 8);

  function chooseLocation(location: string) {
    setProperty((current) => ({ ...current, address: location }));
    setLocationSuggestionsOpen(false);
    setActiveLocationSuggestion(-1);
  }

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !saving) onClose();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose, saving]);

  function updateUnit(index: number, field: keyof PropertySetupUnit, value: string) {
    setUnitRows((current) => current.map((unit, rowIndex) =>
      rowIndex === index ? { ...unit, [field]: value } : unit,
    ));
  }

  function addUnit() {
    setUnitRows((current) => {
      const usedNumbers = new Set(current.map((unit, index) =>
        index === 0 && unit.unitNumber === "Main Residence" ? "Unit A1" : unit.unitNumber,
      ));
      let nextNumber = 1;
      while (usedNumbers.has(`Unit A${nextNumber}`)) nextNumber += 1;
      return [...current, {
        unitNumber: `Unit A${nextNumber}`,
        floor: "",
        rentAmount: unitDefaults.rentAmount,
        depositAmount: unitDefaults.depositAmount,
        bedrooms: "",
        bathrooms: "",
        sizeSqm: "",
      }];
    });
  }

  function continueToNextStep() {
    if (step === 0 && (property.name.trim().length < 2 || !property.type || property.address.trim().length < 4)) {
      setError("Enter a property name, type and location.");
      return;
    }
    if (step === 0 && isSingleUnitProperty) {
      if (visibleUnitRows.some((unit) =>
        !unit.bedrooms.trim() || !unit.bathrooms.trim() || !unit.sizeSqm.trim(),
      )) {
        setError("Enter the number of bedrooms, bathrooms, and the house size.");
        return;
      }
      if (visibleUnitRows.some((unit) =>
        !/^\d+$/.test(unit.bedrooms) ||
        Number(unit.bedrooms) > 100 ||
        !/^\d+$/.test(unit.bathrooms) ||
        Number(unit.bathrooms) > 100 ||
        !/^\d{1,8}(\.\d{1,2})?$/.test(unit.sizeSqm) ||
        Number(unit.sizeSqm) <= 0,
      )) {
        setError("Bedrooms and bathrooms must be whole numbers from 0 to 100, and size must be a positive number with up to two decimals.");
        return;
      }
    }
    if (step === 1) {
      if (visibleUnitRows.some((unit) => !unit.unitNumber.trim() || !unit.rentAmount || !unit.depositAmount)) {
        setError("Give each rental space a name, monthly rent and security deposit.");
        return;
      }
      if (visibleUnitRows.some((unit) => Number(unit.rentAmount) <= 0 || Number(unit.depositAmount) < 0)) {
        setError("Rent must be greater than zero and the security deposit cannot be negative.");
        return;
      }
      if (
        currency === "RWF" &&
        visibleUnitRows.some((unit) => !/^\d+$/.test(unit.rentAmount) || !/^\d+$/.test(unit.depositAmount))
      ) {
        setError("RWF rent and security deposits must be entered as whole francs.");
        return;
      }
    }
    setError("");
    setStep((current) => Math.min(2, current + 1));
  }

  async function createProperty(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step < 2) {
      continueToNextStep();
      return;
    }
    setError("");
    setSaving(true);
    try {
      const result = await apiRequest<{ property: ValueRecord; units: ValueRecord[] }>(
        `/organisations/${organisationId}/landlord/properties`,
        {
          method: "POST",
          body: JSON.stringify({
            ...property,
            name: property.name.trim(),
            address: property.address.trim(),
            description: property.description.trim() || undefined,
            status: property.status,
            units: visibleUnitRows.map((unit) => ({
              unitNumber: unit.unitNumber.trim(),
              rentAmount: unit.rentAmount.trim(),
              depositAmount: unit.depositAmount.trim(),
              ...(unit.floor.trim() ? { floor: unit.floor.trim() } : {}),
              ...(unit.bedrooms.trim()
                ? { bedrooms: Number(unit.bedrooms) }
                : {}),
              ...(unit.bathrooms.trim()
                ? { bathrooms: Number(unit.bathrooms) }
                : {}),
              ...(unit.sizeSqm.trim() ? { sizeSqm: unit.sizeSqm.trim() } : {}),
            })),
          }),
        },
      );
      onComplete(result);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The property could not be created.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="landlord-form-modal-backdrop property-create-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <section
        className="landlord-form-modal property-setup-drawer property-create-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="property-setup-title"
      >
        <header className="landlord-form-modal-header">
          <div>
            <h2 id="property-setup-title">Add a property</h2>
            <p>Add the property details, then manage rental spaces from its workspace.</p>
          </div>
          <button type="button" className="landlord-form-modal-close" aria-label="Close property setup" onClick={onClose} disabled={saving}><X size={19} /></button>
        </header>
        <form className="property-setup-form" onSubmit={createProperty}>
          <div className="property-setup-content">
            {step === 0 && (
              <>
                <h3>Property basics</h3>
                <div className="property-onboarding-fields property-setup-property-fields">
                  <label className="landlord-field is-wide">
                    <span>Property name <i aria-hidden="true">*</i></span>
                    <input
                      required
                      minLength={2}
                      maxLength={180}
                      placeholder="e.g., Kigali Heights Annex"
                      value={property.name}
                      onChange={(event) => setProperty((current) => ({ ...current, name: event.target.value }))}
                    />
                  </label>
                  <div className="landlord-field">
                    <span id="property-location-label">Sector / location <i aria-hidden="true">*</i></span>
                    <div
                      className="property-location-autocomplete"
                      onBlur={(event) => {
                        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
                          setLocationSuggestionsOpen(false);
                          setActiveLocationSuggestion(-1);
                        }
                      }}
                    >
                      <input
                        id="property-location"
                        required
                        minLength={4}
                        maxLength={500}
                        role="combobox"
                        aria-labelledby="property-location-label"
                        aria-autocomplete="list"
                        aria-haspopup="listbox"
                        aria-expanded={locationSuggestionsOpen && filteredLocationSuggestions.length > 0}
                        aria-controls="property-location-suggestions"
                        aria-activedescendant={activeLocationSuggestion >= 0
                          ? `property-location-option-${activeLocationSuggestion}`
                          : undefined}
                        placeholder="e.g., Kimihurura, Gasabo"
                        value={property.address}
                        onFocus={() => {
                          setLocationSuggestionsOpen(true);
                          setActiveLocationSuggestion(-1);
                        }}
                        onChange={(event) => {
                          setProperty((current) => ({ ...current, address: event.target.value }));
                          setLocationSuggestionsOpen(true);
                          setActiveLocationSuggestion(-1);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Escape") {
                            setLocationSuggestionsOpen(false);
                            setActiveLocationSuggestion(-1);
                          } else if (event.key === "ArrowDown" && filteredLocationSuggestions.length > 0) {
                            event.preventDefault();
                            setLocationSuggestionsOpen(true);
                            setActiveLocationSuggestion((current) =>
                              current < 0 ? 0 : Math.min(current + 1, filteredLocationSuggestions.length - 1),
                            );
                          } else if (event.key === "ArrowUp" && filteredLocationSuggestions.length > 0) {
                            event.preventDefault();
                            setActiveLocationSuggestion((current) =>
                              current <= 0 ? filteredLocationSuggestions.length - 1 : current - 1,
                            );
                          } else if (event.key === "Enter") {
                            event.preventDefault();
                            if (locationSuggestionsOpen && activeLocationSuggestion >= 0) {
                              chooseLocation(filteredLocationSuggestions[activeLocationSuggestion]);
                            }
                          }
                        }}
                      />
                      {locationSuggestionsOpen && filteredLocationSuggestions.length > 0 && (
                        <div
                          id="property-location-suggestions"
                          className="property-location-suggestions"
                          role="listbox"
                          aria-label="Suggested locations"
                        >
                          {filteredLocationSuggestions.map((location, index) => (
                            <button
                              id={`property-location-option-${index}`}
                              type="button"
                              key={location}
                              role="option"
                              aria-selected={activeLocationSuggestion === index}
                              className={activeLocationSuggestion === index ? "is-active" : ""}
                              onMouseDown={(event) => event.preventDefault()}
                              onMouseEnter={() => setActiveLocationSuggestion(index)}
                              onClick={() => chooseLocation(location)}
                            >
                              {location}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                  <label className="landlord-field">
                    <span>Property type <i aria-hidden="true">*</i></span>
                    <select
                      value={property.type}
                      onChange={(event) => {
                        const type = event.target.value;
                        setProperty((current) => ({ ...current, type }));
                        if (type !== "HOUSE") {
                          setUnitRows((current) => current.map((unit) => ({
                            ...unit,
                            bedrooms: "",
                            bathrooms: "",
                            sizeSqm: "",
                          })));
                        }
                      }}
                    >
                      <option value="APARTMENT_BUILDING">Apartment building</option>
                      <option value="HOUSE">House</option>
                      <option value="COMMERCIAL">Commercial</option>
                      <option value="MIXED_USE">Mixed use</option>
                      <option value="OTHER">Other</option>
                    </select>
                  </label>
                  {isSingleUnitProperty && (
                    <fieldset className="property-setup-unit is-single-unit property-setup-house-details">
                      <legend>House details</legend>
                      <p className="property-setup-intro">
                        Add the house layout now. Rent and deposit are entered on the next step.
                      </p>
                      <div className="property-onboarding-fields">
                        <label className="landlord-field">
                          <span>Bedrooms <i aria-hidden="true">*</i></span>
                          <input
                            required
                            min="0"
                            max="100"
                            step="1"
                            type="number"
                            value={visibleUnitRows[0]?.bedrooms ?? ""}
                            onChange={(event) => updateUnit(0, "bedrooms", event.target.value)}
                          />
                        </label>
                        <label className="landlord-field">
                          <span>Bathrooms <i aria-hidden="true">*</i></span>
                          <input
                            required
                            min="0"
                            max="100"
                            step="1"
                            type="number"
                            value={visibleUnitRows[0]?.bathrooms ?? ""}
                            onChange={(event) => updateUnit(0, "bathrooms", event.target.value)}
                          />
                        </label>
                        <label className="landlord-field">
                          <span>Size (m²) <i aria-hidden="true">*</i></span>
                          <input
                            required
                            min="0.01"
                            max="99999999.99"
                            step="0.01"
                            type="number"
                            value={visibleUnitRows[0]?.sizeSqm ?? ""}
                            onChange={(event) => updateUnit(0, "sizeSqm", event.target.value)}
                          />
                        </label>
                      </div>
                    </fieldset>
                  )}
                  <label className="landlord-field property-setup-status-field">
                    <span>Status</span>
                    <select
                      value={property.status}
                      onChange={(event) => setProperty((current) => ({ ...current, status: event.target.value }))}
                    >
                      <option value="ACTIVE">Active</option>
                      <option value="INACTIVE">Inactive</option>
                      <option value="ARCHIVED">Archived</option>
                    </select>
                  </label>
                </div>
                <div className="property-setup-description">
                  <button
                    className="property-setup-description-toggle"
                    type="button"
                    aria-expanded={descriptionOpen}
                    aria-controls={descriptionOpen ? "property-description-field" : undefined}
                    onClick={() => setDescriptionOpen((open) => !open)}
                  >
                    {descriptionOpen ? "− Hide Description" : "+ Add Description"}
                  </button>
                  {descriptionOpen && (
                    <label className="landlord-field is-wide" id="property-description-field">
                      <span>Description <small>(Optional)</small></span>
                      <textarea
                        rows={3}
                        maxLength={5000}
                        value={property.description}
                        onChange={(event) => setProperty((current) => ({ ...current, description: event.target.value }))}
                      />
                    </label>
                  )}
                </div>
              </>
            )}
            {step === 1 && (
              <>
                <h3>{isSingleUnitProperty ? "Main Residence" : "Build your rental spaces"}</h3>
                <p className="property-setup-intro">
                  {isSingleUnitProperty
                    ? "House details are ready. Set the rent and deposit for the Main Residence."
                    : "Add and price the units in this property."}
                </p>
                {!isSingleUnitProperty && unitRows.length > 1 && (
                  <div className="property-setup-quick-fill">
                    <label className="landlord-field"><span>Default rent ({currency})</span><input min="0" step={amountStep} type="number" value={unitDefaults.rentAmount} onChange={(event) => setUnitDefaults((current) => ({ ...current, rentAmount: event.target.value }))} /></label>
                    <label className="landlord-field"><span>Default deposit ({currency})</span><input min="0" step={amountStep} type="number" value={unitDefaults.depositAmount} onChange={(event) => setUnitDefaults((current) => ({ ...current, depositAmount: event.target.value }))} /></label>
                    <button type="button" className="dashboard-secondary-button" onClick={() => setUnitRows((current) => current.map((unit) => ({ ...unit, rentAmount: unitDefaults.rentAmount || unit.rentAmount, depositAmount: unitDefaults.depositAmount || unit.depositAmount })))}>Apply defaults to all</button>
                  </div>
                )}
                <div className="property-setup-unit-list">
                  {visibleUnitRows.map((unit, index) => (
                    <fieldset className={`property-setup-unit${isSingleUnitProperty ? " is-single-unit" : " is-multi-unit"}`} key={`setup-unit-${index}`}>
                      <legend>{isSingleUnitProperty ? "Main Residence" : `Rental space ${index + 1}`}</legend>
                      <div className="property-onboarding-fields">
                        {!isSingleUnitProperty && (
                          <>
                            <label className="landlord-field"><span>Unit name <i aria-hidden="true">*</i></span><input required maxLength={80} value={unit.unitNumber} onChange={(event) => updateUnit(index, "unitNumber", event.target.value)} /></label>
                            <label className="landlord-field"><span>Floor</span><input maxLength={40} value={unit.floor} onChange={(event) => updateUnit(index, "floor", event.target.value)} /></label>
                          </>
                        )}
                        <label className="landlord-field"><span>Monthly rent ({currency}) <i aria-hidden="true">*</i></span><input required min="1" step={amountStep} type="number" value={unit.rentAmount} onChange={(event) => updateUnit(index, "rentAmount", event.target.value)} /></label>
                        <label className="landlord-field"><span>Security deposit ({currency}) <i aria-hidden="true">*</i></span><input required min="0" step={amountStep} type="number" value={unit.depositAmount} onChange={(event) => updateUnit(index, "depositAmount", event.target.value)} /></label>
                      </div>
                      {!isSingleUnitProperty && unitRows.length > 1 && <button className="property-setup-remove-unit" type="button" onClick={() => setUnitRows((current) => current.filter((_, rowIndex) => rowIndex !== index))}>Remove unit</button>}
                    </fieldset>
                  ))}
                </div>
                {!isSingleUnitProperty && (
                  <button type="button" className="property-setup-add-unit" onClick={addUnit} disabled={unitRows.length >= 100}>
                    <Plus size={15} /> {unitRows.length >= 100 ? "Maximum units reached" : "Add another unit"}
                  </button>
                )}
              </>
            )}
            {step === 2 && (
              <>
                <h3>Tenant setup</h3>
                <p className="property-setup-intro">You can create vacant rental spaces now, or continue directly into tenant and lease setup for the first space.</p>
                <label className={`property-setup-assign-option${assignTenant ? " is-selected" : ""}`}>
                  <input type="checkbox" checked={assignTenant} onChange={(event) => setAssignTenant(event.target.checked)} />
                  <span><strong>Set up a tenant now</strong><small>After creating the property, continue to the guided tenant, lease and finance workflow. The lease is sent for tenant review; this step does not claim that a payment has been received.</small></span>
                </label>
                <div className="property-onboarding-review">
                  <div><span><strong>Property</strong><small>{property.name} · {property.address}</small></span><button type="button" onClick={() => setStep(0)}>Edit</button></div>
                  <div><span><strong>Rental spaces</strong><small>{visibleUnitRows.length} {visibleUnitRows.length === 1 ? "space" : "spaces"} · {visibleUnitRows.map((unit) => unit.unitNumber).join(", ")}</small></span><button type="button" onClick={() => setStep(1)}>Edit</button></div>
                </div>
              </>
            )}
          </div>
          {error && <p className="property-onboarding-error" role="alert">{error}</p>}
          <footer className="landlord-form-actions">
            <button className="dashboard-secondary-button" type="button" onClick={onClose} disabled={saving}>Cancel</button>
            {step > 0 && (
              <button
                className="dashboard-secondary-button"
                type="button"
                onClick={() => setStep((current) => Math.max(0, current - 1))}
                disabled={saving}
              >
                Back
              </button>
            )}
            {step < 2 ? (
              <button
                className="dashboard-primary-button"
                type="button"
                onClick={continueToNextStep}
                disabled={saving}
              >
                Continue
              </button>
            ) : (
              <button className="dashboard-primary-button" type="submit" disabled={saving}>
                {saving ? <LoaderCircle className="landlord-spinner" size={15} /> : <Check size={15} />}
                {saving ? "Creating…" : "Create property"}
              </button>
            )}
          </footer>
        </form>
      </section>
    </div>
  );
}

function TenantLeaseRequestDialog({
  lease,
  currency,
  onClose,
  onEditLease,
}: {
  lease: ValueRecord;
  currency: string;
  onClose: () => void;
  onEditLease: () => void;
}) {
  const tenantName = stringValue(
    nested(lease, "tenancy", "tenant", "legalName"),
    "Tenant",
  );
  const propertyName = stringValue(
    nested(lease, "tenancy", "unit", "property", "name") ??
      nested(lease, "tenancy", "property", "name"),
    "Property",
  );
  const rentalSpace = stringValue(
    nested(lease, "tenancy", "unit", "unitNumber") ??
      nested(lease, "tenancy", "rentalSpaceLabel"),
    "Entire property",
  );
  const request = stringValue(
    nested(lease, "tenantLeaseOnboarding", "responseNote"),
    "No note was provided by the tenant.",
  );
  const snapshots = nested(lease, "tenantLeaseOnboarding", "snapshots");
  const latestSnapshot = Array.isArray(snapshots) ? record(snapshots[0]) : {};
  const offeredTerms = record(nested(latestSnapshot, "agreement", "lease"));
  const offerValue = (key: string, fallback: unknown) =>
    offeredTerms[key] ?? fallback;
  const rentAmount = offerValue("rentAmount", lease.rentAmount);
  const depositAmount = offerValue(
    "depositAmount",
    nested(lease, "tenancy", "deposit", "requiredAmount"),
  );
  const startDate = offerValue("startDate", lease.startDate);
  const endDate = offerValue("endDate", lease.endDate);
  const dueDay = leaseActivationDay(startDate);
  const paymentFrequency = stringValue(
    offerValue("paymentFrequency", lease.paymentFrequency),
    "Monthly",
  ).replaceAll("_", " ");

  return (
    <div
      className="landlord-form-modal-backdrop property-setup-backdrop tenant-lease-request-backdrop lease-review-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="landlord-form-modal property-setup-drawer property-action-drawer unit-manage-drawer tenant-lease-request-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tenant-lease-request-title"
      >
        <header className="unit-manage-header tenant-lease-request-header">
          <div className="unit-manage-heading">
            <h2 id="tenant-lease-request-title">Tenant change request</h2>
            <p>{tenantName} · {propertyName} · {rentalSpace}</p>
          </div>
          <button
            type="button"
            className="unit-manage-close"
            aria-label="Close change request"
            onClick={onClose}
          >
            <X size={19} />
          </button>
        </header>
        <div className="property-action-manager unit-management-layout tenant-lease-request-layout">
          <div className="property-action-manager-content tenant-lease-request-content">
            <section className="unit-overview-card">
              <h3>What the tenant asked to change</h3>
              <p className="tenant-lease-request-note">{request}</p>
            </section>
            <section className="unit-overview-card tenant-lease-request-terms">
              <h3>Lease offer details</h3>
              <dl>
                <div>
                  <dt>Lease period</dt>
                  <dd>{dateLabel(startDate)} – {dateLabel(endDate)}</dd>
                </div>
                <div>
                  <dt>Monthly rent</dt>
                  <dd>{formatAmount(rentAmount, currency)}</dd>
                </div>
                <div>
                  <dt>Security deposit</dt>
                  <dd>{formatAmount(depositAmount, currency)}</dd>
                </div>
                <div>
                  <dt>Rent due day</dt>
                  <dd>{dueDay ? `${dueDay} of each month` : "Not set"}</dd>
                </div>
                <div>
                  <dt>Payment frequency</dt>
                  <dd>{paymentFrequency}</dd>
                </div>
              </dl>
            </section>
          </div>
        </div>
        <footer className="unit-manage-footer">
          <button
            className="unit-manage-footer-close"
            type="button"
            onClick={onClose}
          >
            Close
          </button>
          <button
            className="unit-manage-record-rent tenant-lease-request-edit"
            type="button"
            onClick={onEditLease}
          >
            Edit lease &amp; resend
          </button>
        </footer>
      </section>
    </div>
  );
}

function TenantLeaseResendDialog({
  organisationId,
  lease,
  tenant,
  tenancy,
  deposit,
  currency,
  onClose,
  onComplete,
}: {
  organisationId: string;
  lease: ValueRecord;
  tenant: ValueRecord;
  tenancy: ValueRecord;
  deposit: ValueRecord;
  currency: string;
  onClose: () => void;
  onComplete: (emailSent: boolean) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const [previewDocument, setPreviewDocument] = useState<LeaseAgreementDocumentData | null>(null);
  const [previewGeneration, setPreviewGeneration] = useState(0);
  const [previewReady, setPreviewReady] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const latestSnapshot = rowsFor(
    record(nested(lease, "tenantLeaseOnboarding")),
    "snapshots",
  )[0];
  const snapshotAgreement = record(
    nested(latestSnapshot, "agreement", "lease", "agreement"),
  );
  const priorTerms = record(lease.terms);
  const fallbackTenant = record(nested(lease, "tenancy", "tenant"));
  const fallbackTenancy = record(nested(lease, "tenancy"));
  const fallbackDeposit = record(nested(lease, "tenancy", "deposit"));
  const [values, setValues] = useState({
    legalName: stringValue(tenant.legalName ?? fallbackTenant.legalName, ""),
    email: stringValue(tenant.email ?? fallbackTenant.email, ""),
    phone: stringValue(tenant.phone ?? fallbackTenant.phone, ""),
    emergencyContactName: stringValue(tenant.emergencyContactName ?? fallbackTenant.emergencyContactName, ""),
    emergencyContactPhone: stringValue(tenant.emergencyContactPhone ?? fallbackTenant.emergencyContactPhone, ""),
    moveInDate: stringValue(tenancy.moveInDate ?? fallbackTenancy.moveInDate, "").slice(0, 10),
    startDate: stringValue(lease.startDate, "").slice(0, 10),
    endDate: stringValue(lease.endDate, "").slice(0, 10),
    rentAmount: stringValue(lease.rentAmount, ""),
    depositAmount: stringValue(deposit.requiredAmount ?? fallbackDeposit.requiredAmount, ""),
    dueDay: stringValue(lease.dueDay, String(leaseActivationDay(lease.startDate) ?? "")),
    terms: stringValue(priorTerms.additionalTerms, ""),
  });
  const [agreementValues, setAgreementValues] = useState(() =>
    leaseAgreementValuesFromSnapshot(currency, snapshotAgreement),
  );
  const propertyId = stringValue(nested(tenancy, "property", "id"), "");
  const unitId = stringValue(nested(tenancy, "unit", "id"), "");
  const update = (name: keyof typeof values, value: string) => {
    invalidatePreview();
    setValues((current) => ({
      ...current,
      [name]: value,
      ...(name === "startDate"
        ? { dueDay: String(leaseActivationDay(value) ?? "") }
        : {}),
    }));
  };
  function invalidatePreview() {
    setPreviewDocument(null);
    setPreviewReady(false);
  }
  function updateAgreement(name: string, value: string) {
    invalidatePreview();
    setAgreementValues((current) => ({ ...current, [name]: value }));
  }
  function buildPayload() {
    return {
      propertyId,
      unitId: unitId || null,
      tenant: {
        legalName: values.legalName.trim(),
        email: values.email.trim(),
        phone: values.phone.trim(),
        emergencyContactName: values.emergencyContactName.trim() || undefined,
        emergencyContactPhone: values.emergencyContactPhone.trim() || undefined,
      },
      moveInDate: values.moveInDate,
      lease: {
        startDate: values.startDate,
        endDate: values.endDate,
        rentAmount: values.rentAmount,
        depositAmount: values.depositAmount,
        dueDay: Number(values.dueDay),
        paymentFrequency: "MONTHLY",
        terms: values.terms.trim()
          ? { additionalTerms: values.terms.trim() }
          : undefined,
        agreement: serializeLeaseAgreementValues(agreementValues),
      },
    };
  }

  async function generatePreview() {
    setPreviewing(true);
    setError("");
    try {
      const request = () => fetch(
        `${apiBaseUrl}/organisations/${organisationId}/landlord/tenant-lease-onboardings/preview`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(buildPayload()),
        },
      );
      let response = await request();
      if (response.status === 401 && await refreshSession()) response = await request();
      if (!response.ok) {
        const body = await response.json().catch(() => undefined) as ApiError | undefined;
        const message = Array.isArray(body?.message) ? body.message.join(". ") : body?.message;
        throw new Error(message || `Preview request failed (${response.status})`);
      }
      const document = await response.json() as LeaseAgreementDocumentData;
      invalidatePreview();
      setPreviewDocument(document);
      setPreviewGeneration((generation) => generation + 1);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The agreement preview could not be generated.");
    } finally {
      setPreviewing(false);
    }
  }

  async function resend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const leaseId = stringValue(lease.id, "");
    if (!leaseId) {
      setError("The lease record could not be identified.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const result = await apiRequest<{ emailSent?: boolean }>(
        `/organisations/${organisationId}/landlord/leases/${leaseId}/tenant-lease-onboardings/resend`,
        {
          method: "POST",
          body: JSON.stringify({
            tenant: {
              legalName: values.legalName.trim(),
              email: values.email.trim(),
              phone: values.phone.trim(),
              emergencyContactName: values.emergencyContactName.trim(),
              emergencyContactPhone: values.emergencyContactPhone.trim(),
            },
            moveInDate: values.moveInDate,
            lease: {
              startDate: values.startDate,
              endDate: values.endDate,
              rentAmount: values.rentAmount,
              depositAmount: values.depositAmount,
              dueDay: Number(values.dueDay),
              paymentFrequency: "MONTHLY",
              terms: values.terms.trim()
                ? { additionalTerms: values.terms.trim() }
                : {},
              agreement: serializeLeaseAgreementValues(agreementValues),
            },
          }),
        },
      );
      onComplete(result.emailSent === true);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The updated lease could not be sent.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="landlord-form-modal-backdrop property-setup-backdrop lease-review-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !saving) onClose();
    }}>
      <section className="landlord-form-modal property-onboarding-dialog property-setup-drawer tenant-lease-assignment-drawer" role="dialog" aria-modal="true" aria-labelledby="tenant-lease-resend-title">
        <header className="landlord-form-modal-header">
          <span className="landlord-form-modal-icon" aria-hidden="true"><FileText size={20} /></span>
          <div>
            <span className="dashboard-date">LEASE REVIEW FOLLOW-UP</span>
            <h2 id="tenant-lease-resend-title">Edit and resend lease</h2>
            <p>Update the agreement and send a new secure review link.</p>
          </div>
          <button type="button" className="landlord-form-modal-close" aria-label="Close lease editor" onClick={onClose} disabled={saving}><X size={19} /></button>
        </header>
        <form ref={formRef} className="property-onboarding-form tenant-lease-assignment-form" onSubmit={resend}>
          <div className="property-onboarding-content">
            <div className="property-onboarding-fields">
              <label className="landlord-field"><span>Tenant name <i aria-hidden="true">*</i></span><input required value={values.legalName} onChange={(event) => update("legalName", event.target.value)} /></label>
              <label className="landlord-field"><span>Email <i aria-hidden="true">*</i></span><input required type="email" value={values.email} onChange={(event) => update("email", event.target.value)} /></label>
              <label className="landlord-field"><span>Phone <i aria-hidden="true">*</i></span><input required value={values.phone} onChange={(event) => update("phone", event.target.value)} /></label>
              <label className="landlord-field"><span>Emergency contact</span><input value={values.emergencyContactName} onChange={(event) => update("emergencyContactName", event.target.value)} /></label>
              <label className="landlord-field"><span>Emergency contact phone</span><input value={values.emergencyContactPhone} onChange={(event) => update("emergencyContactPhone", event.target.value)} /></label>
              <label className="landlord-field"><span>Move-in date <i aria-hidden="true">*</i></span><input required type="date" value={values.moveInDate} onChange={(event) => update("moveInDate", event.target.value)} /></label>
              <label className="landlord-field"><span>Lease start <i aria-hidden="true">*</i></span><input required type="date" value={values.startDate} onChange={(event) => update("startDate", event.target.value)} /></label>
              <label className="landlord-field"><span>Lease end <i aria-hidden="true">*</i></span><input required type="date" value={values.endDate} onChange={(event) => update("endDate", event.target.value)} /></label>
              <label className="landlord-field"><span>Monthly rent ({currency}) <i aria-hidden="true">*</i></span><input required min="0" step="0.01" type="number" value={values.rentAmount} onChange={(event) => update("rentAmount", event.target.value)} /></label>
              <label className="landlord-field"><span>Security deposit ({currency}) <i aria-hidden="true">*</i></span><input required min="0" step="0.01" type="number" value={values.depositAmount} onChange={(event) => update("depositAmount", event.target.value)} /></label>
              <label className="landlord-field"><span>Monthly rent due day (from activation date)</span><input value={values.dueDay} readOnly /></label>
              <label className="landlord-field"><span>Payment frequency</span><input value="Monthly" readOnly /></label>
              <label className="landlord-field is-wide"><span>Special conditions (optional)</span><textarea rows={4} maxLength={4000} value={values.terms} onChange={(event) => update("terms", event.target.value)} /></label>
            </div>
            <h3 className="lease-agreement-resend-heading">Agreement details</h3>
            <LeaseAgreementFields values={agreementValues} onChange={updateAgreement} />
            <p className="lease-agreement-intro">Previewing is optional. Resending uses the latest details above to send the updated agreement to the tenant.</p>
            {previewDocument && (
              <div className="lease-agreement-preview">
                <h4>Updated agreement preview</h4>
                <LeaseAgreementDocumentReader
                  key={previewGeneration}
                  document={previewDocument}
                  fileName={`PropEase-Lease-${previewDocument.reference}.pdf`}
                  onReady={setPreviewReady}
                  openLabel="View agreement preview"
                  presentation="modal"
                />
              </div>
            )}
            {previewDocument && previewReady && (
              <p className="lease-agreement-intro" role="status">The updated agreement preview is ready.</p>
            )}
            {error && <p className="property-onboarding-error" role="alert">{error}</p>}
          </div>
          <footer className="landlord-form-actions">
            <button className="dashboard-secondary-button" type="button" onClick={onClose} disabled={saving}>Cancel</button>
            <button className="dashboard-secondary-button" type="button" onClick={() => void generatePreview()} disabled={saving || previewing}>
              {previewing ? <LoaderCircle className="landlord-spinner" size={15} /> : <FileText size={15} />}
              {previewing ? "Generating preview…" : previewDocument ? "Regenerate preview" : "Generate preview"}
            </button>
            <button className="dashboard-primary-button" type="submit" disabled={saving}>
              {saving ? <LoaderCircle className="landlord-spinner" size={15} /> : <Send size={15} />}
              {saving ? "Resending lease…" : "Resend for tenant review"}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}

function PropertyOwnerList({
  rows,
  summaries,
  currency,
  onManage,
  onEdit,
}: {
  rows: ValueRecord[];
  summaries: ClientPortfolioSummary[];
  currency: string;
  onManage: (owner: ValueRecord) => void;
  onEdit?: (row: ValueRecord) => void;
}) {
  const [search, setSearch] = useState("");
  const visibleRows = rows.filter((owner) =>
    [owner.name, owner.email, owner.phone]
      .some((value) => stringValue(value, "").toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())),
  );
  const paymentLabels: Record<ClientPortfolioSummary["paymentStatus"], string> = {
    UP_TO_DATE: "Up to date",
    PAYMENT_DUE: "Balance due",
    OVERDUE: "Overdue",
    NOT_CHARGED: "Not charged",
    NO_ACTIVE_TENANTS: "No active rent",
    NO_PROPERTIES: "No properties",
  };
  return (
    <div className="landlord-record-table-wrap">
      <div className="landlord-directory-controls">
        <label className="landlord-directory-search">
          <Search size={16} aria-hidden="true" />
          <span className="visually-hidden">Search clients</span>
          <input
            type="search"
            placeholder="Search client name or contact…"
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
        </label>
      </div>
      <table className="landlord-record-table">
        <thead>
          <tr>
            <th scope="col">Client</th>
            <th scope="col">Contact</th>
            <th scope="col">Properties</th>
            <th scope="col">Occupancy</th>
            <th scope="col">Current payments</th>
            <th scope="col">Balance due</th>
            <th scope="col"><span className="visually-hidden">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {visibleRows.length === 0 ? (
            <tr><td colSpan={7}>{rows.length === 0 ? "No clients have been added yet." : "No clients match your search."}</td></tr>
          ) : visibleRows.map((owner) => (
            (() => {
              const summary = summaries.find(
                (item) => stringValue(item.owner.id, "") === stringValue(owner.id, ""),
              );
              const paymentStatus = summary?.paymentStatus ?? "NO_PROPERTIES";
              return (
                <tr key={stringValue(owner.id)}>
                  <td><div className="landlord-record-main"><b>{stringValue(owner.name)}</b></div></td>
                  <td><div className="landlord-record-details">
                    {typeof owner.email === "string" && <small>{owner.email}</small>}
                    {typeof owner.phone === "string" && <small>{owner.phone}</small>}
                    {typeof owner.email !== "string" && typeof owner.phone !== "string" && <small>Contact details not added</small>}
                  </div></td>
                  <td>{summary?.properties.length ?? 0}</td>
                  <td>
                    {summary ? `${summary.occupied} / ${summary.units}` : "0 / 0"}
                    {summary && summary.units > 0 && (
                      <small className="client-occupancy-percent">
                        {Math.round((summary.occupied / summary.units) * 100)}%
                      </small>
                    )}
                  </td>
                  <td>
                    <span className={`property-ledger-rent-status is-${paymentStatus.toLowerCase().replaceAll("_", "-")}`}>
                      {paymentLabels[paymentStatus]}
                    </span>
                  </td>
                  <td>{formatAmount(summary?.outstanding ?? BigInt(0), currency)}</td>
                  <td className="client-action-cell">
                    <button className="landlord-text-action" type="button" onClick={() => onManage(owner)}>
                      Manage properties
                    </button>
                    {onEdit && (
                      <button className="landlord-text-action" type="button" onClick={() => onEdit(owner)}>
                        Edit
                      </button>
                    )}
                  </td>
                </tr>
              );
            })()
          ))}
        </tbody>
      </table>
      {rows.length === 0 && (
        <p className="landlord-empty-state">No clients have been added yet. Add a client and link their properties to start managing their portfolio.</p>
      )}
    </div>
  );
}

function TenantLeaseAmendmentDialog({
  organisationId,
  lease,
  deposit,
  currency,
  onClose,
  onComplete,
}: {
  organisationId: string;
  lease: ValueRecord;
  deposit: ValueRecord;
  currency: string;
  onClose: () => void;
  onComplete: (emailSent: boolean) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const today = new Date().toISOString().slice(0, 10);
  const currentStart = stringValue(lease.startDate, "").slice(0, 10);
  const currentEnd = stringValue(lease.endDate, "").slice(0, 10);
  const startDate = currentStart >= today ? currentStart : today;
  const fallbackEndDate = new Date(`${startDate}T00:00:00.000Z`);
  fallbackEndDate.setUTCFullYear(fallbackEndDate.getUTCFullYear() + 1);
  const [values, setValues] = useState({
    startDate,
    endDate: currentEnd >= startDate
      ? currentEnd
      : fallbackEndDate.toISOString().slice(0, 10),
    rentAmount: stringValue(lease.rentAmount, ""),
    depositAmount: stringValue(deposit.requiredAmount, "0"),
    dueDay: String(leaseActivationDay(startDate) ?? ""),
    terms: JSON.stringify(record(lease.terms), null, 2),
  });
  const update = (name: keyof typeof values, value: string) => {
    setValues((current) => ({
      ...current,
      [name]: value,
      ...(name === "startDate"
        ? { dueDay: String(leaseActivationDay(value) ?? "") }
        : {}),
    }));
  };

  async function proposeAmendment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const leaseId = stringValue(lease.id, "");
    if (!leaseId) {
      setError("The lease record could not be identified.");
      return;
    }
    let terms: unknown;
    try {
      terms = values.terms.trim() ? JSON.parse(values.terms) as unknown : {};
    } catch {
      setError("Enter valid JSON for the additional agreement terms.");
      return;
    }
    if (!terms || typeof terms !== "object" || Array.isArray(terms)) {
      setError("Additional agreement terms must be a JSON object.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const result = await apiRequest<{ emailSent?: boolean }>(
        `/organisations/${organisationId}/landlord/leases/${leaseId}/amendments`,
        {
          method: "POST",
          body: JSON.stringify({
            lease: {
              startDate: values.startDate,
              endDate: values.endDate,
              rentAmount: values.rentAmount,
              depositAmount: values.depositAmount,
              dueDay: Number(values.dueDay),
              paymentFrequency: stringValue(lease.paymentFrequency, "MONTHLY"),
              terms,
            },
          }),
        },
      );
      onComplete(result.emailSent === true);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The lease amendment could not be sent.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="landlord-form-modal-backdrop property-setup-backdrop lease-review-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !saving) onClose();
    }}>
      <section className="landlord-form-modal property-onboarding-dialog property-setup-drawer tenant-lease-assignment-drawer" role="dialog" aria-modal="true" aria-labelledby="tenant-lease-amendment-title">
        <header className="landlord-form-modal-header">
          <span className="landlord-form-modal-icon" aria-hidden="true"><FileText size={20} /></span>
          <div>
            <span className="dashboard-date">LEASE AMENDMENT</span>
            <h2 id="tenant-lease-amendment-title">Propose lease changes</h2>
            <p>Send the revised terms to the tenant. The current lease stays in effect until they approve.</p>
          </div>
          <button type="button" className="landlord-form-modal-close" aria-label="Close lease amendment" onClick={onClose} disabled={saving}><X size={19} /></button>
        </header>
        <form className="property-onboarding-form tenant-lease-assignment-form" onSubmit={proposeAmendment}>
          <div className="property-onboarding-content">
            <div className="property-onboarding-fields">
              <label className="landlord-field"><span>Lease start <i aria-hidden="true">*</i></span><input required min={today} type="date" value={values.startDate} onChange={(event) => update("startDate", event.target.value)} /></label>
              <label className="landlord-field"><span>Lease end <i aria-hidden="true">*</i></span><input required min={values.startDate} type="date" value={values.endDate} onChange={(event) => update("endDate", event.target.value)} /></label>
              <label className="landlord-field"><span>Monthly rent ({currency}) <i aria-hidden="true">*</i></span><input required min="0" step={currency === "RWF" ? "1" : "0.01"} type="number" value={values.rentAmount} onChange={(event) => update("rentAmount", event.target.value)} /></label>
              <label className="landlord-field"><span>Security deposit ({currency}) <i aria-hidden="true">*</i></span><input required min="0" step={currency === "RWF" ? "1" : "0.01"} type="number" value={values.depositAmount} onChange={(event) => update("depositAmount", event.target.value)} /></label>
              <label className="landlord-field"><span>Monthly rent due day (from activation date)</span><input value={values.dueDay} readOnly /></label>
              <label className="landlord-field"><span>Payment frequency</span><input value={stringValue(lease.paymentFrequency, "MONTHLY")} readOnly /></label>
              <label className="landlord-field is-wide"><span>Additional agreement terms (JSON object)</span><textarea rows={4} value={values.terms} onChange={(event) => update("terms", event.target.value)} /></label>
            </div>
            {error && <p className="property-onboarding-error" role="alert">{error}</p>}
          </div>
          <footer className="landlord-form-actions">
            <button className="dashboard-secondary-button" type="button" onClick={onClose} disabled={saving}>Cancel</button>
            <button className="dashboard-primary-button" type="submit" disabled={saving}>
              {saving ? <LoaderCircle className="landlord-spinner" size={15} /> : <Send size={15} />}
              {saving ? "Sending for approval…" : "Send for tenant approval"}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}

function ClientPropertiesOverview({
  summary,
  currency,
  onManageProperty,
}: {
  summary: ClientPortfolioSummary;
  currency: string;
  onManageProperty: (propertyId: string) => void;
}) {
  const paymentLabels: Record<ClientPortfolioSummary["paymentStatus"], string> = {
    UP_TO_DATE: "Up to date",
    PAYMENT_DUE: "Balance due",
    OVERDUE: "Overdue",
    NOT_CHARGED: "Not charged",
    NO_ACTIVE_TENANTS: "No active rent",
    NO_PROPERTIES: "No properties",
  };
  const occupancyPercent = summary.units
    ? Math.round((summary.occupied / summary.units) * 100)
    : 0;
  return (
    <section className="client-properties-dashboard" aria-labelledby="client-properties-title">
      <header className="client-properties-heading">
        <div>
          <span className="dashboard-date">CLIENT PORTFOLIO</span>
          <h2 id="client-properties-title">{stringValue(summary.owner.name)}</h2>
          <p>
            {stringValue(summary.owner.email, "No email address")}
            {typeof summary.owner.phone === "string" ? ` · ${summary.owner.phone}` : ""}
          </p>
        </div>
      </header>
      <div className="client-portfolio-summary-grid">
        <article><small>Properties</small><strong>{summary.properties.length}</strong></article>
        <article><small>Occupancy</small><strong>{summary.occupied} / {summary.units} units · {occupancyPercent}%</strong></article>
        <article>
          <small>Current payment status</small>
          <strong>{paymentLabels[summary.paymentStatus]}</strong>
        </article>
        <article><small>Current balance due</small><strong>{formatAmount(summary.outstanding, currency)}</strong></article>
      </div>
      <div className="landlord-record-table-wrap">
        <table className="landlord-record-table">
          <thead>
            <tr>
              <th scope="col">Property</th>
              <th scope="col">Occupancy</th>
              <th scope="col">Payment status</th>
              <th scope="col">Current balance</th>
              <th scope="col"><span className="visually-hidden">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {summary.properties.map((row) => {
              const paymentStatus: ClientPortfolioSummary["paymentStatus"] = row.rentStatus === "OVERDUE"
                ? "OVERDUE"
                : row.outstanding > BigInt(0)
                  ? "PAYMENT_DUE"
                  : row.rentStatus === "NOT_CHARGED"
                    ? "NOT_CHARGED"
                    : row.rentStatus === "NO_TENANTS"
                      ? "NO_ACTIVE_TENANTS"
                      : "UP_TO_DATE";
              const propertyPaymentLabel = paymentLabels[paymentStatus];
              return (
                <tr key={row.propertyId}>
                  <td>
                    <div className="landlord-record-main">
                      <b>{stringValue(row.property.name)}</b>
                      <small>{stringValue(row.property.address, "Address not added")}</small>
                    </div>
                  </td>
                  <td>
                    {row.occupied} / {row.units} units
                    {row.units > 0 && (
                      <small className="client-occupancy-percent">{row.occupancy}% occupied</small>
                    )}
                  </td>
                  <td>
                    <span className={`property-ledger-rent-status is-${paymentStatus.toLowerCase().replaceAll("_", "-")}`}>
                      {propertyPaymentLabel}
                    </span>
                  </td>
                  <td>{formatAmount(row.outstanding, currency)}</td>
                  <td>
                    <button
                      className="landlord-text-action"
                      type="button"
                      onClick={() => onManageProperty(row.propertyId)}
                    >
                      Manage property
                    </button>
                  </td>
                </tr>
              );
            })}
            {summary.properties.length === 0 && (
              <tr><td colSpan={5}>No properties are linked to this client yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function sectionDataKey(section: SectionName, rentMode: RentMode): string {
  if (section === "Rent & Deposits") return rentMode;
  const keys: Partial<Record<SectionName, string>> = {
    Properties: "properties",
    Units: "units",
    Tenants: "tenants",
    Leases: "leases",
    Inspections: "inspections",
    Expenses: "expenses",
    Utilities: "utilityBills",
    Maintenance: "requests",
    Notices: "notices",
    Team: "members",
  };
  return keys[section] ?? "";
}

function Form({
  fields,
  values,
  onChange,
  onSubmit,
  canEdit,
  saving,
  submitLabel,
  selectedFile,
  organisationId,
  onFile,
  onCancel,
  helperText,
}: {
  fields: Field[];
  values: Record<string, string>;
  onChange: (name: string, value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  canEdit: boolean;
  saving: boolean;
  submitLabel?: string;
  selectedFile?: File | null;
  organisationId: string;
  onFile?: (file: File | null) => void;
  onCancel?: () => void;
  helperText?: string;
}) {
  const disabled = saving || !canEdit;
  const photoInputRef = useRef<HTMLInputElement>(null);
  return (
    <form className="landlord-form" onSubmit={onSubmit}>
      <div className="landlord-form-fields">
        {fields.map((field) => field.type === "section" ? (
          <h3 className="landlord-form-section-title" key={field.name}>{field.label}</h3>
        ) : field.type === "image" ? (
          <div
            className="landlord-photo-field property-profile-image-field"
            key={field.name}
            role="group"
            aria-labelledby={`${field.name}-label`}
          >
            <span className="property-profile-image-label" id={`${field.name}-label`}>{field.label}</span>
            <div className="property-profile-image-content">
              <div className="property-profile-image-preview">
                {selectedFile ? (
                  <SelectedPhoto file={selectedFile} />
                ) : values[field.name] ? (
                  <OrganisationFileImage
                    organisationId={organisationId}
                    fileId={values[field.name]}
                    alt="Property profile image"
                    className="landlord-photo-image"
                  />
                ) : (
                  <span className="landlord-photo-placeholder"><Building2 size={22} /><small>No photo</small></span>
                )}
              </div>
              <div className="property-profile-image-controls">
                <p>Used as the profile image on property listings and in the workspace.</p>
                <input
                  accept="image/jpeg,image/png,image/webp"
                  className="visually-hidden"
                  disabled={disabled}
                  ref={photoInputRef}
                  aria-label="Choose property profile image"
                  onChange={(event) => onFile?.(event.currentTarget.files?.[0] ?? null)}
                  type="file"
                />
                <div className="property-profile-image-actions">
                  <button
                    className="dashboard-secondary-button"
                    type="button"
                    disabled={disabled}
                    onClick={() => photoInputRef.current?.click()}
                  >
                    <Upload size={14} />
                    {selectedFile || values[field.name] ? "Change photo" : "Add photo"}
                  </button>
                  {(selectedFile || values[field.name]) && (
                    <button
                      className="landlord-text-action"
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        onFile?.(null);
                        onChange(field.name, "");
                        if (photoInputRef.current) photoInputRef.current.value = "";
                      }}
                    >
                      Remove photo
                    </button>
                  )}
                </div>
                <small>JPG, PNG, or WebP · up to 20 MB</small>
              </div>
            </div>
          </div>
        ) : field.name === "file" ? (
          <label className="landlord-field" key={field.name}>
            <span>{field.label}</span>
            <input
              accept="application/pdf,image/jpeg,image/png,image/webp"
              disabled={disabled}
              onChange={(event) => onFile?.(event.currentTarget.files?.[0] ?? null)}
              type="file"
            />
            {selectedFile && <small>{selectedFile.name} · {(selectedFile.size / 1024 / 1024).toFixed(1)} MB</small>}
          </label>
        ) : (
          <label className={`landlord-field${field.type === "textarea" ? " is-wide" : ""}`} key={field.name}>
            <span>{field.label}{field.required && <i aria-hidden="true"> *</i>}</span>
            {field.options ? (
              field.type === "multi" ? (
                <select
                  disabled={disabled || field.disabled}
                      required={field.required}
                      multiple
                  onChange={(event) => onChange(field.name, Array.from(event.currentTarget.selectedOptions, (option) => option.value).join(","))}
                  value={(values[field.name] ?? "").split(",").filter(Boolean)}
                >
                  {field.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              ) : (
                <select
                  disabled={disabled || field.disabled}
                  onChange={(event) => onChange(field.name, event.currentTarget.value)}
                  required={field.required}
                  value={values[field.name] ?? ""}
                >
                  <option value="">Select…</option>
                  {field.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              )
            ) : field.type === "textarea" ? (
              <textarea
                disabled={disabled}
                onChange={(event) => onChange(field.name, event.currentTarget.value)}
                required={field.required}
                rows={3}
                value={values[field.name] ?? ""}
              />
            ) : (
              <input
                disabled={disabled}
                max={field.type === "number" ? field.max ?? "9999999999" : undefined}
                min={field.type === "number" ? field.min ?? "0" : undefined}
                onChange={(event) => onChange(field.name, event.currentTarget.value)}
                placeholder={field.placeholder}
                required={field.required}
                step={field.type === "number" ? field.step ?? "0.01" : undefined}
                type={field.type ?? "text"}
                value={values[field.name] ?? ""}
              />
            )}
          </label>
        ))}
      </div>
      {!canEdit && <p className="landlord-help-text">Your role can view this section but cannot make changes.</p>}
      {helperText && <p className="landlord-form-helper">{helperText}</p>}
      <div className="landlord-form-actions">
        <button className="dashboard-primary-button" disabled={disabled || saving} type="submit">
          {saving ? <LoaderCircle className="landlord-spinner" size={15} /> : <Plus size={15} />}
          {saving ? "Saving…" : submitLabel ?? "Save record"}
        </button>
        {onCancel && (
          <button className="landlord-form-cancel-button" disabled={saving} onClick={onCancel} type="button">
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

function SelectedPhoto({ file }: { file: File }) {
  const [previewUrl, setPreviewUrl] = useState("");

  useEffect(() => {
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  return previewUrl
    ? <img className="landlord-photo-image" src={previewUrl} alt="Selected property photo preview" />
    : <span className="landlord-photo-placeholder">Preparing photo preview…</span>;
}

function WorkspaceContentSkeleton({
  section,
  unitDetailsOnly = false,
}: {
  section: SectionName;
  unitDetailsOnly?: boolean;
}) {
  const title = section === "Rent & Deposits" ? "Rent and deposit records" : section;
  if (unitDetailsOnly && section === "Units") {
    return (
      <section
        className="landlord-panel landlord-content-skeleton property-unit-details-skeleton"
        role="status"
        aria-label="Loading unit details"
        aria-busy="true"
      >
        <span className="visually-hidden">Loading unit details…</span>
        <div className="landlord-panel-heading">
          <div><h2>Unit details</h2></div>
        </div>
        <div className="property-units-table-wrap">
          <table className="property-units-table">
            <thead>
              <tr>
                <th scope="col">Unit name</th>
                <th scope="col">Area</th>
                <th scope="col">Floor</th>
                <th scope="col">Bedrooms</th>
                <th scope="col">Bathrooms</th>
                <th scope="col">Price</th>
                <th scope="col"><span className="visually-hidden">Actions</span></th>
              </tr>
            </thead>
            <tbody aria-hidden="true">
              <tr>
                {Array.from({ length: 7 }, (_, index) => (
                  <td key={index}><span className="landlord-skeleton-block" /></td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    );
  }
  return (
    <section
      className="landlord-panel landlord-content-skeleton"
      role="status"
      aria-label={`Loading ${title.toLocaleLowerCase()}`}
      aria-busy="true"
    >
      <span className="visually-hidden">Loading {title.toLocaleLowerCase()}…</span>
      <div className="landlord-skeleton-heading" aria-hidden="true">
        <span className="landlord-skeleton-block is-heading" />
        <span className="landlord-skeleton-block is-description" />
      </div>
      <div className="landlord-skeleton-controls" aria-hidden="true">
        <span className="landlord-skeleton-block" />
        <span className="landlord-skeleton-block" />
        <span className="landlord-skeleton-block" />
      </div>
      <div className="landlord-skeleton-table" aria-hidden="true">
        <div className="landlord-skeleton-table-header">
          {[0, 1, 2, 3].map((column) => (
            <span className="landlord-skeleton-block" key={column} />
          ))}
        </div>
        {[0, 1, 2, 3, 4].map((row) => (
          <div className="landlord-skeleton-table-row" key={row}>
            {[0, 1, 2, 3].map((column) => (
              <span
                className={`landlord-skeleton-block${column === 0 ? " is-primary" : ""}`}
                key={column}
              />
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

function TenantAvatar({
  organisationId,
  name,
  profilePhotoFileId,
  className = "property-ledger-tenant-avatar",
  fallbackIcon = false,
}: {
  organisationId: string;
  name: string;
  profilePhotoFileId: string;
  className?: string;
  fallbackIcon?: boolean;
}) {
  const [imageUrl, setImageUrl] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!profilePhotoFileId) {
      setImageUrl("");
      setFailed(false);
      return;
    }
    let active = true;
    setImageUrl("");
    setFailed(false);
    void apiRequest<{ downloadUrl: string }>(
      `/organisations/${organisationId}/files/${profilePhotoFileId}/preview-url`,
    ).then(
      ({ downloadUrl }) => {
        if (active) setImageUrl(downloadUrl);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [organisationId, profilePhotoFileId]);

  const initials = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();

  return (
    <span className={className} aria-hidden="true">
      {imageUrl && !failed
        ? <img src={imageUrl} alt="" onError={() => setFailed(true)} />
        : fallbackIcon
          ? <UserRound size={16} />
          : initials || "?"}
    </span>
  );
}

function OrganisationFileImage({
  organisationId,
  fileId,
  alt,
  className,
  fetchPriority,
}: {
  organisationId: string;
  fileId: unknown;
  alt: string;
  className: string;
  fetchPriority?: "high" | "low" | "auto";
}) {
  const [imageUrl, setImageUrl] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (typeof fileId !== "string" || !fileId) {
      setImageUrl("");
      setFailed(false);
      return;
    }
    let active = true;
    setImageUrl("");
    setFailed(false);
    void apiRequest<{ downloadUrl: string }>(
      `/organisations/${organisationId}/files/${fileId}/preview-url`,
    ).then(
      ({ downloadUrl }) => {
        if (active) setImageUrl(downloadUrl);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [fileId, organisationId]);

  if (failed || !imageUrl) {
    const message = failed
      ? "Property photo unavailable"
      : typeof fileId === "string" && fileId
        ? "Loading property photo"
        : "No property photo";
    return <span className={`landlord-photo-placeholder ${className}-placeholder`} role="img" aria-label={message}><Building2 size={22} /></span>;
  }
  return <img className={className} src={imageUrl} alt={alt} fetchPriority={fetchPriority} onError={() => setFailed(true)} />;
}

function TeamTenantTable({ organisationId, rows }: { organisationId: string; rows: ValueRecord[] }) {
  return (
    <div className="landlord-record-table-wrap landlord-team-tenant-table-wrap">
      <table className="landlord-record-table landlord-team-tenant-table">
        <thead>
          <tr>
            <th scope="col">Tenant</th>
            <th scope="col">Contact</th>
            <th scope="col">Property</th>
            <th scope="col">Unit</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={5}>No tenant records yet.</td>
            </tr>
          ) : rows.map((row) => {
            const tenancies = rowsFor(row, "tenancies");
            const tenancy =
              tenancies.find((item) => item.status === "ACTIVE") ??
              tenancies.find((item) => item.status === "UPCOMING");
            const status = stringValue(tenancy?.status, "UNASSIGNED");
            const email = stringValue(row.email, "");
            const phone = stringValue(row.phone, "");
            return (
              <tr key={stringValue(row.id)}>
                <td>
                  <div className="landlord-team-tenant-name">
                    <TenantAvatar
                      className="landlord-directory-profile-icon"
                      fallbackIcon
                      name={stringValue(row.legalName, "")}
                      organisationId={organisationId}
                      profilePhotoFileId={stringValue(row.profilePhotoFileId, "")}
                    />
                    <strong>{stringValue(row.legalName, "Unnamed tenant")}</strong>
                  </div>
                </td>
                <td>
                  <div className="landlord-team-tenant-contact">
                    {email && <a href={`mailto:${email}`}>{email}</a>}
                    {phone && <a href={`tel:${phone}`}>{phone}</a>}
                    {!email && !phone && <span>Not provided</span>}
                  </div>
                </td>
                <td>{stringValue(nested(tenancy, "unit", "property", "name"), "—")}</td>
                <td>{stringValue(nested(tenancy, "unit", "unitNumber"), "—")}</td>
                <td>
                  <span className={`landlord-status-pill status-${status.toLowerCase()}`}>
                    {status === "ACTIVE" ? "Occupied" : status === "UPCOMING" ? "Upcoming" : "Not assigned"}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function RecordList({
  rows,
  currency,
  section,
  className,
  organisationId,
  rentMode,
  onReverse,
  onReceipt,
  onReconcile,
  onDownload,
  onEdit,
  onRemove,
  canEditTeamMember,
  canRemoveTeamMember,
  onLeaseStatus,
  onResendLease,
  onSignedAgreement,
  onViewLeaseRequest,
  tenantMode,
  onMoveOut,
  onMaintenanceAccess,
  onAssignUnit,
  onArchive,
}: {
  rows: ValueRecord[];
  currency: string;
  section: SectionName;
  className?: string;
  organisationId?: string;
  rentMode?: RentMode;
  onReverse?: (path: string) => void;
  onReceipt?: (id: string) => void;
  onReconcile?: (row: ValueRecord) => void;
  onDownload?: (fileId: string) => void;
  onEdit?: (row: ValueRecord) => void;
  onRemove?: (row: ValueRecord) => void;
  canEditTeamMember?: (row: ValueRecord) => boolean;
  canRemoveTeamMember?: (row: ValueRecord) => boolean;
  onLeaseStatus?: (row: ValueRecord, status: string) => void;
  onResendLease?: (row: ValueRecord) => void;
  onSignedAgreement?: (row: ValueRecord) => void;
  onViewLeaseRequest?: (row: ValueRecord) => void;
  tenantMode?: "tenants" | "tenancies";
  onMoveOut?: (row: ValueRecord) => void;
  onMaintenanceAccess?: (row: ValueRecord) => void;
  onAssignUnit?: (row: ValueRecord) => void;
  onArchive?: (row: ValueRecord) => void;
}) {
  const recordHeadings: Partial<Record<SectionName, string>> = {
    Leases: "Lease",
    Inspections: "Inspection",
    Expenses: "Expense",
    Utilities: "Utility bill",
    Maintenance: "Request",
    Notices: "Notice",
    Team: "Member",
    Settings: "Activity",
  };
  const recordHeading = section === "Properties"
    ? "Property"
    : section === "Units"
      ? "Unit"
      : section === "Tenants"
        ? tenantMode === "tenancies" ? "Tenancy" : "Tenant"
        : section === "Rent & Deposits"
          ? rentMode === "charges" ? "Rent charge" : rentMode === "payments" ? "Payment" : "Deposit"
          : recordHeadings[section] ?? section;
  const amountHeading = section === "Units"
    ? "Deposit"
    : section === "Rent & Deposits"
      ? rentMode === "charges" ? "Charge" : rentMode === "payments" ? "Payment" : "Amount"
      : section === "Utilities" ? "Total"
        : "Amount";
  const showAmount = section === "Units"
    || section === "Expenses"
    || section === "Utilities"
    || (section === "Rent & Deposits" && rentMode !== "deposits");
  const showStatus = section === "Properties"
    || section === "Units"
    || (section === "Tenants" && tenantMode === "tenancies")
    || section === "Team"
    || section === "Leases"
    || section === "Notices"
    || section === "Rent & Deposits"
    || section === "Expenses"
    || section === "Utilities";
  const showOccupancy = section === "Tenants" && tenantMode === "tenants";
  const showTenancyLocation = section === "Tenants" && tenantMode === "tenancies";
  const showActions = Boolean(onEdit || onRemove || onReverse || onReceipt || onLeaseStatus || onResendLease || onSignedAgreement || onViewLeaseRequest || onMoveOut || onMaintenanceAccess || onAssignUnit || onArchive || onDownload);
  const isPropertyDirectory = section === "Properties";
  const isTenantDirectory = showOccupancy;
  const isTenancyDirectory = showTenancyLocation;
  const isUnitDirectory = section === "Units";
  const isLeaseDirectory = section === "Leases";
  const isSearchableDirectory = section !== "Settings";
  const [recordSearch, setRecordSearch] = useState("");
  const [recordStatusFilter, setRecordStatusFilter] = useState("all");
  const [recordPropertyFilter, setRecordPropertyFilter] = useState("all");
  const [sortState, setSortState] = useState<{
    key: "name" | "details" | "location" | "status" | "dates";
    direction: "asc" | "desc";
  }>({ key: "name", direction: "asc" });

  useEffect(() => {
    setRecordSearch("");
    setRecordStatusFilter("all");
    setRecordPropertyFilter("all");
    setSortState({ key: "name", direction: "asc" });
  }, [section, tenantMode]);

  const directoryProperties = useMemo(() => {
    const options = new Map<string, string>();
    for (const row of rows) {
      if (isTenantDirectory) {
        const occupancy = tenantOccupancy(row);
        if (occupancy.propertyId) {
          options.set(
            occupancy.propertyId,
            stringValue(nested(
              rowsFor(row, "tenancies").find((tenancy) =>
                nested(tenancy, "unit", "property", "id") === occupancy.propertyId,
              ),
              "unit",
              "property",
              "name",
            )),
          );
        }
      } else if (isUnitDirectory) {
        const propertyId = stringValue(nested(row, "property", "id"), "");
        if (propertyId) {
          options.set(propertyId, stringValue(nested(row, "property", "name")));
        }
      } else if (isTenancyDirectory) {
        const propertyId = stringValue(nested(row, "unit", "property", "id"), "");
        if (propertyId) {
          options.set(
            propertyId,
            stringValue(nested(row, "unit", "property", "name")),
          );
        }
      } else {
        const property = relatedProperty(row);
        const propertyId = stringValue(property.id, "");
        if (propertyId) {
          options.set(propertyId, stringValue(property.name));
        }
      }
    }
    return [...options.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((left, right) => left.label.localeCompare(right.label));
  }, [isTenantDirectory, isTenancyDirectory, isUnitDirectory, rows]);
  const propertyTypes = useMemo(
    () => [...new Set(rows.map((row) => stringValue(row.type, "")).filter(Boolean))]
      .sort((left, right) => left.localeCompare(right)),
    [rows],
  );
  const statusOptions = useMemo(
    () => [...new Set(rows.map((row) =>
      stringValue(
        row.status ??
          (row.reversedAt ? "REVERSED" : ["Expenses", "Utilities"].includes(section) ||
            (section === "Rent & Deposits" && rentMode === "charges")
            ? "POSTED"
            : ""),
        "",
      ),
    ).filter(Boolean))]
      .sort((left, right) => left.localeCompare(right)),
    [rentMode, rows, section],
  );
  const visibleRows = useMemo(() => {
    const search = recordSearch.trim().toLocaleLowerCase();
    return rows
      .filter((row) => {
        if (isPropertyDirectory) {
          if (recordStatusFilter !== "all" && row.status !== recordStatusFilter) {
            return false;
          }
          if (recordPropertyFilter !== "all" && row.type !== recordPropertyFilter) {
            return false;
          }
          const searchable = [
            row.name,
            row.address,
            row.type,
            row.description,
            nested(row, "propertyOwner", "name"),
          ].map((value) => stringValue(value, "").toLocaleLowerCase());
          return !search || searchable.some((value) => value.includes(search));
        }
        if (isTenantDirectory) {
          const occupancy = tenantOccupancy(row);
          if (recordStatusFilter !== "all" && occupancy.status !== recordStatusFilter) {
            return false;
          }
          if (recordPropertyFilter !== "all" && occupancy.propertyId !== recordPropertyFilter) {
            return false;
          }
          const searchable = [
            row.legalName,
            row.email,
            row.phone,
            occupancy.label,
          ].map((value) => stringValue(value, "").toLocaleLowerCase());
          return !search || searchable.some((value) => value.includes(search));
        }
        if (isUnitDirectory) {
          if (recordStatusFilter !== "all" && row.status !== recordStatusFilter) {
            return false;
          }
          if (
            recordPropertyFilter !== "all" &&
            nested(row, "property", "id") !== recordPropertyFilter
          ) {
            return false;
          }
          const searchable = [
            row.unitNumber,
            nested(row, "property", "name"),
            nested(row, "tenancies", "0", "tenant", "legalName"),
            row.floor,
          ].map((value) => stringValue(value, "").toLocaleLowerCase());
          return !search || searchable.some((value) => value.includes(search));
        }
        if (isTenancyDirectory) {
          if (recordStatusFilter !== "all" && row.status !== recordStatusFilter) {
            return false;
          }
          if (
            recordPropertyFilter !== "all" &&
            nested(row, "unit", "property", "id") !== recordPropertyFilter
          ) {
            return false;
          }
          const searchable = [
            nested(row, "tenant", "legalName"),
            nested(row, "unit", "property", "name"),
            nested(row, "unit", "unitNumber"),
            row.moveInDate,
            row.moveOutDate,
            dateLabel(row.moveInDate),
            dateLabel(row.moveOutDate),
            row.status,
          ].map((value) => stringValue(value, "").toLocaleLowerCase());
          return !search || searchable.some((value) => value.includes(search));
        }
        if (showStatus && recordStatusFilter !== "all") {
          const status = stringValue(
            row.status ??
              (row.reversedAt ? "REVERSED" : ["Expenses", "Utilities"].includes(section) ||
                (section === "Rent & Deposits" && rentMode === "charges")
                ? "POSTED"
                : ""),
            "",
          );
          if (status !== recordStatusFilter) return false;
        }
        if (
          recordPropertyFilter !== "all" &&
          stringValue(relatedProperty(row).id, "") !== recordPropertyFilter
        ) {
          return false;
        }
        const searchable = recordSearchValues(row)
          .map((value) => value.toLocaleLowerCase());
        return !search || searchable.some((value) => value.includes(search));
      })
      .sort((left, right) => {
        const direction = sortState.direction === "asc" ? 1 : -1;
        const sortValue = (row: ValueRecord): string => {
          if (isPropertyDirectory) {
            if (sortState.key === "name") return stringValue(row.name, "");
            if (sortState.key === "details") return stringValue(row.address, "");
            if (sortState.key === "status") return stringValue(row.status, "");
          }
          if (isTenantDirectory) {
            if (sortState.key === "name") return stringValue(row.legalName, "");
            if (sortState.key === "details") return stringValue(row.email ?? row.phone, "");
            if (sortState.key === "location") return tenantOccupancy(row).label;
            return tenantOccupancy(row).status;
          }
          if (isUnitDirectory) {
            if (sortState.key === "name") {
              return `${stringValue(nested(row, "property", "name"), "")} ${stringValue(row.unitNumber, "")}`;
            }
            if (sortState.key === "details") {
              return stringValue(nested(row, "tenancies", "0", "tenant", "legalName"), "");
            }
            if (sortState.key === "status") return stringValue(row.status, "");
          }
          if (isTenancyDirectory) {
            if (sortState.key === "name") {
              return stringValue(nested(row, "tenant", "legalName"), "");
            }
            if (sortState.key === "details" || sortState.key === "dates") {
              return stringValue(row.moveInDate, "");
            }
            if (sortState.key === "location") {
              return `${stringValue(nested(row, "unit", "property", "name"), "")} ${stringValue(nested(row, "unit", "unitNumber"), "")}`;
            }
            return stringValue(row.status, "");
          }
          if (isLeaseDirectory) {
            if (sortState.key === "name") {
              return stringValue(nested(row, "tenancy", "tenant", "legalName"), "");
            }
            if (sortState.key === "details" || sortState.key === "dates") {
              return stringValue(row.startDate, "");
            }
            if (sortState.key === "status") return stringValue(row.status, "");
          }
          return "";
        };
        return sortValue(left).localeCompare(sortValue(right), undefined, {
          numeric: true,
          sensitivity: "base",
        }) * direction;
      });
  }, [
    isPropertyDirectory,
    isTenantDirectory,
    isTenancyDirectory,
    isUnitDirectory,
    isLeaseDirectory,
    recordPropertyFilter,
    recordSearch,
    recordStatusFilter,
    rentMode,
    rows,
    sortState,
    showStatus,
    section,
  ]);

  function sortBy(key: typeof sortState.key) {
    setSortState((current) => ({
      key,
      direction: current.key === key && current.direction === "asc" ? "desc" : "asc",
    }));
  }

  function sortableHeader(label: string, key: typeof sortState.key) {
    const active = sortState.key === key;
    return (
      <th scope="col" aria-sort={active ? sortState.direction === "asc" ? "ascending" : "descending" : "none"}>
        <button className="landlord-sort-button" type="button" onClick={() => sortBy(key)}>
          {label}
          <span aria-hidden="true">{active ? sortState.direction === "asc" ? " ↑" : " ↓" : " ↕"}</span>
        </button>
      </th>
    );
  }

  if (!rows.length) return null;
  return (
    <div className="landlord-record-table-wrap">
      {isSearchableDirectory && (
        <div className="landlord-directory-controls">
          <label className="landlord-directory-search">
            <Search size={16} aria-hidden="true" />
            <span className="visually-hidden">
              Search {isPropertyDirectory
                ? "properties"
                : isTenantDirectory
                  ? "tenants"
                  : isTenancyDirectory
                    ? "tenancies"
                    : isUnitDirectory
                      ? "units"
                      : section === "Rent & Deposits"
                        ? rentMode
                        : section.toLocaleLowerCase()}
            </span>
            <input
              type="search"
              placeholder={
                isPropertyDirectory
                  ? "Search name, address, type, or owner…"
                  : isTenantDirectory
                  ? "Search tenants…"
                  : isTenancyDirectory
                    ? "Search tenant, property, unit, or date…"
                      : isUnitDirectory
                        ? "Search units…"
                        : section === "Leases"
                          ? "Search tenant, property, unit, or lease dates…"
                          : "Search records…"
              }
              value={recordSearch}
              onChange={(event) => setRecordSearch(event.currentTarget.value)}
            />
          </label>
          {showStatus && (
            <label className="landlord-directory-filter">
              <span>{isTenantDirectory ? "Occupancy" : isTenancyDirectory ? "Tenancy status" : isUnitDirectory ? "Availability" : "Status"}</span>
              <select
                value={recordStatusFilter}
                onChange={(event) => setRecordStatusFilter(event.currentTarget.value)}
              >
                <option value="all">
                  {isTenantDirectory ? "All tenants" : isTenancyDirectory ? "All tenancies" : "All statuses"}
                </option>
                {isPropertyDirectory ? (
                  <>
                    <option value="ACTIVE">Active</option>
                    <option value="INACTIVE">Inactive</option>
                    <option value="ARCHIVED">Archived</option>
                  </>
                ) : isTenantDirectory ? (
                  <>
                    <option value="current">Current</option>
                    <option value="upcoming">Upcoming</option>
                    <option value="unassigned">Not assigned</option>
                  </>
                ) : isTenancyDirectory ? (
                  <>
                    <option value="UPCOMING">Upcoming</option>
                    <option value="ACTIVE">Active</option>
                    <option value="ENDED">Ended</option>
                    <option value="TERMINATED">Terminated</option>
                  </>
                ) : isUnitDirectory ? (
                  <>
                    <option value="AVAILABLE">Available</option>
                    <option value="OCCUPIED">Occupied</option>
                    <option value="UNAVAILABLE">Unavailable</option>
                    <option value="ARCHIVED">Archived</option>
                  </>
                ) : statusOptions.map((status) => (
                  <option key={status} value={status}>{status.replaceAll("_", " ")}</option>
                ))}
              </select>
            </label>
          )}
          {isPropertyDirectory ? (
            <label className="landlord-directory-filter">
              <span>Type</span>
              <select
                value={recordPropertyFilter}
                onChange={(event) => setRecordPropertyFilter(event.currentTarget.value)}
              >
                <option value="all">All types</option>
                {propertyTypes.map((type) => (
                  <option key={type} value={type}>{type.replaceAll("_", " ")}</option>
                ))}
              </select>
            </label>
          ) : directoryProperties.length > 0 && (
            <label className="landlord-directory-filter">
              <span>Property</span>
              <select
                value={recordPropertyFilter}
                onChange={(event) => setRecordPropertyFilter(event.currentTarget.value)}
              >
                <option value="all">All properties</option>
                {directoryProperties.map((property) => (
                  <option key={property.value} value={property.value}>{property.label}</option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      <table className={`landlord-record-table${section === "Team" ? " is-team-table" : ""}${showOccupancy ? " is-tenant-directory" : ""}${isTenancyDirectory ? " is-tenancy-directory" : ""}${className ? ` ${className}` : ""}${showAmount ? " has-amount" : ""}${showStatus ? " has-status" : ""}${showActions ? " has-actions" : ""}`}>
        <thead>
          <tr>
            {section === "Team" ? (
              <>
                <th scope="col">Member</th>
                <th scope="col">Role</th>
                <th scope="col">Invited</th>
                <th scope="col">Status</th>
                {showActions && <th scope="col">Actions</th>}
              </>
            ) : (
              <>
                {(isPropertyDirectory || isTenantDirectory || isTenancyDirectory || isUnitDirectory || isLeaseDirectory)
                  ? sortableHeader(recordHeading, "name")
                  : <th scope="col">{recordHeading}</th>}
                {(isPropertyDirectory || isTenantDirectory || isUnitDirectory)
                  ? sortableHeader("Details", "details")
                  : isTenancyDirectory
                    ? sortableHeader("Dates", "dates")
                    : isLeaseDirectory
                      ? sortableHeader("Dates", "dates")
                  : <th scope="col">Details</th>}
                {showOccupancy && sortableHeader("Current unit", "location")}
                {isTenancyDirectory && sortableHeader("Unit", "location")}
                {showAmount && <th scope="col">{amountHeading}</th>}
                {showStatus && (isPropertyDirectory || isUnitDirectory || isTenancyDirectory || isLeaseDirectory
                  ? sortableHeader("Status", "status")
                  : <th scope="col">Status</th>)}
                {showActions && <th scope="col"><span className="visually-hidden">Actions</span></th>}
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {visibleRows.length === 0 ? (
            <tr>
              <td colSpan={section === "Team"
                ? 4 + (showActions ? 1 : 0)
                : 2 + (showOccupancy || isTenancyDirectory ? 1 : 0) + (showAmount ? 1 : 0) + (showStatus ? 1 : 0) + (showActions ? 1 : 0)}>
                No records match your search and filters.
              </td>
            </tr>
          ) : visibleRows.map((row, index) => {
        const id = typeof row.id === "string" ? row.id : `${section}-${index}`;
          const paymentProofId = stringValue(nested(row, "proofFile", "id"), "");
          const actionId =
            section === "Team" && typeof row.userId === "string"
              ? row.userId
              : typeof row.id === "string"
                ? row.id
                : null;
          const status = stringValue(row.status ?? row.deliveryStatus ?? row.documentStatus, "");
          const leaseChangeMessage =
            section === "Leases" && status === "CHANGES_REQUESTED"
              ? stringValue(
                  nested(row, "tenantLeaseOnboarding", "responseNote"),
                  "",
                ).trim()
              : "";
        const displayStatus = status || (
          section === "Expenses" || section === "Utilities"
            ? row.reversedAt ? "REVERSED" : "POSTED"
            : ""
        );
        const lines: Array<[string, string]> = [];
        const add = (label: string, value: unknown) => {
          if (value !== undefined && value !== null && value !== "") {
            lines.push([label, String(value)]);
          }
        };
        let heading: string = section;
        let detail = "";
        let occupancy = "Not yet assigned";
        let amountValue: unknown;

        if (section === "Properties") {
          heading = stringValue(row.name);
          detail = stringValue(row.address);
          add("Type", row.type);
          add("Owner", nested(row, "propertyOwner", "name"));
          add("Units", nested(row, "_count", "units"));
        } else if (section === "Units") {
          heading = `${stringValue(nested(row, "property", "name"))} · ${stringValue(row.unitNumber)}`;
          detail = stringValue(nested(row, "tenancies", "0", "tenant", "legalName"), "");
          add("Floor", row.floor);
          add("Bedrooms", row.bedrooms);
          add("Size", row.sizeSqm ? `${stringValue(row.sizeSqm)} m²` : undefined);
          add("Rent", formatAmount(row.rentAmount, currency));
          amountValue = row.depositAmount;
        } else if (section === "Tenants" && tenantMode === "tenancies") {
          heading = stringValue(nested(row, "tenant", "legalName"));
          detail = `${dateLabel(row.moveInDate)}${row.moveOutDate ? ` – ${dateLabel(row.moveOutDate)}` : ""}`;
          add("Deposit held", formatAmount(nested(row, "deposit", "heldBalance"), currency));
        } else if (section === "Tenants") {
          heading = stringValue(row.legalName);
          detail = stringValue(row.email ?? row.phone, "No contact information");
          occupancy = tenantOccupancy(row).label;
          add("Emergency contact", row.emergencyContactName);
          add("Phone", row.phone);
        } else if (section === "Leases") {
          heading = stringValue(nested(row, "tenancy", "tenant", "legalName"));
          detail = `${stringValue(nested(row, "tenancy", "unit", "property", "name"))} · ${stringValue(nested(row, "tenancy", "unit", "unitNumber"))}`;
          add("Term", `${dateLabel(row.startDate)} – ${dateLabel(row.endDate)}`);
          add("Rent", formatAmount(row.rentAmount, currency));
          amountValue = undefined;
          for (const documentRow of rowsFor({ docs: row.documents }, "docs")) {
            const fileId = stringValue(documentRow.fileId, "");
            if (fileId && onDownload) {
              lines.push(["Agreement", `${stringValue(documentRow.documentStatus)} · v${stringValue(documentRow.version)}`]);
            }
          }
        } else if (section === "Inspections") {
          heading = `${stringValue(row.type)} · ${stringValue(nested(row, "unit", "property", "name"))} / ${stringValue(nested(row, "unit", "unitNumber"))}`;
          detail = dateLabel(row.inspectedAt);
          add("Checklist items", Array.isArray(row.items) ? row.items.length : 0);
          add("Photos", Array.isArray(row.media) ? row.media.length : 0);
        } else if (section === "Rent & Deposits" && rentMode === "charges") {
          heading = `${stringValue(nested(row, "tenancy", "tenant", "legalName"))} · ${stringValue(row.period)}`;
          detail = `${stringValue(nested(row, "tenancy", "unit", "property", "name"))} / ${stringValue(nested(row, "tenancy", "unit", "unitNumber"))}`;
          add("Due", dateLabel(row.dueDate));
          add("Balance", formatAmount(row.balance, currency));
          amountValue = row.amount;
        } else if (section === "Rent & Deposits" && rentMode === "payments") {
          heading = stringValue(nested(row, "tenant", "legalName"), "Unassigned tenant");
          detail = `${stringValue(row.method)} · ${dateLabel(row.receivedAt)}`;
          add("Reference", row.reference);
          add("Allocation count", Array.isArray(row.allocations) ? row.allocations.length : 0);
          amountValue = row.amount;
        } else if (section === "Rent & Deposits") {
          heading = `${stringValue(nested(row, "tenancy", "tenant", "legalName"))} · ${stringValue(nested(row, "tenancy", "unit", "unitNumber"))}`;
          detail = `${stringValue(nested(row, "tenancy", "unit", "property", "name"))} · held ${formatAmount(row.heldBalance, currency)}`;
          add("Required", formatAmount(row.requiredAmount, currency));
          amountValue = undefined;
        } else if (section === "Expenses") {
          heading = `${stringValue(row.category)} · ${stringValue(nested(row, "property", "name"))}`;
          detail = `${dateLabel(row.date)}${row.supplier ? ` · ${stringValue(row.supplier)}` : ""}`;
          amountValue = row.amount;
        } else if (section === "Utilities") {
          heading = `${stringValue(row.utilityType)} · ${stringValue(nested(row, "property", "name"))}`;
          detail = `${stringValue(row.period)} · ${Array.isArray(row.allocations) ? row.allocations.length : 0} unit allocations`;
          amountValue = row.totalAmount;
        } else if (section === "Maintenance") {
          heading = `${stringValue(row.category)} · ${stringValue(nested(row, "unit", "property", "name"))} / ${stringValue(nested(row, "unit", "unitNumber"))}`;
          detail = stringValue(row.description);
          add("Priority", row.priority);
        } else if (section === "Notices") {
          heading = `${stringValue(row.type)} · ${stringValue(nested(row, "tenancy", "tenant", "legalName"))}`;
          detail = stringValue(row.reason);
          add("Issue date", dateLabel(row.issueDate));
          add("Effective date", dateLabel(row.effectiveDate));
        } else if (section === "Team") {
          heading = stringValue(nested(row, "user", "name"));
          detail = stringValue(nested(row, "user", "email"));
        } else if (section === "Settings") {
          heading = stringValue(row.action);
          detail = `${stringValue(row.entityType)} · ${stringValue(nested(row, "user", "name"), "System")}`;
          add("Date", dateLabel(row.createdAt));
        }

        return (
          <tr key={id}>
            <td>
              <div className={`landlord-record-main${section === "Properties" ? " is-property-record" : ""}${section === "Team" ? " is-team-record" : ""}`}>
                {section === "Properties" && organisationId && (
                  <OrganisationFileImage
                    organisationId={organisationId}
                    fileId={row.photoFileId}
                    alt={`${heading} property photo`}
                    className="landlord-record-photo-image"
                  />
                )}
                {section === "Team" && (
                  <TenantAvatar
                    className="landlord-directory-profile-icon"
                    fallbackIcon
                    name={heading}
                    organisationId={organisationId ?? ""}
                    profilePhotoFileId={stringValue(row.profilePhotoFileId, "")}
                  />
                )}
                <b>{heading}</b>
                {detail && !isTenancyDirectory && <span>{detail}</span>}
                {leaseChangeMessage && (
                  <span className="landlord-lease-request-text">
                    Tenant request: {leaseChangeMessage}
                  </span>
                )}
              </div>
            </td>
            {showOccupancy && <td>{occupancy}</td>}
            <td>
              {section === "Team"
                ? stringValue(row.role, "—").replaceAll("_", " ")
                : (
                  <div className="landlord-record-details">
                    {isTenancyDirectory && <small>{detail}</small>}
                    {lines.map(([label, value]) => <small key={label}>{label}: {value}</small>)}
                    {section === "Rent & Deposits" && rentMode === "payments" && Boolean(row.reversedAt) && (
                      <small className="landlord-reversal-note">Reversed: {stringValue(row.reversalReason)}</small>
                    )}
                    {section === "Expenses" && Boolean(row.reversedAt) && (
                      <small className="landlord-reversal-note">Reversed: {stringValue(row.reversalReason)}</small>
                    )}
                    {section === "Utilities" && Boolean(row.reversedAt) && (
                      <small className="landlord-reversal-note">Reversed: {stringValue(row.reversalReason)}</small>
                    )}
                    {section === "Rent & Deposits" && rentMode === "deposits" && Array.isArray(row.transactions) && (
                      <small>{row.transactions.map((transaction) => `${stringValue(nested(transaction, "type"))} ${formatAmount(nested(transaction, "amount"), currency)} (${dateLabel(nested(transaction, "date"))})`).join(" · ")}</small>
                    )}
                    {section === "Inspections" && Array.isArray(row.items) && row.items.map((item, itemIndex) => (
                      <small key={`${id}-item-${itemIndex}`}>{stringValue(nested(item, "area"))}: {stringValue(nested(item, "condition"))}{nested(item, "notes") ? ` — ${stringValue(nested(item, "notes"))}` : ""}</small>
                    ))}
                  </div>
                )}
            </td>
            {section === "Team" && <td>{dateLabel(row.invitedAt)}</td>}
            {isTenancyDirectory && (
              <td>
                {stringValue(nested(row, "unit", "property", "name"))}
                {" · "}
                {stringValue(nested(row, "unit", "unitNumber"))}
              </td>
            )}
            {showAmount && (
              <td className="landlord-record-amount">
                {amountValue !== undefined ? formatAmount(amountValue, currency) : "—"}
              </td>
            )}
            {showStatus && (
              <td>
                {displayStatus
                  ? <span className={`landlord-status-pill status-${displayStatus.toLowerCase()}`}>{displayStatus.replaceAll("_", " ")}</span>
                  : "—"}
              </td>
            )}
            {showActions && <td>
              <div className="landlord-record-actions">
              {section === "Team" && actionId && canEditTeamMember?.(row) && onEdit && (
                <button
                  className="landlord-icon-button"
                  type="button"
                  aria-label={`Edit ${stringValue(nested(row, "user", "name"), "team member")}`}
                  title="Edit team member"
                  onClick={() => onEdit(row)}
                >
                  <Pencil size={15} />
                </button>
              )}
              {section === "Team" && actionId && canRemoveTeamMember?.(row) && onRemove && (
                <button
                  className="landlord-icon-button landlord-team-remove-button"
                  type="button"
                  aria-label={`Remove ${stringValue(nested(row, "user", "name"), "team member")}`}
                  title="Remove team member"
                  onClick={() => onRemove(row)}
                >
                  <Trash2 size={15} />
                </button>
              )}
              {onEdit && typeof row.id === "string" && (
                (section === "Tenants" && tenantMode === "tenants") || section === "Units" ? (
                  <button
                    className="landlord-icon-button"
                    type="button"
                    aria-label={`Edit ${section === "Units" ? stringValue(row.unitNumber, "unit") : stringValue(row.legalName, "tenant")}`}
                    title={`Edit ${section === "Units" ? "unit" : "tenant"}`}
                    onClick={() => onEdit(row)}
                  >
                    <Pencil size={15} />
                  </button>
                ) : section !== "Team" ? (
                  <button className="landlord-text-action" type="button" onClick={() => onEdit(row)}>Edit</button>
                ) : null
              )}
              {section === "Rent & Deposits" && rentMode === "payments" && !row.reversedAt && onReverse && (
                <>
                  {onReceipt && typeof row.id === "string" && (
                    <button className="landlord-icon-button" type="button" aria-label="Download receipt" onClick={() => onReceipt(row.id as string)}><ArrowDownToLine size={15} /></button>
                  )}
                  {onReconcile &&
                    (typeof row.tenantId === "string" || typeof nested(row, "tenant", "id") === "string") &&
                    unallocatedPaymentAmount(row) > BigInt(0) && (
                      <button
                        className="landlord-text-action"
                        type="button"
                        onClick={() => onReconcile(row)}
                      >
                        Reconcile
                      </button>
                    )}
                  {typeof row.id === "string" && <button className="landlord-text-action" type="button" onClick={() => onReverse(`rent/payments/${row.id}/reverse`)}>Reverse</button>}
                </>
              )}
              {section === "Rent & Deposits" && rentMode === "charges" && status !== "VOID" && onReverse && typeof row.id === "string" && (
                <button className="landlord-text-action" type="button" onClick={() => onReverse(`rent/charges/${row.id}/void`)}>Void</button>
              )}
              {section === "Expenses" && !row.reversedAt && typeof row.id === "string" && onReverse && (
                <button className="landlord-text-action" type="button" onClick={() => onReverse(`expenses/${row.id}/reverse`)}>Reverse</button>
              )}
              {section === "Utilities" && !row.reversedAt && typeof row.id === "string" && onReverse && (
                <button className="landlord-text-action" type="button" onClick={() => onReverse(`utilities/${row.id}/reverse`)}>Reverse</button>
              )}
              {section === "Tenants" && tenantMode === "tenancies" && onMoveOut && ["ACTIVE", "UPCOMING"].includes(status) && (
                <button className="landlord-text-action" type="button" onClick={() => onMoveOut(row)}>Record move-out</button>
              )}
              {section === "Tenants" && tenantMode === "tenancies" && onMaintenanceAccess &&
                ["ACTIVE", "UPCOMING"].includes(status) && Boolean(nested(row, "tenant", "email")) && (
                  <button className="landlord-text-action" type="button" onClick={() => onMaintenanceAccess(row)}>
                    Send maintenance link
                  </button>
                )}
              {section === "Tenants" && tenantMode === "tenants" && onAssignUnit &&
                rowsFor(row, "tenancies").length === 0 && (
                  <button
                    className="landlord-icon-button"
                    type="button"
                    aria-label={`Find an available unit for ${stringValue(row.legalName, "tenant")}`}
                    title="Find an available unit"
                    onClick={() => onAssignUnit(row)}
                  >
                    <Search size={15} />
                  </button>
                )}
              {onArchive && typeof row.id === "string" &&
                ((section === "Units" && row.status !== "ARCHIVED") ||
                  (section === "Tenants" && tenantMode === "tenants" &&
                    rowsFor(row, "tenancies").length === 0)) && (
                  <button
                    className="landlord-icon-button landlord-team-remove-button"
                    type="button"
                    aria-label={`Archive ${section === "Units" ? stringValue(row.unitNumber, "unit") : stringValue(row.legalName, "tenant")}`}
                    title={`Archive ${section === "Units" ? "unit" : "tenant"}`}
                    onClick={() => onArchive(row)}
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              {section === "Leases" && onLeaseStatus && ["DRAFT", "ACTIVE"].includes(status) && (
                <select
                  aria-label="Update lease status"
                  value=""
                  onChange={(event) => {
                    if (event.currentTarget.value) onLeaseStatus(row, event.currentTarget.value);
                  }}
                >
                  <option value="">Update lease</option>
                  {status === "DRAFT" && <option value="ACTIVE">Activate (signed)</option>}
                  {status === "ACTIVE" && <option value="EXPIRED">Mark expired</option>}
                </select>
              )}
              {section === "Leases" && status === "CHANGES_REQUESTED" && onViewLeaseRequest && (
                <button
                  className="landlord-text-action"
                  type="button"
                  onClick={() => onViewLeaseRequest(row)}
                >
                  View request
                </button>
              )}
              {section === "Leases" && status === "PENDING_TENANT_REVIEW" && onResendLease && (
                <button className="landlord-text-action" type="button" onClick={() => onResendLease(row)}>
                  Edit &amp; resend
                </button>
              )}
              {section === "Leases" && onSignedAgreement &&
                nested(row, "tenantLeaseOnboarding", "responseAction") === "ACCEPTED" &&
                typeof nested(row, "tenantLeaseOnboarding", "responseAt") === "string" && (
                  <button
                    className="landlord-icon-button"
                    type="button"
                    aria-label="Download signed lease agreement"
                    title="Download signed lease agreement"
                    onClick={() => onSignedAgreement(row)}
                  >
                    <ArrowDownToLine size={15} />
                  </button>
                )}
              {(section === "Leases" || section === "Inspections") && onDownload && (
                <FileDownloadButtons row={row} section={section} onDownload={onDownload} />
              )}
              {section === "Rent & Deposits" && rentMode === "payments" && paymentProofId && onDownload && (
                <button className="landlord-icon-button" type="button" aria-label="Download payment proof" onClick={() => onDownload(paymentProofId)}>
                  <ArrowDownToLine size={15} />
                </button>
              )}
              {(section === "Expenses" || section === "Utilities") &&
                typeof row.evidenceFileId === "string" &&
                onDownload && (
                  <button className="landlord-icon-button" type="button" aria-label="Download evidence" onClick={() => onDownload(row.evidenceFileId as string)}>
                    <ArrowDownToLine size={15} />
                  </button>
                )}
            </div>
            </td>}
          </tr>
        );
      })}
        </tbody>
      </table>
    </div>
  );
}

function FileDownloadButtons({
  row,
  section,
  onDownload,
}: {
  row: ValueRecord;
  section: "Leases" | "Inspections";
  onDownload: (fileId: string) => void;
}) {
  const fileIds = section === "Leases"
    ? rowsFor({ values: row.documents }, "values").map((documentRow) => stringValue(documentRow.fileId, ""))
    : rowsFor({ values: row.media }, "values").map((mediaRow) => stringValue(mediaRow.fileId, ""));
  return (
    <>
      {fileIds.filter(Boolean).map((fileId) => (
        <button className="landlord-icon-button" key={fileId} type="button" aria-label="Download attachment" onClick={() => onDownload(fileId)}>
          <ArrowDownToLine size={15} />
        </button>
      ))}
    </>
  );
}

const inspectionChecklistAreas = [
  "Living room",
  "Bedroom",
  "Kitchen",
  "Bathroom",
  "Doors and windows",
  "Electrical systems",
  "Plumbing",
  "Other areas",
];

function InspectionWorkflowList({
  rows,
  inspectors,
  notifications,
  canManage,
  onSchedule,
  onStart,
  onSaveDraft,
  onSubmitReport,
  onReview,
  onCreateMaintenance,
  onDownload,
  requestText,
}: {
  rows: ValueRecord[];
  inspectors: ValueRecord[];
  notifications: ValueRecord[];
  canManage: boolean;
  onSchedule: (inspection: ValueRecord, scheduledAt: string, inspectorId: string) => Promise<boolean>;
  onStart: (inspection: ValueRecord) => Promise<void>;
  onSaveDraft: (
    inspection: ValueRecord,
    report: { reportNotes: string; items: ValueRecord[]; photos: File[] },
  ) => Promise<boolean>;
  onSubmitReport: (
    inspection: ValueRecord,
    report: { reportNotes: string; items: ValueRecord[]; photos: File[] },
  ) => Promise<boolean>;
  onReview: (inspection: ValueRecord, reviewNotes: string) => Promise<void>;
  onCreateMaintenance: (item: ValueRecord) => Promise<void>;
  onDownload: (fileId: string) => void;
  requestText: (request: TextRequest) => Promise<string | null>;
}) {
  const [reportingId, setReportingId] = useState("");
  const [reportNotes, setReportNotes] = useState("");
  const [findingArea, setFindingArea] = useState("");
  const [findingCondition, setFindingCondition] = useState("GOOD");
  const [findingNotes, setFindingNotes] = useState("");
  const [findings, setFindings] = useState<ValueRecord[]>([]);
  const [photos, setPhotos] = useState<File[]>([]);
  const [savingId, setSavingId] = useState("");
  const [scheduleId, setScheduleId] = useState("");
  const [scheduledAt, setScheduledAt] = useState(dateTimeLocalInput(new Date(Date.now() + 24 * 60 * 60 * 1000)));
  const [inspectorId, setInspectorId] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");

  function openReport(inspection: ValueRecord) {
    const inspectionId = stringValue(inspection.id, "");
    setReportingId(inspectionId);
    setReportNotes(stringValue(inspection.reportNotes, ""));
    setFindingArea("");
    setFindingCondition("GOOD");
    setFindingNotes("");
    const savedItems = rowsFor(inspection, "items");
    setFindings(savedItems.length
      ? savedItems.map((item) => ({
          area: stringValue(item.area),
          condition: stringValue(item.condition, "GOOD"),
          ...(item.notes ? { notes: stringValue(item.notes) } : {}),
        }))
      : inspectionChecklistAreas.map((area) => ({ area, condition: "GOOD" })));
    setPhotos([]);
  }

  async function saveDraft(inspection: ValueRecord) {
    const inspectionId = stringValue(inspection.id, "");
    if (!inspectionId || savingId) return;
    setSavingId(inspectionId);
    try {
      if (await onSaveDraft(inspection, {
        reportNotes: reportNotes.trim(),
        items: findings,
        photos,
      })) {
        setReportingId("");
      }
    } finally {
      setSavingId("");
    }
  }

  async function submitReport(inspection: ValueRecord) {
    const inspectionId = stringValue(inspection.id, "");
    if (!inspectionId || savingId) return;
    if (!findings.length && !reportNotes.trim()) return;
    setSavingId(inspectionId);
    try {
      const submitted = await onSubmitReport(inspection, {
        reportNotes: reportNotes.trim(),
        items: findings,
        photos,
      });
      if (submitted) setReportingId("");
    } finally {
      setSavingId("");
    }
  }

  const overdue = (inspection: ValueRecord) => {
    const status = stringValue(inspection.status, "");
    const scheduled = typeof inspection.scheduledAt === "string"
      ? new Date(inspection.scheduledAt)
      : null;
    return ["SCHEDULED", "IN_PROGRESS"].includes(status) &&
      scheduled !== null &&
      !Number.isNaN(scheduled.getTime()) &&
      scheduled.getTime() < Date.now();
  };
  const filteredRows = rows.filter((inspection) => {
    const status = stringValue(inspection.status, "");
    if (statusFilter === "PENDING") return status === "PENDING";
    if (statusFilter === "SCHEDULED") return status === "SCHEDULED" || status === "IN_PROGRESS";
    if (statusFilter === "COMPLETED") return status === "COMPLETED";
    if (statusFilter === "OVERDUE") return overdue(inspection);
    return true;
  });
  return (
    <div className="landlord-inspection-workflow">
      {notifications.length > 0 && (
        <div className="landlord-inspection-notifications">
          {notifications.map((notification) => {
            const payload = record(notification.payload);
            const actionUrl = stringValue(payload.actionUrl, "");
            const inspectionId = actionUrl.match(/[?&]inspection=([0-9a-f-]+)/i)?.[1];
            if (!inspectionId) return null;
            return (
              <button
                type="button"
                key={stringValue(notification.id)}
                onClick={() => document.getElementById(`inspection-${inspectionId}`)?.scrollIntoView({ behavior: "smooth", block: "center" })}
              >
                <BellRing size={14} />
                <span><strong>{stringValue(payload.title, "Inspection update")}</strong><small>{stringValue(payload.message)}</small></span>
                <span>{stringValue(payload.actionLabel, "View inspection")} →</span>
              </button>
            );
          })}
        </div>
      )}
      <div className="landlord-inspection-filters" role="tablist" aria-label="Filter inspections">
        {[
          ["ALL", "All"],
          ["PENDING", "Pending"],
          ["SCHEDULED", "Scheduled"],
          ["COMPLETED", "Completed"],
          ["OVERDUE", "Overdue"],
        ].map(([filter, label]) => (
          <button
            type="button"
            key={filter}
            className={statusFilter === filter ? "is-active" : ""}
            aria-pressed={statusFilter === filter}
            onClick={() => setStatusFilter(filter)}
          >
            {label}
          </button>
        ))}
      </div>
      {filteredRows.map((inspection) => {
        const inspectionId = stringValue(inspection.id, "");
        const status = stringValue(inspection.status, "SCHEDULED");
        const items = rowsFor(inspection, "items");
        const media = rowsFor(inspection, "media");
        const reporting = reportingId === inspectionId;
        const reviewNotes = stringValue(inspection.reviewNotes, "");
        const comments = rowsFor(inspection, "tenantComments");
        return (
          <article className="landlord-inspection-card" id={`inspection-${inspectionId}`} key={inspectionId}>
            <header>
              <div>
                <h3>{stringValue(inspection.type, "Inspection").replaceAll("_", " ")} · {stringValue(nested(inspection, "unit", "property", "name"))} / {stringValue(nested(inspection, "unit", "unitNumber"))}</h3>
                <p>{dateTimeLabel(inspection.scheduledAt ?? inspection.inspectedAt)} · Tenant: {stringValue(nested(inspection, "tenancy", "tenant", "legalName"), "Not linked")} · Inspector: {stringValue(nested(inspection, "inspector", "name"), "Not assigned")}</p>
              </div>
              <span className={`landlord-status-pill status-${overdue(inspection) ? "overdue" : status.toLowerCase()}`}>{overdue(inspection) ? "OVERDUE" : status.replaceAll("_", " ")}</span>
            </header>
            {Boolean(inspection.reportNotes) && <p className="landlord-inspection-notes">{stringValue(inspection.reportNotes)}</p>}
            {comments.length > 0 && (
              <section className="landlord-inspection-tenant-comments">
                <h4>Tenant review</h4>
                {comments.map((comment) => (
                  <article key={stringValue(comment.id)}>
                    <strong>{comment.isDispute ? `Concern · ${stringValue(nested(comment, "inspectionItem", "area"), "Report")}` : "Comment"} · {stringValue(nested(comment, "tenant", "legalName"), "Tenant")}</strong>
                    <p>{stringValue(comment.comment)}</p>
                    {Boolean(comment.resolutionNote) && <small>Resolution: {stringValue(comment.resolutionNote)}</small>}
                    {rowsFor(comment, "media").map((photo) => (
                      <button
                        className="landlord-text-action"
                        key={stringValue(photo.id)}
                        type="button"
                        onClick={() => onDownload(stringValue(photo.fileId, stringValue(nested(photo, "file", "id"))))}
                      >
                        {stringValue(nested(photo, "file", "fileName"), "View tenant photo")}
                      </button>
                    ))}
                  </article>
                ))}
              </section>
            )}
            {items.length > 0 && (
              <div className="landlord-inspection-findings">
                {items.map((item, index) => {
                  const linkedRequest = record(item.maintenanceRequest);
                  return (
                    <div className="landlord-inspection-finding" key={stringValue(item.id, `${inspectionId}-${index}`)}>
                      <div>
                        <strong>{stringValue(item.area)}</strong>
                        <span>{stringValue(item.condition).replaceAll("_", " ")}</span>
                        {Boolean(item.notes) && <p>{stringValue(item.notes)}</p>}
                      </div>
                      {["DAMAGED", "NEEDS_ATTENTION", "NEEDS_REPAIR"].includes(stringValue(item.condition)) && canManage && (
                        linkedRequest.id
                          ? <span className="landlord-inspection-linked">Maintenance request created</span>
                          : <button className="landlord-text-action" type="button" onClick={() => void onCreateMaintenance(item)}>Create maintenance request</button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {media.length > 0 && (
              <div className="landlord-inspection-media">
                {media.map((entry) => (
                  <button
                    className="landlord-text-action"
                    key={stringValue(entry.id)}
                    type="button"
                    onClick={() => onDownload(stringValue(entry.fileId, stringValue(nested(entry, "file", "id"))))}
                  >
                    {stringValue(nested(entry, "file", "fileName"), "View inspection photo")}
                  </button>
                ))}
              </div>
            )}
            {(status === "REPORT_SUBMITTED" || status === "AWAITING_TENANT_REVIEW" || status === "DISPUTED") && canManage && (
              <div className="landlord-inspection-review">
                {reviewNotes && <p>Review note: {reviewNotes}</p>}
                <button
                  className="dashboard-primary-button"
                  type="button"
                  disabled={savingId === inspectionId}
                  onClick={async () => {
                    const notes = await requestText({
                      title: status === "DISPUTED" ? "Resolve tenant concern" : "Review inspection report",
                      description: status === "DISPUTED"
                        ? "Explain how the tenant's concern was resolved."
                        : "Confirm the report and add any manager review notes.",
                      label: status === "DISPUTED" ? "Resolution note" : "Review notes (optional)",
                      multiline: true,
                    });
                    if (notes !== null) {
                      setSavingId(inspectionId);
                      try {
                        await onReview(inspection, notes.trim());
                      } finally {
                        setSavingId("");
                      }
                    }
                  }}
                >
                  {savingId === inspectionId ? "Saving…" : status === "DISPUTED" ? "Resolve concern and complete" : "Confirm report"}
                </button>
              </div>
            )}
            {canManage && status === "PENDING" && (
              scheduleId === inspectionId ? (
                <form
                  className="landlord-inspection-schedule-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void onSchedule(inspection, scheduledAt, inspectorId).then((saved) => {
                      if (saved) setScheduleId("");
                    });
                  }}
                >
                  <label>
                    <span>Inspection date and time</span>
                    <input type="datetime-local" required value={scheduledAt} onChange={(event) => setScheduledAt(event.currentTarget.value)} />
                  </label>
                  <label>
                    <span>Inspector</span>
                    <select value={inspectorId} onChange={(event) => setInspectorId(event.currentTarget.value)}>
                      <option value="">Keep assigned manager</option>
                      {inspectors
                        .filter((member) => member.status === "ACTIVE" && typeof member.userId === "string")
                        .map((member) => (
                          <option key={stringValue(member.userId)} value={stringValue(member.userId)}>
                            {stringValue(nested(member, "user", "name"), stringValue(nested(member, "user", "email")))}
                          </option>
                        ))}
                    </select>
                  </label>
                  <button className="dashboard-primary-button" type="submit">Save schedule</button>
                  <button className="landlord-text-action" type="button" onClick={() => setScheduleId("")}>Cancel</button>
                </form>
              ) : (
                <button
                  className="landlord-text-action"
                  type="button"
                  onClick={() => {
                    setScheduledAt(dateTimeLocalInput(new Date(Date.now() + 24 * 60 * 60 * 1000)));
                    setInspectorId(stringValue(inspection.inspectorId, ""));
                    setScheduleId(inspectionId);
                  }}
                >
                  Schedule inspection
                </button>
              )
            )}
            {canManage && status === "SCHEDULED" && (
              <button
                className="landlord-text-action"
                type="button"
                disabled={savingId === inspectionId}
                onClick={async () => {
                  setSavingId(inspectionId);
                  try {
                    await onStart(inspection);
                  } finally {
                    setSavingId("");
                  }
                }}
              >
                {savingId === inspectionId ? "Starting…" : "Start inspection"}
              </button>
            )}
            {canManage && status === "IN_PROGRESS" && (
              reporting ? (
                <form
                  className="landlord-inspection-report-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void submitReport(inspection);
                  }}
                >
                  <label>
                    <span>Report notes</span>
                    <textarea value={reportNotes} onChange={(event) => setReportNotes(event.currentTarget.value)} rows={3} />
                  </label>
                  {findings.map((item, index) => (
                    <div className="landlord-inspection-checklist-item" key={`${inspectionId}-${index}`}>
                      <strong>{stringValue(item.area)}</strong>
                      <select
                        aria-label={`${stringValue(item.area)} condition`}
                        value={stringValue(item.condition, "GOOD")}
                        onChange={(event) => {
                          const condition = event.currentTarget.value;
                          setFindings((current) => current.map((entry, entryIndex) =>
                            entryIndex === index
                              ? { ...entry, condition }
                              : entry,
                          ));
                        }}
                      >
                        <option value="GOOD">Good</option>
                        <option value="DAMAGED">Damaged</option>
                        <option value="NEEDS_ATTENTION">Needs attention</option>
                      </select>
                      <input
                        aria-label={`${stringValue(item.area)} observations`}
                        value={stringValue(item.notes, "")}
                        placeholder="Observations"
                        onChange={(event) => {
                          const notes = event.currentTarget.value;
                          setFindings((current) => current.map((entry, entryIndex) =>
                            entryIndex === index
                              ? { ...entry, notes }
                              : entry,
                          ));
                        }}
                      />
                    </div>
                  ))}
                  <div className="landlord-inspection-add-finding">
                    <label>
                      <span>Area</span>
                      <input value={findingArea} onChange={(event) => setFindingArea(event.currentTarget.value)} placeholder="e.g. Kitchen sink" />
                    </label>
                    <label>
                      <span>Condition</span>
                      <select value={findingCondition} onChange={(event) => setFindingCondition(event.currentTarget.value)}>
                        <option value="GOOD">Good</option>
                        <option value="DAMAGED">Damaged</option>
                        <option value="NEEDS_ATTENTION">Needs attention</option>
                      </select>
                    </label>
                    <label>
                      <span>Finding notes</span>
                      <input value={findingNotes} onChange={(event) => setFindingNotes(event.currentTarget.value)} />
                    </label>
                    <button
                      className="landlord-text-action"
                      type="button"
                      disabled={!findingArea.trim()}
                      onClick={() => {
                        setFindings((current) => [...current, {
                          area: findingArea.trim(),
                          condition: findingCondition,
                          ...(findingNotes.trim() ? { notes: findingNotes.trim() } : {}),
                        }]);
                        setFindingArea("");
                        setFindingNotes("");
                      }}
                    >
                      Add finding
                    </button>
                  </div>
                  {findings.length > 0 && <p>{findings.length} checklist item{findings.length === 1 ? "" : "s"} recorded</p>}
                  <label>
                    <span>Photos (up to 6)</span>
                    <input
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      type="file"
                      onChange={(event) => setPhotos(Array.from(event.currentTarget.files ?? []).slice(0, 6))}
                    />
                  </label>
                  <div className="landlord-inspection-report-actions">
                    <button className="landlord-text-action" type="button" onClick={() => setReportingId("")}>Cancel</button>
                    <button className="landlord-text-action" type="button" disabled={savingId === inspectionId} onClick={() => void saveDraft(inspection)}>
                      {savingId === inspectionId ? "Saving…" : "Save draft"}
                    </button>
                    <button className="dashboard-primary-button" type="submit" disabled={savingId === inspectionId || (!findings.length && !reportNotes.trim())}>
                      {savingId === inspectionId ? "Submitting…" : "Submit to tenant"}
                    </button>
                  </div>
                </form>
              ) : (
                <button className="landlord-text-action" type="button" onClick={() => openReport(inspection)}>
                  Record inspection report
                </button>
              )
            )}
          </article>
        );
      })}
      {!filteredRows.length && (
        <div className="landlord-inspection-empty">
          {rows.length ? "No inspections match this filter." : "No inspections yet. Active leases will receive move-in inspections automatically."}
        </div>
      )}
    </div>
  );
}

function maintenanceRequestSummary(description: string, fallback: string): string {
  const text = description.trim();
  const paragraphs = text.split(/\r?\n\s*\r?\n/);
  let title = paragraphs.length > 1 ? paragraphs[0] : text;
  title = title.split(/\s+(?:could you|can you|please|help me|i need|we need)\b/i)[0]
    .split(/[.!?](?:\s|$)/)[0]
    .trim();
  if (!title) return fallback;
  if (title.length > 48) {
    title = `${title.slice(0, 45).replace(/\s+\S*$/, "").trimEnd()}…`;
  }
  return title.charAt(0).toUpperCase() + title.slice(1);
}

function maintenanceStatusTransitions(status: string, role: string): string[] {
  const transitions: Record<string, string[]> = role === "MAINTENANCE_STAFF"
    ? {
        ASSIGNED: ["IN_PROGRESS"],
        IN_PROGRESS: ["COMPLETION_REPORTED"],
      }
    : {
        SUBMITTED: ["APPROVED", "REJECTED"],
        APPROVED: ["ASSIGNED", "REJECTED"],
      ASSIGNED: ["IN_PROGRESS"],
      IN_PROGRESS: ["COMPLETION_REPORTED"],
        COMPLETION_REPORTED: ["COMPLETED", "IN_PROGRESS"],
        COMPLETED: ["IN_PROGRESS"],
        REJECTED: [],
      };
  return transitions[status] ?? [];
}

function MaintenanceList({
  rows,
  members,
  onUpdate,
  requestText,
  role,
  onDownload,
}: {
  rows: ValueRecord[];
  members: ValueRecord[];
  onUpdate?: (row: ValueRecord, status: string, changes?: ValueRecord, invoice?: File, photos?: File[]) => void;
  requestText: (request: TextRequest) => Promise<string | null>;
  role: string;
  onDownload?: (fileId: string) => void;
}) {
  const [invoiceFiles, setInvoiceFiles] = useState<Record<string, File>>({});
  const [completionFiles, setCompletionFiles] = useState<Record<string, File[]>>({});
  const [selectedRequest, setSelectedRequest] = useState<ValueRecord | null>(null);
  const [recordSearch, setRecordSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [propertyFilter, setPropertyFilter] = useState("all");
  if (!rows.length) return null;
  const properties = [...new Map(rows.flatMap((row) => {
    const property = relatedProperty(row);
    const id = stringValue(property.id, "");
    return id ? [[id, stringValue(property.name)] as const] : [];
  })).entries()].sort((left, right) => left[1].localeCompare(right[1]));
  const statuses = [...new Set(rows.map((row) => stringValue(row.status, "")))]
    .filter(Boolean)
    .sort((left, right) => left.localeCompare(right));
  const search = recordSearch.trim().toLocaleLowerCase();
  const visibleRows = rows.filter((row) => {
    if (statusFilter !== "all" && row.status !== statusFilter) return false;
    if (propertyFilter !== "all" && stringValue(relatedProperty(row).id, "") !== propertyFilter) return false;
    return !search || recordSearchValues(row).some((value) => value.toLocaleLowerCase().includes(search));
  });
  async function updateRequestStatus(row: ValueRecord, nextStatus: string) {
    const currentStatus = stringValue(row.status, "");
    const needsReason =
      role !== "MAINTENANCE_STAFF" &&
      (nextStatus === "REJECTED" ||
        nextStatus === "IN_PROGRESS" &&
          ["COMPLETION_REPORTED", "COMPLETED"].includes(currentStatus));
    const reason = needsReason
      ? await requestText({
          title: nextStatus === "REJECTED" ? "Reject maintenance request" : "Return request to in progress",
          description: nextStatus === "REJECTED"
            ? "Explain why this request cannot be approved. The tenant will see this reason."
            : "Explain what still needs attention. The tenant will see this update.",
          label: "Reason for tenant",
          multiline: true,
          required: true,
        })
      : null;
    if (needsReason && !reason?.trim()) return;
    onUpdate?.(row, nextStatus, reason?.trim() ? { managerNote: reason.trim() } : undefined);
  }
  return (
    <div className="landlord-record-table-wrap">
      <div className="landlord-directory-controls">
        <label className="landlord-directory-search">
          <Search size={16} aria-hidden="true" />
          <span className="visually-hidden">Search maintenance requests</span>
          <input
            type="search"
            placeholder="Search request, unit, tenant, or description…"
            value={recordSearch}
            onChange={(event) => setRecordSearch(event.currentTarget.value)}
          />
        </label>
        <label className="landlord-directory-filter">
          <span>Status</span>
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.currentTarget.value)}>
            <option value="all">All statuses</option>
            {statuses.map((status) => <option key={status} value={status}>{status.replaceAll("_", " ")}</option>)}
          </select>
        </label>
        {properties.length > 0 && (
          <label className="landlord-directory-filter">
            <span>Property</span>
            <select value={propertyFilter} onChange={(event) => setPropertyFilter(event.currentTarget.value)}>
              <option value="all">All properties</option>
              {properties.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
        )}
      </div>
      <table className="landlord-record-table landlord-maintenance-table">
        <thead>
          <tr>
            <th scope="col">Request</th>
            <th scope="col">Details</th>
            <th scope="col">Status</th>
            <th scope="col">Actions</th>
          </tr>
        </thead>
        <tbody>
          {visibleRows.length === 0 ? (
            <tr><td colSpan={4}>No requests match your search and filters.</td></tr>
          ) : visibleRows.map((row, index) => {
        const status = stringValue(row.status);
            const nextStatuses = maintenanceStatusTransitions(status, role).filter(
              (nextStatus) =>
                role === "MAINTENANCE_STAFF" ||
                !["ASSIGNED", "COMPLETION_REPORTED"].includes(nextStatus),
            );
        return (
          <tr key={stringValue(row.id, String(index))}>
            <td>
              <div className="landlord-record-main">
                <b>{stringValue(row.category)} · {stringValue(nested(row, "unit", "unitNumber"))}</b>
                <span>{stringValue(row.description)}</span>
              </div>
            </td>
            <td>
              <div className="landlord-record-details">
                <small>
                  {stringValue(row.priority)} · {dateLabel(row.createdAt)} · Assigned to: {stringValue(nested(row, "assignedTo", "name"), "unassigned")}
                  {Boolean(nested(row, "assignedTo", "phone")) && ` · ${stringValue(nested(row, "assignedTo", "phone"))}`}
                  {Boolean(nested(row, "assignedTo", "email")) && ` · ${stringValue(nested(row, "assignedTo", "email"))}`}
                </small>
                {Boolean(row.resolutionNotes) && <small>Resolution: {stringValue(row.resolutionNotes)}</small>}
                {Array.isArray(row.media) && row.media.length > 0 && (
                  <div className="landlord-maintenance-media">
                    {rowsFor(row, "media").map((media) => (
                      <button
                        className="landlord-text-action"
                        key={stringValue(media.id)}
                        type="button"
                        onClick={() => onDownload?.(stringValue(nested(media, "file", "id"), stringValue(media.fileId)))}
                      >
                        {stringValue(nested(media, "file", "fileName"), "View photo")}
                      </button>
                    ))}
                  </div>
                )}
                {Array.isArray(row.activities) && row.activities.length > 0 && (
                  <details className="landlord-maintenance-history">
                    <summary>Activity history ({rowsFor(row, "activities").length})</summary>
                    {rowsFor(row, "activities").map((activity) => (
                      <small key={stringValue(activity.id)}>
                        {dateLabel(activity.createdAt)} · {stringValue(activity.actorLabel)} · {stringValue(activity.action).replaceAll("_", " ")}
                        {Boolean(activity.details) && ` · ${stringValue(activity.details)}`}
                      </small>
                    ))}
                  </details>
                )}
              </div>
            </td>
            <td><span className={`landlord-status-pill status-${status.toLowerCase()}`}>{status.replaceAll("_", " ")}</span></td>
            <td>
              <div className="landlord-record-actions">
              <button className="landlord-text-action" type="button" onClick={() => setSelectedRequest(row)}>
                Review details
              </button>
              {onUpdate && role !== "MAINTENANCE_STAFF" && ["APPROVED", "ASSIGNED"].includes(status) && (
                <select
                  aria-label="Assign maintenance request"
                  value=""
                  onChange={(event) => {
                    if (event.currentTarget.value) onUpdate(row, "ASSIGNED", { assignedToUserId: event.currentTarget.value });
                  }}
                >
                  <option value="">Assign to team member</option>
                  {members
                    .filter((member) => member.status === "ACTIVE" && member.role === "MAINTENANCE_STAFF" && typeof member.userId === "string")
                    .map((member) => (
                      <option key={stringValue(member.userId)} value={stringValue(member.userId)}>
                        {stringValue(nested(member, "user", "name"), stringValue(nested(member, "user", "email")))}
                        {Boolean(nested(member, "user", "phone")) && ` · ${stringValue(nested(member, "user", "phone"))}`}
                      </option>
                    ))}
                </select>
              )}
              {onUpdate && nextStatuses.length > 0 &&
                (role !== "MAINTENANCE_STAFF" || status === "ASSIGNED") && (
                <select aria-label="Update maintenance status" value="" onChange={(event) => {
                  if (event.currentTarget.value) void updateRequestStatus(row, event.currentTarget.value);
                }}>
                  <option value="">Next action</option>
                  {nextStatuses.map((next) => <option key={next} value={next}>{next.replaceAll("_", " ")}</option>)}
                </select>
              )}
              {onUpdate && role !== "MAINTENANCE_STAFF" && status !== "COMPLETED" && status !== "REJECTED" && (
                <button
                  className="landlord-text-action"
                  type="button"
                  onClick={async () => {
                    const estimatedCost = await requestText({
                      title: "Set repair estimate",
                      description: "Enter the estimated cost for this maintenance request.",
                      label: "Estimated cost",
                      type: "number",
                    });
                    if (estimatedCost?.trim()) onUpdate(row, status, { estimatedCost });
                  }}
                >
                  Set estimate
                </button>
              )}
              {onUpdate && status === "IN_PROGRESS" && (
                <>
                  <label className="landlord-field landlord-maintenance-invoice">
                    <span>Completion photos (optional)</span>
                    <input
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      type="file"
                      onChange={(event) => {
                        const requestId = stringValue(row.id, "");
                        const files = Array.from(event.currentTarget.files ?? []).slice(0, 6);
                        if (requestId) {
                          setCompletionFiles((current) => ({
                            ...current,
                            [requestId]: files,
                          }));
                        }
                      }}
                    />
                  </label>
                  <button
                    className="landlord-text-action"
                    type="button"
                    onClick={async () => {
                      const resolutionNotes = await requestText({
                        title: "Report completed work",
                        description: "Describe the repair completed. A manager will verify it before it is marked done.",
                        label: "Completion notes",
                        multiline: true,
                      });
                      if (resolutionNotes?.trim()) {
                        onUpdate(
                          row,
                          "COMPLETION_REPORTED",
                          { resolutionNotes: resolutionNotes.trim() },
                          undefined,
                          completionFiles[stringValue(row.id, "")] ?? [],
                        );
                      }
                    }}
                  >
                    Report completion
                  </button>
                </>
              )}
              {onUpdate && role !== "MAINTENANCE_STAFF" && status === "COMPLETION_REPORTED" && (
                <>
                  <label className="landlord-field landlord-maintenance-invoice">
                    <span>Invoice (optional)</span>
                    <input
                      accept="application/pdf,image/jpeg,image/png,image/webp"
                      type="file"
                      onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        const requestId = stringValue(row.id, "");
                        if (file && requestId) setInvoiceFiles((current) => ({ ...current, [requestId]: file }));
                      }}
                    />
                  </label>
                  <button
                    className="landlord-text-action"
                    type="button"
                    onClick={async () => {
                      const invoice = invoiceFiles[stringValue(row.id, "")];
                      const actualCost = await requestText({
                        title: "Verify maintenance completion",
                        description: "Enter the final cost if available. The manager's verification will mark this request complete.",
                        label: "Actual cost",
                        type: "number",
                        required: !!invoice,
                      });
                      if (actualCost !== null) {
                        onUpdate(row, "COMPLETED", {
                          ...(actualCost.trim() ? { actualCost: actualCost.trim() } : {}),
                        }, invoice);
                      }
                    }}
                  >
                    Verify completion
                  </button>
                </>
              )}
            </div>
            </td>
          </tr>
        );
      })}
        </tbody>
      </table>
      {selectedRequest && (
        <div
          className="landlord-maintenance-drawer-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSelectedRequest(null);
          }}
        >
          <section className="landlord-maintenance-detail-drawer" role="dialog" aria-modal="true" aria-labelledby="maintenance-detail-title">
            <header>
              <div>
                <span>Maintenance request · {stringValue(nested(selectedRequest, "unit", "property", "name"))} / Unit {stringValue(nested(selectedRequest, "unit", "unitNumber"))}</span>
                <h2 id="maintenance-detail-title">{stringValue(selectedRequest.category)}</h2>
              </div>
              <button className="landlord-icon-button" type="button" aria-label="Close request details" onClick={() => setSelectedRequest(null)}><X size={17} /></button>
            </header>
            <div className="landlord-maintenance-detail-body">
              <div className="landlord-maintenance-detail-summary">
                <span className={`landlord-status-pill status-${stringValue(selectedRequest.status).toLowerCase()}`}>{stringValue(selectedRequest.status).replaceAll("_", " ")}</span>
                <span>{stringValue(selectedRequest.priority)} priority · Submitted {dateLabel(selectedRequest.createdAt)}</span>
              </div>
              <section><h3>Issue description</h3><p>{stringValue(selectedRequest.description)}</p></section>
              <section>
                <h3>Tenant and technician</h3>
                <p>Tenant: {stringValue(nested(selectedRequest, "tenant", "legalName"), "Not linked")}</p>
                <p>Assigned to: {stringValue(nested(selectedRequest, "assignedTo", "name"), "Unassigned")}</p>
                {Boolean(nested(selectedRequest, "assignedTo", "phone")) && <p>Phone: {stringValue(nested(selectedRequest, "assignedTo", "phone"))}</p>}
                {Boolean(nested(selectedRequest, "assignedTo", "email")) && <p>Email: {stringValue(nested(selectedRequest, "assignedTo", "email"))}</p>}
              </section>
              {Boolean(selectedRequest.resolutionNotes) && (
                <section><h3>Completion report</h3><p>{stringValue(selectedRequest.resolutionNotes)}</p></section>
              )}
              {Array.isArray(selectedRequest.media) && (
                <section>
                  <h3>Photos and attachments</h3>
                  <div className="landlord-inspection-media">
                    {rowsFor(selectedRequest, "media").map((media) => (
                      <button
                        className="landlord-text-action"
                        key={stringValue(media.id)}
                        type="button"
                        onClick={() => onDownload?.(stringValue(nested(media, "file", "id"), stringValue(media.fileId)))}
                      >
                        {stringValue(nested(media, "file", "fileName"), "View photo")} · {stringValue(media.stage).toLowerCase()}
                      </button>
                    ))}
                    {!rowsFor(selectedRequest, "media").length && <p>No photos attached.</p>}
                  </div>
                </section>
              )}
              <section>
                <h3>Activity history</h3>
                <div className="landlord-maintenance-history">
                  {rowsFor(selectedRequest, "activities").map((activity) => (
                    <small key={stringValue(activity.id)}>
                      {dateLabel(activity.createdAt)} · {stringValue(activity.actorLabel)} · {stringValue(activity.action).replaceAll("_", " ")}
                      {Boolean(activity.details) && ` · ${stringValue(activity.details)}`}
                    </small>
                  ))}
                  {!rowsFor(selectedRequest, "activities").length && <p>No activity recorded.</p>}
                </div>
              </section>
            </div>
            <footer>
              {selectedRequest.status === "COMPLETION_REPORTED" && role !== "MAINTENANCE_STAFF"
                ? "Review the completion report, then verify completion from the request actions."
                : "Use the request actions to approve, assign, or update the work status."}
            </footer>
          </section>
        </div>
      )}
    </div>
  );
}

function ReportView({
  report,
  currency,
  from,
  to,
  ownerId,
  owners,
  canFilterByOwner,
  onDateChange,
  onOwnerChange,
  onApply,
}: {
  report: ValueRecord;
  currency: string;
  from: string;
  to: string;
  ownerId: string;
  owners: ValueRecord[];
  canFilterByOwner: boolean;
  onDateChange: (name: string, value: string) => void;
  onOwnerChange: (value: string) => void;
  onApply: () => void;
}) {
  const rent = record(report.rent);
  const expenses = record(report.expenses);
  const deposits = record(report.deposits);
  const occupancy = record(report.occupancy);
  const period = record(report.period);
  const sources = record(report.sources);
  const incomeSources = rowsFor(sources, "income");
  const expenseSources = rowsFor(sources, "expenses");
  const displayedFrom = from || stringValue(period.from, "");
  const displayedTo = to || stringValue(period.to, "");
  function paymentLocation(payment: ValueRecord) {
    const locations = [
      [stringValue(payment.propertyName, ""), payment.unitNumber ? `Unit ${stringValue(payment.unitNumber)}` : ""]
        .filter(Boolean)
        .join(" · "),
      ...rowsFor(payment, "allocations").map((allocation) =>
        [
          stringValue(allocation.propertyName, ""),
          allocation.unitNumber ? `Unit ${stringValue(allocation.unitNumber)}` : "",
        ]
          .filter(Boolean)
          .join(" · "),
      ),
    ].filter(Boolean);
    return [...new Set(locations)].join(", ") || "No tenancy linked";
  }
  const metrics = [
    ["Rent charged", formatAmount(rent.charged, currency)],
    ["Cash recorded", formatAmount(rent.collected, currency)],
    ["Allocated to charges", formatAmount(rent.appliedToCharges, currency)],
    ["Unapplied receipts", formatAmount(rent.unapplied, currency)],
    ["Outstanding balance", formatAmount(rent.outstanding, currency)],
    ["Total expenses", formatAmount(expenses.total, currency)],
    ["Deposits held (not income)", formatAmount(deposits.held, currency)],
    ["Occupancy", `${stringValue(occupancy.occupied, "0")} / ${stringValue(occupancy.total, "0")}`],
  ];
  function downloadCsv() {
    const rows = [
      ["Metric", "Value", "Currency"],
      ["Rent charged", String(rent.charged ?? 0), currency],
      ["Cash received", String(rent.collected ?? 0), currency],
      ["Applied to rent charges", String(rent.appliedToCharges ?? 0), currency],
      ["Unapplied receipts", String(rent.unapplied ?? 0), currency],
      ["Outstanding rent", String(rent.outstanding ?? 0), currency],
      ["Expenses", String(expenses.total ?? 0), currency],
      ["Deposits held (separate liability)", String(deposits.held ?? 0), currency],
      [],
      ["Income sources"],
      ["Received", "Tenant", "Property / unit", "Method", "Reference", "Amount", "Currency"],
      ...incomeSources.map((payment) => [
        dateLabel(payment.receivedAt),
        stringValue(payment.tenantName, "Unassigned tenant"),
        paymentLocation(payment),
        stringValue(payment.method, "—").replaceAll("_", " "),
        stringValue(payment.reference, "—"),
        String(payment.amount ?? 0),
        currency,
      ]),
      [],
      ["Expense sources"],
      ["Date", "Type", "Category", "Property / unit", "Tenant", "Supplier", "Amount", "Currency"],
      ...expenseSources.map((expense) => [
        dateLabel(expense.date),
        stringValue(expense.sourceType, "Expense"),
        stringValue(expense.category, "—"),
        [
          stringValue(expense.propertyName, ""),
          expense.unitNumber ? `Unit ${stringValue(expense.unitNumber)}` : "",
        ].filter(Boolean).join(" · ") || "—",
        stringValue(expense.tenantName, "—"),
        stringValue(expense.supplier, "—"),
        String(expense.amount ?? 0),
        currency,
      ]),
    ];
    const csv = rows.map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "propease-financial-report.csv";
    link.click();
    URL.revokeObjectURL(url);
  }
  return (
    <section className="landlord-panel">
      <div className="landlord-panel-heading">
        <div><h2>Financial summary</h2><p>Cash received and rent allocations are shown separately so totals reconcile.</p></div>
        <button className="dashboard-secondary-button" type="button" onClick={downloadCsv}><ArrowDownToLine size={15} /> Export CSV</button>
      </div>
      <div className="landlord-date-filters">
        {canFilterByOwner && (
          <label className="landlord-field">
            <span>Property owner</span>
            <select value={ownerId} onChange={(event) => onOwnerChange(event.currentTarget.value)}>
              <option value="">All owners</option>
              {owners.map((owner) => (
                <option key={stringValue(owner.id)} value={stringValue(owner.id)}>
                  {stringValue(owner.name)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="landlord-field"><span>From</span><input type="date" value={displayedFrom} onChange={(event) => onDateChange("from", event.currentTarget.value)} /></label>
        <label className="landlord-field"><span>To</span><input type="date" value={displayedTo} onChange={(event) => onDateChange("to", event.currentTarget.value)} /></label>
        <button className="dashboard-primary-button" type="button" onClick={onApply}>Apply period</button>
      </div>
      <div className="landlord-report-grid">
        {metrics.map(([label, value]) => <article className="landlord-report-card" key={label}><span>{label}</span><b>{value}</b></article>)}
      </div>
      <div className="landlord-report-source-panels">
        <section className="landlord-report-source-panel">
          <div className="landlord-report-source-heading">
            <div>
              <h3>Income sources</h3>
              <p>Recorded tenant payments included in cash received.</p>
            </div>
            <span>{incomeSources.length} {incomeSources.length === 1 ? "payment" : "payments"}</span>
          </div>
          <div className="landlord-record-table-wrap">
            <table className="landlord-record-table landlord-report-source-table">
              <thead>
                <tr>
                  <th scope="col">Received</th>
                  <th scope="col">Tenant</th>
                  <th scope="col">Property / unit</th>
                  <th scope="col">Method / reference</th>
                  <th scope="col">Amount</th>
                </tr>
              </thead>
              <tbody>
                {incomeSources.length ? incomeSources.map((payment) => (
                  <tr key={stringValue(payment.id)}>
                    <td>{dateLabel(payment.receivedAt)}</td>
                    <td>{stringValue(payment.tenantName, "Unassigned tenant")}</td>
                    <td>{paymentLocation(payment)}</td>
                    <td>
                      {stringValue(payment.method, "—").replaceAll("_", " ")}
                      {payment.reference ? ` · ${stringValue(payment.reference)}` : ""}
                    </td>
                    <td>{formatAmount(payment.amount, currency)}</td>
                  </tr>
                )) : (
                  <tr><td colSpan={5}>No payments were recorded for this reporting period.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
        <section className="landlord-report-source-panel">
          <div className="landlord-report-source-heading">
            <div>
              <h3>Expense sources</h3>
              <p>Property and maintenance costs included in total expenses.</p>
            </div>
            <span>{expenseSources.length} {expenseSources.length === 1 ? "expense" : "expenses"}</span>
          </div>
          <div className="landlord-record-table-wrap">
            <table className="landlord-record-table landlord-report-source-table">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Source / category</th>
                  <th scope="col">Property / unit</th>
                  <th scope="col">Tenant / supplier</th>
                  <th scope="col">Amount</th>
                </tr>
              </thead>
              <tbody>
                {expenseSources.length ? expenseSources.map((expense) => (
                  <tr key={`${stringValue(expense.sourceType)}-${stringValue(expense.id)}`}>
                    <td>{dateLabel(expense.date)}</td>
                    <td>
                      <strong>{stringValue(expense.category, "Expense")}</strong>
                      <small>{stringValue(expense.sourceType, "Expense")}</small>
                    </td>
                    <td>
                      {stringValue(expense.propertyName, "—")}
                      {expense.unitNumber ? ` · Unit ${stringValue(expense.unitNumber)}` : ""}
                    </td>
                    <td>
                      {stringValue(expense.tenantName, stringValue(expense.supplier, "—"))}
                      {expense.tenantName && expense.supplier ? ` · ${stringValue(expense.supplier)}` : ""}
                    </td>
                    <td>{formatAmount(expense.amount, currency)}</td>
                  </tr>
                )) : (
                  <tr><td colSpan={5}>No expenses were recorded for this reporting period.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </section>
  );
}

function SubscriptionView({
  data,
  currency,
  saving,
  canPay,
  onChoosePlan,
  onSubmitPayment,
}: {
  data: ValueRecord;
  currency: string;
  saving: boolean;
  canPay: boolean;
  onChoosePlan: (slug: string, cycle: string) => void;
  onSubmitPayment: (
    invoiceId: string,
    payment: { method: string; reference: string; amount: string; proof: File },
  ) => void;
}) {
  const subscription = record(data.subscription);
  const plan = record(subscription.plan);
  const plans = rowsFor(data, "plans");
  const invoices = rowsFor(subscription, "invoices");
  const activeUnits = Number(data.activeUnits ?? 0);
  const unitLimit = Number(plan.unitLimit ?? 0);
  const usagePercent = unitLimit > 0 ? Math.round((activeUnits / unitLimit) * 100) : 0;
  const statusClass = stringValue(subscription.status, "unknown").toLowerCase().replaceAll("_", "-");
  const [cycle, setCycle] = useState("MONTHLY");
  const [paymentInvoice, setPaymentInvoice] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("MOBILE_MONEY");
  const [paymentReference, setPaymentReference] = useState("");
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentProof, setPaymentProof] = useState<File | null>(null);
  return (
    <div className="landlord-subscription-page">
      <section className="landlord-panel landlord-subscription-overview" aria-labelledby="subscription-overview-title">
        <div className="landlord-subscription-banner">
          <div>
            <span className="landlord-subscription-eyebrow">CURRENT SUBSCRIPTION</span>
            <h2 id="subscription-overview-title">{stringValue(plan.name)}</h2>
            <p>Manage the plan and capacity for your rental portfolio.</p>
          </div>
          <span className={`landlord-subscription-status status-${statusClass}`}>
            {stringValue(subscription.status, "Unknown").replaceAll("_", " ")}
          </span>
        </div>
        <div className="landlord-subscription-metrics">
          <div><span>Active units</span><strong>{activeUnits}</strong><small>Non-archived rental units</small></div>
          <div><span>Plan capacity</span><strong>{unitLimit > 0 ? `${unitLimit} units` : "No limit"}</strong><small>Included in your current plan</small></div>
          <div><span>Next billing date</span><strong>{dateLabel(subscription.nextBillingDate)}</strong><small>Trial or renewal date</small></div>
        </div>
        {unitLimit > 0 && (
          <div className={`landlord-subscription-usage${activeUnits > unitLimit ? " is-over-limit" : ""}`}>
            <div className="landlord-subscription-usage-heading">
              <span>Rental unit usage</span>
              <strong>{activeUnits} of {unitLimit} units <small>({usagePercent}%)</small></strong>
            </div>
            <div
              className={`landlord-subscription-progress${activeUnits > unitLimit ? " is-over-limit" : ""}`}
              role="progressbar"
              aria-label="Rental unit usage"
              aria-valuenow={Math.min(activeUnits, unitLimit)}
              aria-valuemin={0}
              aria-valuemax={unitLimit}
              aria-valuetext={`${activeUnits} of ${unitLimit} units`}
            >
              <span style={{ width: `${Math.min(usagePercent, 100)}%` }} />
            </div>
            <p>{activeUnits > unitLimit
              ? "Your portfolio is above this plan’s unit allowance. Choose a plan with more capacity."
              : "Unit limits count all non-archived units in this organisation."}</p>
          </div>
        )}
      </section>
      <section className="landlord-panel landlord-plans-panel" aria-labelledby="subscription-plans-title">
        <div className="landlord-panel-heading landlord-plans-heading">
          <div><h2 id="subscription-plans-title">Plans & pricing</h2><p>Compare unit capacity and choose a billing cycle.</p></div>
          <label className="landlord-field landlord-billing-cycle"><span>Billing cycle</span><select aria-label="Billing cycle" value={cycle} onChange={(event) => setCycle(event.currentTarget.value)}><option value="MONTHLY">Monthly</option><option value="ANNUAL">Annual</option></select></label>
        </div>
        <div className="landlord-plan-grid">
          {plans.filter((item) => item.slug !== "free-trial").map((item) => (
            <article className={`landlord-plan-card${item.slug === plan.slug ? " is-current" : ""}`} key={stringValue(item.id)}>
              <div className="landlord-plan-card-heading">
                <h3>{stringValue(item.name)}</h3>
                {item.slug === plan.slug && <span>Current plan</span>}
              </div>
              <div className="landlord-plan-price">
                <strong>{item.slug === "enterprise" ? "Custom" : formatAmount(cycle === "ANNUAL" ? item.annualPrice : item.monthlyPrice, currency)}</strong>
                {item.slug !== "enterprise" && <span>/ {cycle === "ANNUAL" ? "year" : "month"}</span>}
              </div>
              <p>{item.unitLimit ? `Up to ${stringValue(item.unitLimit)} active units` : "For 51+ active units"}</p>
              <button className="dashboard-secondary-button" disabled={saving || item.slug === "enterprise"} onClick={() => onChoosePlan(stringValue(item.slug), cycle)} type="button">
                {item.slug === "enterprise" ? "Contact PropEase" : "Create invoice"}
              </button>
            </article>
          ))}
        </div>
      </section>
      <section className="landlord-panel landlord-subscription-invoices" aria-labelledby="subscription-invoices-title">
        <div className="landlord-panel-heading">
          <div><h2 id="subscription-invoices-title">Invoices</h2><p>PropEase subscription invoices are separate from tenant rent.</p></div>
          <span className="landlord-subscription-invoice-count">{invoices.length} {invoices.length === 1 ? "invoice" : "invoices"}</span>
        </div>
        {invoices.length ? invoices.map((invoice, index) => (
          <div className="landlord-subscription-invoice-group" key={stringValue(invoice.id, String(index))}>
            <article className="landlord-record-card landlord-subscription-invoice">
              <div className="landlord-record-main"><b>{stringValue(invoice.invoiceNumber)} · {formatAmount(invoice.amount, currency)}</b><span>{stringValue(nested(invoice, "plan", "name"), "Plan")} · due {dateLabel(invoice.dueDate)}</span>
                {rowsFor({ payments: invoice.payments }, "payments").map((payment, paymentIndex) => (
                  <small key={stringValue(payment.id, String(paymentIndex))}>
                    {stringValue(payment.verificationStatus)} · {stringValue(payment.method)} · {stringValue(payment.reference)}
                  </small>
                ))}
              </div>
              <div className="landlord-record-actions">
                <span className="landlord-status-pill">{stringValue(invoice.status)}</span>
                {canPay && ["OPEN", "OVERDUE"].includes(stringValue(invoice.status)) && typeof invoice.id === "string" && (
                  <button className="landlord-text-action" type="button" onClick={() => {
                    setPaymentInvoice(invoice.id as string);
                    setPaymentAmount(stringValue(invoice.amount, ""));
                    setPaymentReference("");
                    setPaymentProof(null);
                  }}>Submit payment proof</button>
                )}
              </div>
            </article>
            {paymentInvoice === invoice.id && (
              <form className="landlord-subscription-payment" onSubmit={(event) => {
                event.preventDefault();
                if (!paymentProof || typeof invoice.id !== "string") return;
                onSubmitPayment(invoice.id, {
                  method: paymentMethod,
                  reference: paymentReference,
                  amount: paymentAmount,
                  proof: paymentProof,
                });
                setPaymentInvoice("");
              }}>
                <label className="landlord-field"><span>Payment method</span><select value={paymentMethod} onChange={(event) => setPaymentMethod(event.currentTarget.value)}><option value="MOBILE_MONEY">Mobile Money</option><option value="BANK_TRANSFER">Bank transfer</option><option value="CASH">Cash</option><option value="OTHER">Other</option></select></label>
                <label className="landlord-field"><span>Payment reference <i aria-hidden="true"> *</i></span><input required value={paymentReference} onChange={(event) => setPaymentReference(event.currentTarget.value)} /></label>
                <label className="landlord-field"><span>Amount ({currency}) <i aria-hidden="true"> *</i></span><input required min="0.01" step="0.01" type="number" value={paymentAmount} onChange={(event) => setPaymentAmount(event.currentTarget.value)} /></label>
                <label className="landlord-field"><span>Proof (PDF or image) <i aria-hidden="true"> *</i></span><input required accept="application/pdf,image/jpeg,image/png,image/webp" type="file" onChange={(event) => setPaymentProof(event.currentTarget.files?.[0] ?? null)} /></label>
                <button className="dashboard-primary-button" disabled={saving} type="submit">{saving ? "Submitting…" : "Submit for verification"}</button>
              </form>
            )}
          </div>
        )) : <p className="landlord-empty-state">No subscription invoices yet.</p>}
        <p className="landlord-help-text">Selecting a paid plan creates an invoice only. A platform administrator must verify payment before activating a paid subscription.</p>
      </section>
    </div>
  );
}
