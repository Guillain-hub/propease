"use client";

import Image from "next/image";
import { usePathname, useParams, useRouter } from "next/navigation";
import {
  BarChart3,
  Bell,
  Building2,
  CalendarDays,
  ChevronDown,
  Check,
  Clock3,
  CircleDollarSign,
  CreditCard,
  Droplets,
  FileText,
  KeyRound,
  LayoutDashboard,
  Menu,
  Plus,
  RefreshCw,
  Receipt,
  Settings,
  Sparkles,
  UsersRound,
  Wrench,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import { LandlordSectionWorkspace } from "@/components/landlord-section-workspace";
import { useAuthenticatedUser, type AuthUser } from "@/components/auth-user-context";
import { dashboardEndpointLabel, reportDashboardPerformance } from "@/components/dashboard-performance";

type User = AuthUser;
type Organisation = {
  role: string;
  organisation: {
    id: string;
    name: string;
    type: "LANDLORD" | "PROPERTY_MANAGEMENT_COMPANY";
    country: string;
    currency: string;
  };
};
type Invitation = {
  role: string;
  invitedAt: string;
  organisation: Organisation["organisation"];
};
type Property = {
  id: string;
  name: string;
  type: string;
  address: string;
  status: string;
  _count: { units: number };
};
type PortfolioSummary = {
  properties: number;
  units: number;
  occupiedUnits: number;
  availableUnits: number;
  tenants: number;
  activeTenancies: number;
  outstandingRent: string;
  rentDueThisMonth: string;
  paymentsThisMonth: string;
  expensesThisMonth: string;
  openMaintenance: number;
};
type OverviewData = {
  summary: PortfolioSummary;
  upcomingLeases: Array<{
    id: string;
    endDate: string;
    tenancy: {
      tenant: { legalName: string };
      unit: { unitNumber: string; property: { name: string } };
    };
  }>;
  recentActivity: Array<{
    id: string;
    action: string;
    entityType: string;
    createdAt: string;
  }>;
  monthlyCollections: Array<{ month: string; collected: string }>;
};
type ActivityData = Pick<OverviewData, "recentActivity">;
type DashboardData = {
  user: User;
  organisation: Organisation["organisation"] | null;
  role: string;
  properties: Property[];
  subscription: {
    activeUnits: number;
    subscription: {
      plan: {
        name: string;
        unitLimit: number | null;
      };
    };
  } | null;
  overview: ActivityData | null;
  invitations: Invitation[];
};
type ApiError = { message?: string | string[] };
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
type DashboardSection =
  | "Properties"
  | "Inspections"
  | "Rent & Deposits"
  | "Payments"
  | "Team"
  | "Reports"
  | "Subscription"
  | "Settings";

const apiBaseUrl = (
  process.env.NEXT_PUBLIC_API_URL ?? "/api/v1"
).replace(/\/+$/, "");
const inFlightJsonRequests = new Map<string, Promise<unknown>>();

const navigation: { label: DashboardSection; icon: LucideIcon }[] = [
  { label: "Properties", icon: Building2 },
  { label: "Team", icon: UsersRound },
  { label: "Payments", icon: CircleDollarSign },
  { label: "Reports", icon: BarChart3 },
  { label: "Subscription", icon: CreditCard },
  { label: "Settings", icon: Settings },
];
function requestJson<T>(path: string): Promise<T> {
  const existing = inFlightJsonRequests.get(path);
  if (existing) return existing as Promise<T>;

  const startedAt = performance.now();
  reportDashboardPerformance("dashboard-api-request-start", {
    endpoint: dashboardEndpointLabel(path),
  });
  const request = (async () => {
    let status: number | undefined;
    try {
      const response = await fetch(`${apiBaseUrl}${path}`, {
        credentials: "include",
      });
      status = response.status;
      if (!response.ok) {
        const body = (await response.json().catch(() => undefined)) as
          | ApiError
          | undefined;
        const message = Array.isArray(body?.message)
          ? body.message.join(". ")
          : body?.message;
        throw Object.assign(new Error(message || "Request failed"), {
          status: response.status,
        });
      }
      const body = (await response.json()) as T;
      reportDashboardPerformance("dashboard-api-request-finish", {
        endpoint: dashboardEndpointLabel(path),
        status,
        durationMs: Math.round(performance.now() - startedAt),
      });
      return body;
    } catch (requestError) {
      reportDashboardPerformance("dashboard-api-request-finish", {
        endpoint: dashboardEndpointLabel(path),
        status: status ?? 0,
        failed: true,
        durationMs: Math.round(performance.now() - startedAt),
      });
      throw requestError;
    }
  })();
  inFlightJsonRequests.set(path, request);
  const clearRequest = () => {
    if (inFlightJsonRequests.get(path) === request) {
      inFlightJsonRequests.delete(path);
    }
  };
  void request.then(clearRequest, clearRequest);
  return request;
}

function isUnauthorized(error: unknown): boolean {
  return (
    error instanceof Error &&
    "status" in error &&
    error.status === 401
  );
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function formatActivity(action: string): string {
  return action
    .replaceAll(".", " ")
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function ActivityPopover({
  activity,
  canOpenSettings,
  onClose,
  onOpenSettings,
}: {
  activity: OverviewData["recentActivity"];
  canOpenSettings: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
}) {
  return (
    <div className="dashboard-activity-popover">
      <div className="dashboard-popover-heading">
        <div><b>Notifications</b><small>Recent updates in your workspace</small></div>
        <button type="button" aria-label="Close notifications" onClick={onClose}><X size={16} /></button>
      </div>
      {activity.length ? activity.slice(0, 5).map((item) => (
        <article className="dashboard-popover-activity" data-action={item.action} key={item.id}>
          <span><Clock3 size={14} /></span>
          <div><b>{formatActivity(item.action)}</b><small>{new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.createdAt))}</small></div>
        </article>
      )) : (
        <p className="dashboard-search-message">No recent activity to show.</p>
      )}
      {canOpenSettings && (
        <button className="dashboard-popover-link" type="button" onClick={onOpenSettings}>Open workspace settings</button>
      )}
    </div>
  );
}

export default function DashboardPage() {
  const router = useRouter();
  const authenticatedUser = useAuthenticatedUser();
  const params = useParams<{ propertyId?: string }>();
  const pathname = usePathname();
  const propertyPathMatch = pathname.match(/^\/dashboard\/properties\/([^/]+)$/);
  const routePropertyId =
    params.propertyId ??
    (propertyPathMatch ? decodeURIComponent(propertyPathMatch[1]) : undefined);
  const [activePropertyId, setActivePropertyId] = useState(routePropertyId);
  useEffect(() => {
    setActivePropertyId(routePropertyId);
  }, [routePropertyId]);
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [profileImageUrl, setProfileImageUrl] = useState<string | null>(null);
  const [profileImageError, setProfileImageError] = useState<string | null>(null);
  const [failedProfileImageUrl, setFailedProfileImageUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeSection, setActiveSection] = useState<DashboardSection>("Properties");
  const [propertySearchQuery, setPropertySearchQuery] = useState("");
  const [portfolioPropertyId, setPortfolioPropertyId] = useState("");
  const sectionInitialized = useRef(false);
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const authenticatedUserId = authenticatedUser?.id;

  useEffect(() => {
    let active = true;
    if (!authenticatedUserId) return;

    setProfileImageUrl(null);
    setFailedProfileImageUrl(null);
    setProfileImageError(null);
    void requestJson<{ downloadUrl: string | null }>(
      "/auth/profile/avatar/download-url",
    )
      .then(({ downloadUrl }) => {
      if (active) {
        setProfileImageUrl(downloadUrl);
        setProfileImageError(null);
      }
      })
      .catch((requestError: unknown) => {
        if (!active) return;
        setProfileImageError("Profile picture could not be loaded.");
        console.error("Could not load the profile picture.", requestError);
      });

    return () => {
      active = false;
    };
  }, [authenticatedUserId]);

  useEffect(() => {
    if (!navigationOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setNavigationOpen(false);
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [navigationOpen]);

  useEffect(() => {
    let active = true;

    async function loadDashboard() {
      const navigation = performance.getEntriesByType("navigation")[0] as
        | PerformanceNavigationTiming
        | undefined;
      reportDashboardPerformance("dashboard-parent-load-start", {
        navigationTtfbMs: navigation
          ? Math.round(navigation.responseStart - navigation.requestStart)
          : 0,
      });
      try {
        if (!authenticatedUser) {
          throw new Error("We couldn't verify your account. Please sign in again.");
        }
        const currentUser = { user: authenticatedUser };

        const profileMembership = currentUser.user.memberships?.[0];
        const membership: Organisation | null = profileMembership
          ? {
              role: profileMembership.role,
              organisation: {
                id: profileMembership.organisationId,
                name: profileMembership.organisationName,
                type: profileMembership.organisationType,
                country: profileMembership.organisationCountry,
                currency: profileMembership.organisationCurrency,
              },
            }
          : null;
        const organisation = membership?.organisation ?? null;
        const role = membership?.role ?? "";
        const loadPortfolioOverview = ["OWNER", "ADMIN", "MANAGER"].includes(role);
        let overviewRequest: Promise<ActivityData | null> = Promise.resolve(null);
        let subscriptionRequest: Promise<DashboardData["subscription"]> = Promise.resolve(null);
        if (organisation && loadPortfolioOverview) {
          overviewRequest = requestJson<ActivityData>(
            `/organisations/${organisation.id}/landlord/activity`,
          );
          if (["OWNER", "ADMIN"].includes(role)) {
            subscriptionRequest = requestJson<DashboardData["subscription"]>(
              `/organisations/${organisation.id}/landlord/subscription`,
            );
          }
        }
        const invitations = organisation
          ? []
          : (await requestJson<{ invitations: Invitation[] }>(
              "/organisations/invitations",
            )).invitations;

        if (active) {
          if (!sectionInitialized.current) {
            setActiveSection(
              role === "ACCOUNTANT"
                ? "Payments"
                : "Properties",
            );
            sectionInitialized.current = true;
          }
          setData({
            user: currentUser.user,
            organisation,
            role: membership?.role ?? "",
            properties: [],
            subscription: null,
            overview: null,
            invitations,
          });
          setLoading(false);
          reportDashboardPerformance("dashboard-shell-ready", {
            hasOrganisation: Boolean(organisation),
          });
        }

        const [overview, subscription] = await Promise.all([
          overviewRequest,
          subscriptionRequest,
        ]);
        if (active) {
          setData((current) =>
            current ? { ...current, overview, subscription } : current,
          );
          reportDashboardPerformance("dashboard-secondary-data-rendered", {
            hasActivity: overview !== null,
            hasSubscription: subscription !== null,
          });
        }
      } catch (requestError) {
        if (!active) return;

        if (isUnauthorized(requestError)) {
          router.replace("/login");
          return;
        }

        setError(
          requestError instanceof TypeError
            ? "Couldn't reach the PropEase API. Make sure it is running and try again."
            : requestError instanceof Error
              ? requestError.message
              : "We couldn't load your workspace. Please try again.",
        );
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadDashboard();
    return () => {
      active = false;
    };
  }, [authenticatedUser, router, refreshKey]);

  useEffect(() => {
    if (loading) {
      reportDashboardPerformance("dashboard-loading-placeholder-visible");
    } else {
      reportDashboardPerformance("dashboard-loading-placeholder-removed");
    }
  }, [loading]);

  async function logOut() {
    setIsLoggingOut(true);
    setError(null);
    try {
      const response = await fetch(`${apiBaseUrl}/auth/logout`, {
        method: "POST",
        credentials: "include",
      });
      if (!response.ok) {
        throw new Error("We couldn't log you out. Please try again.");
      }
      router.replace("/login");
    } catch (requestError) {
      setError(
        requestError instanceof TypeError
          ? "Couldn't reach the PropEase API. Make sure it is running and try again."
          : requestError instanceof Error
            ? requestError.message
            : "We couldn't log you out. Please try again.",
      );
      setIsLoggingOut(false);
    }
  }

  if (loading) {
    return (
      <div className="dashboard-loading" role="status" aria-label="Loading your workspace">
        <div className="dashboard-loading-content">
          <Image
            src="/images/new logo.png"
            alt="PropEase"
            width={400}
            height={133}
            priority
          />
          <div className="dashboard-loading-track" aria-hidden="true">
            <span />
          </div>
          <span className="dashboard-loading-label">Loading your workspace...</span>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="dashboard-error">
        <section className="dashboard-error-card" role="alert">
          <h1>We couldn&apos;t load your workspace</h1>
          <p>{error ?? "Please sign in again to continue."}</p>
          <button
            className="dashboard-primary-button"
            onClick={() => window.location.reload()}
            type="button"
          >
            Try again
          </button>
        </section>
      </div>
    );
  }

  const visibleNavigation = navigation.filter(({ label }) => {
    if (data.role === "ACCOUNTANT") return label === "Payments";
    if (data.role === "MANAGER") return ["Properties", "Team", "Reports"].includes(label);
    if (data.role === "MAINTENANCE_STAFF") return label === "Properties";
    return ["OWNER", "ADMIN"].includes(data.role) && label !== "Payments";
  });
  const canManageWorkspaceSettings = ["OWNER", "ADMIN"].includes(data.role);
  const canCreateProperties = ["OWNER", "ADMIN"].includes(data.role);
  const userInitials = data.user.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("") || "U";

  return (
    <div className="landlord-dashboard">
      {navigationOpen && (
        <button
          type="button"
          className="dashboard-sidebar-backdrop"
          aria-label="Close navigation menu"
          onClick={() => setNavigationOpen(false)}
        />
      )}
      <aside
        id="landlord-dashboard-navigation"
        className={`landlord-sidebar${navigationOpen ? " is-open" : ""}`}
        aria-label="Landlord dashboard navigation"
        aria-hidden={!navigationOpen}
      >
        <div className="landlord-brand">
          <Image
            src="/images/new logo.png"
            alt="PropEase"
            width={400}
            height={133}
            priority
          />
          <button
            className="dashboard-close-menu"
            type="button"
            aria-label="Close navigation"
            onClick={() => setNavigationOpen(false)}
          >
            <X size={19} />
          </button>
        </div>
        <div className="dashboard-sidebar-label">WORKSPACE</div>
        <nav className="landlord-navigation" aria-label="Workspace">
          {visibleNavigation.map(({ label, icon: Icon }) => (
            <button
              className={`landlord-nav-item${activeSection === label ? " is-active" : ""}`}
              key={label}
              onClick={() => {
                setActiveSection(label);
                if (label === "Properties") setPropertySearchQuery("");
                setNavigationOpen(false);
              }}
              type="button"
              aria-current={activeSection === label ? "page" : undefined}
            >
              <Icon size={18} strokeWidth={1.8} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <button className="dashboard-sidebar-help" type="button" onClick={() => router.push("/contact")}>
          <span>Need a hand?</span>
          <b>Visit help centre <span aria-hidden="true">↗</span></b>
        </button>
      </aside>

      <div className="landlord-main">
        <header className={`landlord-topbar${activeSection === "Settings" ? " is-settings-topbar" : ""}`}>
          <div className="dashboard-topbar-leading">
            <button
              className="dashboard-menu-button"
              type="button"
              aria-label={navigationOpen ? "Close navigation" : "Open navigation"}
              aria-expanded={navigationOpen}
              aria-controls="landlord-dashboard-navigation"
              onClick={() => setNavigationOpen((open) => !open)}
            >
              {navigationOpen ? <X size={19} /> : <Menu size={21} />}
            </button>
            <Image
              className="dashboard-topbar-logo"
              src="/images/new logo.png"
              alt="PropEase — Your Properties. Your Tenants. One Easy System."
              width={400}
              height={133}
              priority
            />
          </div>
          {activeSection === "Properties" && data.subscription && (
            <span className="dashboard-plan-usage">
              <strong>{data.subscription.subscription.plan.name}</strong>
              <span>
                {data.subscription.activeUnits}
                {data.subscription.subscription.plan.unitLimit === null
                  ? " units"
                  : ` / ${data.subscription.subscription.plan.unitLimit} units`}
              </span>
            </span>
          )}
          <div className="dashboard-topbar-actions">
            {activeSection === "Settings" ? (
              <>
                <button
                  className="settings-topbar-refresh"
                  type="button"
                  onClick={() => setRefreshKey((key) => key + 1)}
                  disabled={loading}
                >
                  <RefreshCw size={15} aria-hidden="true" />
                  Refresh
                </button>
                <span className="settings-topbar-user">
                  <span className="settings-topbar-avatar">
                    {profileImageUrl && profileImageUrl !== failedProfileImageUrl ? (
                      <img
                        src={profileImageUrl}
                        alt=""
                        onError={() => setFailedProfileImageUrl(profileImageUrl)}
                      />
                    ) : userInitials}
                  </span>
                  <span className="settings-topbar-email">{data.user.email}</span>
                  <span className="settings-topbar-role">{data.role.replace(/_/g, " ")}</span>
                </span>
              </>
            ) : (
              <>
            <div className="dashboard-popover-anchor">
              <button
                className={`dashboard-icon-button${notificationsOpen ? " is-open" : ""}`}
                type="button"
                aria-label="Notifications"
                aria-expanded={notificationsOpen}
                onClick={() => { setNotificationsOpen((open) => !open); setProfileOpen(false); }}
              >
                <Bell size={18} />
                {!!data.overview?.recentActivity.length && <i aria-hidden="true" />}
              </button>
              {notificationsOpen && (
                <ActivityPopover
                  activity={data.overview?.recentActivity ?? []}
                  canOpenSettings={canManageWorkspaceSettings}
                  onClose={() => setNotificationsOpen(false)}
                  onOpenSettings={() => { setActiveSection("Settings"); setNotificationsOpen(false); }}
                />
              )}
            </div>
            <span className="dashboard-account-email">{data.user.email}</span>
            <div className="dashboard-popover-anchor">
              <button
                className="dashboard-profile-trigger"
                type="button"
                aria-label="Open profile menu"
                aria-expanded={profileOpen}
                onClick={() => { setProfileOpen((open) => !open); setNotificationsOpen(false); }}
              >
                <span className="dashboard-user-avatar">
                  {profileImageUrl && profileImageUrl !== failedProfileImageUrl ? (
                    <img
                      src={profileImageUrl}
                      alt=""
                      onError={() => setFailedProfileImageUrl(profileImageUrl)}
                    />
                  ) : userInitials}
                </span>
                <ChevronDown size={15} />
              </button>
              {profileOpen && (
                <div className="dashboard-profile-menu">
                  <b>{data.user.name}</b>
                  <span>{data.user.email}</span>
                  {canManageWorkspaceSettings && (
                    <button type="button" onClick={() => { setActiveSection("Settings"); setProfileOpen(false); }}>Account settings</button>
                  )}
                  <button
                    type="button"
                    disabled={isLoggingOut}
                    onClick={() => { setProfileOpen(false); void logOut(); }}
                  >
                    {isLoggingOut ? "Logging out..." : "Log out"}
                  </button>
                </div>
              )}
            </div>
              </>
            )}
          </div>
        </header>

        <div className={`landlord-content${activeSection === "Properties" ? " is-property-command-center" : ""}${activeSection === "Settings" ? " is-settings-content" : ""}`}>
          {!data.organisation ? (
            <PendingInvitations
              invitations={data.invitations}
              onAccepted={() => setRefreshKey((key) => key + 1)}
            />
          ) : data.role === "STAFF" ? (
            <section className="dashboard-error-card" role="status">
              <h1>Workspace access needs an update</h1>
              <p>Your legacy Staff role has been restricted. Ask an organisation owner or administrator to assign you a specific role.</p>
            </section>
          ) : (
            <LandlordSectionWorkspace
              section={activeSection === "Payments" ? "Rent & Deposits" : activeSection}
              organisationId={data.organisation?.id ?? ""}
              organisationType={data.organisation?.type ?? "LANDLORD"}
              currency={data.organisation?.currency ?? "RWF"}
              role={data.role}
              userId={data.user.id}
              profileImageUrl={profileImageUrl}
              profileImageError={profileImageError}
              onProfileImageUrlChange={(url) => {
                setProfileImageUrl(url);
                setProfileImageError(null);
              }}
              portfolioPropertyId={portfolioPropertyId}
              onPortfolioPropertyChange={setPortfolioPropertyId}
              initialPropertySearch={propertySearchQuery}
              initialPropertyId={activePropertyId}
              onPropertyRouteChange={setActivePropertyId}
              onUpdated={() => setRefreshKey((key) => key + 1)}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function PendingInvitations({
  invitations,
  onAccepted,
}: {
  invitations: Invitation[];
  onAccepted: () => void;
}) {
  const [accepting, setAccepting] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  async function accept(organisationId: string) {
    setAccepting(organisationId);
    setMessage(null);
    try {
      const response = await fetch(
        `${apiBaseUrl}/organisations/${organisationId}/landlord/team/accept`,
        { method: "POST", credentials: "include" },
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => undefined)) as ApiError | undefined;
        throw new Error(Array.isArray(body?.message) ? body.message.join(". ") : body?.message || "Invitation could not be accepted");
      }
      onAccepted();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Invitation could not be accepted");
    } finally {
      setAccepting(null);
    }
  }
  return (
    <section className="landlord-panel landlord-invitation-panel">
      <span className="dashboard-date">PROPEASE WORKSPACE</span>
      <h1>Organisation invitations</h1>
      <p>Accept an invitation to open your collaborator workspace.</p>
      {message && <p className="landlord-alert is-error" role="alert">{message}</p>}
      {invitations.length ? invitations.map((invitation) => (
        <article className="landlord-record-card" key={invitation.organisation.id}>
          <div className="landlord-record-main">
            <b>{invitation.organisation.name}</b>
            <span>{invitation.role} · invited {new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(new Date(invitation.invitedAt))}</span>
          </div>
          <button
            className="dashboard-primary-button"
            disabled={accepting !== null}
            onClick={() => void accept(invitation.organisation.id)}
            type="button"
          >
            {accepting === invitation.organisation.id ? "Accepting…" : "Accept invitation"}
          </button>
        </article>
      )) : (
        <p className="landlord-empty-state">You don&apos;t have an active organisation or pending invitation. Ask an organisation owner to invite your account.</p>
      )}
    </section>
  );
}

function Overview({
  data,
  unitCount,
  overview,
  canAddProperty,
  onOpenProperties,
  onOpenSection,
}: {
  data: DashboardData;
  unitCount: number;
  overview: OverviewData | null;
  canAddProperty: boolean;
  onOpenProperties: () => void;
  onOpenSection: (section: SectionName) => void;
}) {
  const date = new Intl.DateTimeFormat("en", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date());
  const firstName = data.user.name.trim().split(/\s+/)[0];
  const summary = overview?.summary;
  const now = new Date();
  const year = now.getFullYear();
  const monthIndex = now.getMonth();
  const occupiedUnits = summary?.occupiedUnits ?? 0;
  const totalUnits = summary?.units ?? unitCount;
  const occupancyRate = totalUnits
    ? Math.round((occupiedUnits / totalUnits) * 100)
    : 0;
  const currency = data.organisation?.currency ?? "RWF";
  const money = (value: string | undefined) =>
    `${new Intl.NumberFormat("en").format(Number(value ?? 0))} ${currency}`;
  const compactMoney = (value: string | undefined) =>
    `${currency} ${new Intl.NumberFormat("en", {
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(Number(value ?? 0))}`;
  const collectedByMonth = new Map(
    (overview?.monthlyCollections ?? []).map(({ month, collected }) => [
      month,
      Number(collected),
    ]),
  );
  const monthlyValues = Array.from({ length: 12 }, (_, index) => {
    const value = new Date(year, index, 1);
    const month = `${year}-${String(index + 1).padStart(2, "0")}`;
    return {
      month,
      label: new Intl.DateTimeFormat("en", { month: "short" }).format(value),
      amount: collectedByMonth.get(month) ?? 0,
    };
  });
  const maxMonthlyAmount = Math.max(
    ...monthlyValues.map(({ amount }) => amount),
    0,
  );
  const recentActivity = overview?.recentActivity.slice(0, 3) ?? [];
  const upcomingLeases = overview?.upcomingLeases.slice(0, 3) ?? [];

  return (
    <>
      <div className="dashboard-heading-row">
        <div>
          <span className="dashboard-date">{date.toUpperCase()}</span>
          <h1>
            {getGreeting()}, {firstName} <Sparkles size={16} aria-hidden="true" />
          </h1>
          <p>Here&apos;s what&apos;s happening with your properties.</p>
        </div>
        {canAddProperty && (
          <button
            type="button"
            className="dashboard-primary-button"
            onClick={onOpenProperties}
          >
            <Plus size={16} />
            Add property
          </button>
        )}
      </div>

      <section className="dashboard-metrics" aria-label="Portfolio summary">
        <MetricCard
          label="Properties"
          value={String(summary?.properties ?? data.properties.length)}
          note="In your portfolio"
          onClick={onOpenProperties}
        />
        <MetricCard
          label="Units occupied"
          value={`${occupancyRate}%`}
          note={`${occupiedUnits} of ${totalUnits} units`}
          onClick={() => onOpenSection("Units")}
        />
        <MetricCard
          label="Rent to follow up"
          value={money(summary?.outstandingRent)}
          note={Number(summary?.outstandingRent ?? 0) > 0 ? "Needs attention" : "No rent outstanding"}
          attention={Number(summary?.outstandingRent ?? 0) > 0}
          onClick={onOpenProperties}
        />
      </section>

      <div className="dashboard-overview-grid">
        <section className="dashboard-panel rent-overview-panel">
          <div className="dashboard-panel-heading">
            <div>
              <h2>Rent overview</h2>
              <p>Collection records · {year}</p>
            </div>
            <span className="dashboard-year-label">This year <ChevronDown size={13} aria-hidden="true" /></span>
          </div>
          <div className="dashboard-rent-total">
            <strong>{compactMoney(summary?.paymentsThisMonth)}</strong>
            <small>recorded this month</small>
          </div>
          {maxMonthlyAmount === 0 ? (
            <div className="dashboard-month-chart is-empty" role="status">
              <span>No rent collected this year yet</span>
            </div>
          ) : (
            <div className="dashboard-month-chart" aria-label={`Rent collected by month in ${year}`}>
              {monthlyValues.map(({ month, label, amount }, index) => {
                const barHeight = amount
                  ? Math.max(8, Math.round((amount / maxMonthlyAmount) * 100))
                  : 0;
                return (
                  <div className="dashboard-chart-column" key={month}>
                    <div className="dashboard-chart-track">
                      <span
                        className={`dashboard-chart-bar${index === monthIndex ? " is-current" : ""}`}
                        style={{ height: `${barHeight}%` }}
                        title={`${label}: ${money(String(amount))}`}
                      />
                    </div>
                    <small>{index % 2 === 0 || index === 11 ? label : ""}</small>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="dashboard-panel upcoming-panel">
          <div className="dashboard-panel-heading">
            <div>
              <h2>Coming up</h2>
              <p>Recent activity</p>
            </div>
            <Bell size={16} />
          </div>
          {recentActivity.length ? (
            <div className="dashboard-upcoming-list">
              {recentActivity.map((activity) => {
                const action = activity.action.toLowerCase();
                const ActivityIcon = action.includes("rent") || action.includes("payment")
                  ? CircleDollarSign
                  : action.includes("lease")
                    ? CalendarDays
                    : action.includes("maintenance") || action.includes("repair")
                      ? Wrench
                      : Clock3;
                return (
                  <article key={activity.id}>
                    <span className="dashboard-activity-icon"><ActivityIcon size={17} /></span>
                    <span className="dashboard-activity-copy">
                      <b>{formatActivity(activity.action)}</b>
                      <small>{formatActivity(activity.entityType)}</small>
                    </span>
                    <time>{new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }).format(new Date(activity.createdAt))}</time>
                  </article>
                );
              })}
            </div>
          ) : upcomingLeases.length ? (
            <div className="dashboard-upcoming-list">
              {upcomingLeases.map((lease) => (
                <article key={lease.id}>
                  <span className="dashboard-activity-icon is-lease"><CalendarDays size={17} /></span>
                  <span className="dashboard-activity-copy">
                    <b>Lease ending · {lease.tenancy.tenant.legalName}</b>
                    <small>{lease.tenancy.unit.property.name} · {lease.tenancy.unit.unitNumber}</small>
                  </span>
                  <time>{new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }).format(new Date(lease.endDate))}</time>
                </article>
              ))}
            </div>
          ) : (
            <div className="dashboard-upcoming-empty">
              <span>No recent activity or upcoming lease expiries.</span>
              {!!summary?.openMaintenance && (
                <button type="button" onClick={() => onOpenSection("Maintenance")}>
                  {summary.openMaintenance} open maintenance requests
                </button>
              )}
            </div>
          )}
        </section>
      </div>

      {data.properties.length ? (
        <section className="dashboard-featured-property" aria-label="Featured property">
          <PropertyRow property={data.properties[0]} onClick={onOpenProperties} />
        </section>
      ) : (
        <section className="dashboard-panel dashboard-properties-panel">
          <div className="dashboard-properties-empty">
            <Building2 size={19} />
            <span>No properties added yet</span>
            <small>
              Your properties will appear here once they are added to your
              portfolio.
            </small>
          </div>
        </section>
      )}
    </>
  );
}

function MetricCard({
  label,
  value,
  note,
  attention = false,
  onClick,
}: {
  label: string;
  value: string;
  note: string;
  attention?: boolean;
  onClick?: () => void;
}) {
  return (
    <button className="dashboard-metric-card" type="button" onClick={onClick}>
      <div className="dashboard-metric-heading">
        <span>{label}</span>
      </div>
      <strong>{value}</strong>
      <small className={attention ? "is-attention" : ""}>
        {attention && <i aria-hidden="true" />}
        {note}
      </small>
    </button>
  );
}

function PropertyRow({
  property,
  onClick,
}: {
  property: Property;
  onClick?: () => void;
}) {
  const content = (
    <>
      <span className="dashboard-property-thumbnail">
        <Building2 size={19} />
      </span>
      <span className="dashboard-property-info">
        <b>{property.name}</b>
        <small>{property.address}</small>
      </span>
      <span className="dashboard-property-units">
        {property._count.units} {property._count.units === 1 ? "unit" : "units"}
      </span>
      <span className="dashboard-status-pill">
        <i aria-hidden="true" />
        {property._count.units} {property._count.units === 1 ? "unit" : "units"}
      </span>
      {onClick && <ChevronDown size={19} aria-hidden="true" />}
    </>
  );

  return onClick ? (
    <button className="dashboard-property-row" onClick={onClick} type="button">
      {content}
    </button>
  ) : (
    <article className="dashboard-property-row is-static">{content}</article>
  );
}

function PropertiesView({ properties }: { properties: Property[] }) {
  return (
    <>
      <div className="dashboard-heading-row">
        <div>
          <span className="dashboard-date">YOUR PORTFOLIO</span>
          <h1>Properties</h1>
          <p>Manage the buildings and rental properties in your portfolio.</p>
        </div>
      </div>
      <section className="dashboard-panel properties-list-panel">
        <div className="dashboard-panel-heading">
          <div>
            <h2>All properties</h2>
            <p>{properties.length} properties in your workspace</p>
          </div>
        </div>
        {properties.length ? (
          <div className="dashboard-property-list">
            {properties.map((property) => (
              <PropertyRow key={property.id} property={property} />
            ))}
          </div>
        ) : (
          <div className="dashboard-properties-empty">
            <Building2 size={22} />
            <span>No properties added yet</span>
            <small>
              Property creation is not available in this workspace yet.
            </small>
          </div>
        )}
      </section>
    </>
  );
}

function ModulePlaceholder({
  section,
  onBack,
}: {
  section: SectionName;
  onBack: () => void;
}) {
  const item = navigation.find(({ label }) => label === section);
  const Icon = item?.icon ?? Settings;

  return (
    <section className="dashboard-module-placeholder">
      <span className="dashboard-module-icon">
        <Icon size={22} />
      </span>
      <span className="dashboard-date">PROPEASE WORKSPACE</span>
      <h1>{section}</h1>
      <p>
        This section is part of your landlord workspace. Its management tools
        will be available here as the PropEase modules are connected.
      </p>
      <button
        className="dashboard-primary-button"
        onClick={onBack}
        type="button"
      >
        Back to overview
      </button>
    </section>
  );
}
