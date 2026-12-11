"use client";

import {
  Activity,
  ArrowDownToLine,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  CreditCard,
  Eye,
  EyeOff,
  LockKeyhole,
  Pencil,
  Plus,
  Search,
  Settings,
  UserRound,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";

type SettingsView = "profile" | "account" | "payment" | "audit";
type EditCard = "profile" | "account" | "payment" | "owner" | null;
type PaymentMode = "owner" | "management";
type ProfileForm = {
  name: string;
  email: string;
  phone: string;
  idOrPassportNumber: string;
  idPlaceOfIssue: string;
};
type PasswordForm = {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
};
type RecordValue = Record<string, unknown>;

type SettingsPageProps = {
  role: string;
  organisationType: string;
  loading: boolean;
  saving: boolean;
  accountProfile: RecordValue;
  profileImageUrl: string | null;
  profileImageError: string | null;
  onUploadProfileImage: (file: File) => Promise<boolean>;
  profileForm: ProfileForm;
  onProfileFieldChange: (field: keyof ProfileForm, value: string) => void;
  passwordForm: PasswordForm;
  onPasswordFieldChange: (field: keyof PasswordForm, value: string) => void;
  showPasswords: boolean;
  onToggleShowPasswords: () => void;
  passwordValidationMessage: string | null;
  workspaceForm: Record<string, string>;
  savedWorkspace: RecordValue;
  onWorkspaceFieldChange: (field: string, value: string) => void;
  auditLogs: RecordValue[];
  onSaveProfile: (event: FormEvent<HTMLFormElement>) => Promise<boolean>;
  onSaveAccountName: (event: FormEvent<HTMLFormElement>) => Promise<boolean>;
  onSavePassword: (event: FormEvent<HTMLFormElement>) => Promise<boolean>;
  onSavePayment: (event: FormEvent<HTMLFormElement>) => Promise<boolean>;
  onSaveOwnerDetails: (event: FormEvent<HTMLFormElement>) => Promise<boolean>;
};

const navigationGroups: Array<{
  label: string;
  items: Array<{
    id: SettingsView;
    label: string;
    keywords: string;
    icon: LucideIcon;
  }>;
}> = [
  {
    label: "Personal",
    items: [
      { id: "profile", label: "Profile", keywords: "name email phone identity", icon: UserRound },
      { id: "account", label: "Account", keywords: "name password credentials", icon: Settings },
    ],
  },
  {
    label: "Workspace",
    items: [
      { id: "payment", label: "Payment", keywords: "rent bank account landlord", icon: CreditCard },
      { id: "audit", label: "Audit log", keywords: "activity history events", icon: Clock3 },
    ],
  },
];

const auditCategories = [
  "Property & Units",
  "Team & Invitations",
  "Documents",
  "Billing & Rent",
  "Inspections",
  "Maintenance",
  "Workspace",
] as const;

const paymentMethodLabels: Record<string, string> = {
  BANK_TRANSFER: "Bank transfer",
  MOBILE_MONEY: "Mobile money",
  CASH: "Cash",
};

function value(record: RecordValue, key: string, fallback = ""): string {
  const item = record[key];
  return typeof item === "string" && item ? item : fallback;
}

function auditCategory(log: RecordValue): (typeof auditCategories)[number] {
  const text = `${value(log, "action")} ${value(log, "entityType")}`.toLowerCase();
  if (/team|invitation|member/.test(text)) return "Team & Invitations";
  if (/document|lease_agreement|snapshot/.test(text)) return "Documents";
  if (/payment|rent|charge|subscription|invoice|expense|deposit|billing/.test(text)) {
    return "Billing & Rent";
  }
  if (/inspection/.test(text)) return "Inspections";
  if (/maintenance|repair|request/.test(text)) return "Maintenance";
  if (/property|unit|owner/.test(text)) return "Property & Units";
  return "Workspace";
}

function activityLabel(action: string): string {
  const labels: Record<string, string> = {
    "account.profile_updated": "Profile updated",
    "account.password_updated": "Password updated",
    "organisation.settings_updated": "Workspace settings updated",
    "organisation.landlord_profile_updated": "Landlord profile updated",
  };
  return labels[action] ??
    action.replace(/[._-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function dateLabel(date: string): string {
  const parsed = new Date(date);
  return date && !Number.isNaN(parsed.getTime())
    ? new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(parsed)
    : "—";
}

function ProfileAvatar({
  src,
  initials,
  className,
}: {
  src: string | null;
  initials: string;
  className: string;
}) {
  const [failedSource, setFailedSource] = useState<string | null>(null);
  return (
    <span className={className}>
      {src && failedSource !== src
        ? <img src={src} alt="Profile picture" onError={() => setFailedSource(src)} />
        : <span aria-hidden="true">{initials}</span>}
    </span>
  );
}

export function SettingsPage({
  role,
  organisationType,
  loading,
  saving,
  accountProfile,
  profileImageUrl,
  profileImageError,
  onUploadProfileImage,
  profileForm,
  onProfileFieldChange,
  passwordForm,
  onPasswordFieldChange,
  showPasswords,
  onToggleShowPasswords,
  passwordValidationMessage,
  workspaceForm,
  savedWorkspace,
  onWorkspaceFieldChange,
  auditLogs,
  onSaveProfile,
  onSaveAccountName,
  onSavePassword,
  onSavePayment,
  onSaveOwnerDetails,
}: SettingsPageProps) {
  const [activeView, setActiveView] = useState<SettingsView>("profile");
  const [navigationSearch, setNavigationSearch] = useState("");
  const [editing, setEditing] = useState<EditCard>(null);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>(
    organisationType === "PROPERTY_MANAGEMENT_COMPANY" ? "management" : "owner",
  );
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarInputError, setAvatarInputError] = useState<string | null>(null);
  const [changePassword, setChangePassword] = useState(false);
  const [auditSearch, setAuditSearch] = useState("");
  const [auditCategoryFilter, setAuditCategoryFilter] = useState("all");
  const [auditPage, setAuditPage] = useState(1);
  const pageSize = 10;

  useEffect(() => {
    if (!avatarFile) {
      setAvatarPreview(null);
      return;
    }
    const previewUrl = URL.createObjectURL(avatarFile);
    setAvatarPreview(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [avatarFile]);

  const filteredNavigationGroups = useMemo(() => {
    const query = navigationSearch.trim().toLowerCase();
    return navigationGroups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) =>
          `${item.label} ${item.keywords}`.toLowerCase().includes(query),
        ),
      }))
      .filter((group) => group.items.length > 0);
  }, [navigationSearch]);

  const filteredLogs = useMemo(() => {
    const query = auditSearch.trim().toLowerCase();
    return auditLogs.filter((log) => {
      const actor = log.user && typeof log.user === "object"
        ? log.user as RecordValue
        : {};
      const matchesSearch = [
        log.action,
        log.entityType,
        log.entityId,
        actor.name,
        actor.email,
        log.createdAt,
      ].some((field) => String(field ?? "").toLowerCase().includes(query));
      const matchesCategory =
        auditCategoryFilter === "all" || auditCategory(log) === auditCategoryFilter;
      return matchesSearch && matchesCategory;
    });
  }, [auditCategoryFilter, auditLogs, auditSearch]);

  const totalPages = Math.max(1, Math.ceil(filteredLogs.length / pageSize));
  const currentPage = Math.min(auditPage, totalPages);
  const visibleLogs = filteredLogs.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const paymentFields = [
    workspaceForm.landlordPaymentMethod,
    workspaceForm.landlordBankName,
    workspaceForm.landlordBankAccount,
    workspaceForm.landlordBankAccountOwner,
    ...(paymentMode === "management"
      ? [
          workspaceForm.landlordLegalName,
          workspaceForm.landlordId,
          workspaceForm.landlordIdPlace,
          workspaceForm.landlordTel,
          workspaceForm.landlordApprovalEmail,
        ]
      : []),
  ];
  const completedPaymentFields = paymentFields.filter(Boolean).length;
  const totalPaymentFields = paymentFields.length;

  function cancelEdit(card: Exclude<EditCard, null>) {
    if (card === "profile") {
      onProfileFieldChange("name", value(accountProfile, "name"));
      onProfileFieldChange("email", value(accountProfile, "email"));
      onProfileFieldChange("phone", value(accountProfile, "phone"));
      onProfileFieldChange(
        "idOrPassportNumber",
        value(
          accountProfile,
          "idOrPassportNumber",
          organisationType === "LANDLORD" ? value(savedWorkspace, "landlordId") : "",
        ),
      );
      onProfileFieldChange(
        "idPlaceOfIssue",
        value(
          accountProfile,
          "idPlaceOfIssue",
          organisationType === "LANDLORD" ? value(savedWorkspace, "landlordIdPlace") : "",
        ),
      );
    } else if (card === "account") {
      onProfileFieldChange("name", value(accountProfile, "name"));
      onPasswordFieldChange("currentPassword", "");
      onPasswordFieldChange("newPassword", "");
      onPasswordFieldChange("confirmPassword", "");
      setAvatarFile(null);
      setAvatarInputError(null);
      setChangePassword(false);
    } else if (card === "payment") {
      onWorkspaceFieldChange("landlordPaymentMethod", value(savedWorkspace, "landlordPaymentMethod"));
      onWorkspaceFieldChange("landlordBankName", value(savedWorkspace, "landlordBankName"));
      onWorkspaceFieldChange("landlordBankAccount", value(savedWorkspace, "landlordBankAccount"));
      onWorkspaceFieldChange(
        "landlordBankAccountOwner",
        value(savedWorkspace, "landlordBankAccountOwner"),
      );
    } else {
      onWorkspaceFieldChange("landlordLegalName", value(savedWorkspace, "landlordLegalName"));
      onWorkspaceFieldChange("landlordId", value(savedWorkspace, "landlordId"));
      onWorkspaceFieldChange("landlordIdPlace", value(savedWorkspace, "landlordIdPlace"));
      onWorkspaceFieldChange("landlordTel", value(savedWorkspace, "landlordTel"));
      onWorkspaceFieldChange("landlordApprovalEmail", value(savedWorkspace, "landlordApprovalEmail"));
    }
    setEditing(null);
  }

  function autofillOwnerDetails() {
    onWorkspaceFieldChange("landlordLegalName", profileForm.name);
    onWorkspaceFieldChange("landlordId", profileForm.idOrPassportNumber);
    onWorkspaceFieldChange("landlordIdPlace", profileForm.idPlaceOfIssue);
    onWorkspaceFieldChange("landlordTel", profileForm.phone);
    onWorkspaceFieldChange("landlordApprovalEmail", profileForm.email);
    setEditing("owner");
  }

  async function submit(
    event: FormEvent<HTMLFormElement>,
    save: (event: FormEvent<HTMLFormElement>) => Promise<boolean>,
  ) {
    const saved = await save(event);
    if (saved) setEditing(null);
  }

  async function submitAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (changePassword) {
      if (passwordValidationMessage) return;
      const passwordSaved = await onSavePassword(event);
      if (!passwordSaved) return;
      setChangePassword(false);
    }
    if (profileForm.name !== value(accountProfile, "name")) {
      const nameSaved = await onSaveAccountName(event);
      if (!nameSaved) return;
    }
    if (avatarFile) {
      const imageSaved = await onUploadProfileImage(avatarFile);
      if (!imageSaved) return;
      setAvatarFile(null);
    }
    setEditing(null);
  }

  function exportCsv() {
    const escape = (field: string) => `"${field.replaceAll('"', '""')}"`;
    const rows = [
      ["Activity", "Category", "Resource ID", "Actor", "Email", "Date"],
      ...filteredLogs.map((log) => {
        const actor = log.user && typeof log.user === "object"
          ? log.user as RecordValue
          : {};
        return [
          activityLabel(value(log, "action", "Activity")),
          auditCategory(log),
          value(log, "entityId"),
          value(actor, "name", value(actor, "email", "System")),
          value(actor, "email"),
          value(log, "createdAt"),
        ];
      }),
    ];
    const blob = new Blob(
      [rows.map((row) => row.map(escape).join(",")).join("\r\n")],
      { type: "text/csv;charset=utf-8" },
    );
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `propease-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  const initials = value(accountProfile, "name", "User")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("") || "U";
  const activeTitle = activeView === "profile"
    ? "Profile"
    : activeView === "account"
      ? "Account"
      : activeView === "payment"
        ? "Payment"
        : "Audit log";

  return (
    <div className="settings-shell">
      <aside className="settings-scoped-sidebar" aria-label="Settings navigation">
        <div className="settings-sidebar-account">
          <ProfileAvatar
            src={profileImageUrl}
            initials={initials}
            className="settings-sidebar-avatar"
          />
          <span>
            <strong>{value(accountProfile, "name", "PropEase account")}</strong>
            <small>Your personal account</small>
          </span>
        </div>
        <label className="settings-nav-search">
          <Search size={16} aria-hidden="true" />
          <input
            aria-label="Search settings"
            placeholder="Search settings..."
            value={navigationSearch}
            onChange={(event) => setNavigationSearch(event.target.value)}
          />
        </label>
        {filteredNavigationGroups.length ? filteredNavigationGroups.map((group) => (
          <div className="settings-nav-group" key={group.label}>
            <h2>{group.label}</h2>
            <nav aria-label={`${group.label} settings`}>
              {group.items.map(({ id, label, icon: Icon }) => (
                <button
                  type="button"
                  key={id}
                  className={`settings-nav-item${activeView === id ? " is-active" : ""}`}
                  aria-current={activeView === id ? "page" : undefined}
                  onClick={() => setActiveView(id)}
                >
                  <Icon size={17} aria-hidden="true" />
                  <span>{label}</span>
                  {id === "payment" && (
                    <span className="settings-completion-badge">
                      {completedPaymentFields}/{totalPaymentFields}
                    </span>
                  )}
                </button>
              ))}
            </nav>
          </div>
        )) : (
          <p className="settings-nav-empty">No settings found.</p>
        )}
      </aside>

      <main className="settings-main">
        <header className="settings-content-header">
          <h1>{activeTitle}</h1>
        </header>

        {activeView === "profile" && (
          <section className="prop-settings-card">
            <header className="prop-settings-card-header">
              <ProfileAvatar
                src={profileImageUrl}
                initials={initials}
                className="settings-avatar"
              />
              <div className="prop-settings-card-title">
                <h2>{value(accountProfile, "name", "Full name")}</h2>
                <p>{organisationType === "LANDLORD" ? "Owner & Landlord" : `Workspace ${role.toLowerCase()}`}</p>
              </div>
              {editing !== "profile" && (
                <button type="button" className="settings-edit-button" onClick={() => setEditing("profile")}>Edit</button>
              )}
            </header>
            {editing === "profile" ? (
              <form onSubmit={(event) => void submit(event, onSaveProfile)}>
                <div className="settings-edit-grid">
                  <label className="settings-input">
                    <span>Email address</span>
                    <input autoComplete="email" disabled={saving || loading} maxLength={320} required type="email" value={profileForm.email} onChange={(event) => onProfileFieldChange("email", event.target.value)} />
                  </label>
                  <label className="settings-input">
                    <span>Phone number</span>
                    <input autoComplete="tel" disabled={saving || loading} maxLength={32} type="tel" value={profileForm.phone} onChange={(event) => onProfileFieldChange("phone", event.target.value)} />
                  </label>
                  <label className="settings-input">
                    <span>ID or passport number</span>
                    <input disabled={saving || loading} maxLength={80} value={profileForm.idOrPassportNumber} onChange={(event) => onProfileFieldChange("idOrPassportNumber", event.target.value)} />
                  </label>
                  <label className="settings-input">
                    <span>Place of issue</span>
                    <input disabled={saving || loading} maxLength={120} value={profileForm.idPlaceOfIssue} onChange={(event) => onProfileFieldChange("idPlaceOfIssue", event.target.value)} />
                  </label>
                </div>
                <footer className="settings-edit-footer">
                  <button type="button" className="settings-cancel-button" onClick={() => cancelEdit("profile")}>Cancel</button>
                  <button type="submit" className="settings-save-button" disabled={saving || loading}><Check size={15} />Save</button>
                </footer>
              </form>
            ) : (
              <dl className="settings-readonly-list">
                <div><dt>Email address</dt><dd>{value(accountProfile, "email", "Not set")}</dd></div>
                <div><dt>Phone number</dt><dd>{value(accountProfile, "phone", "Not set")}</dd></div>
                <div><dt>ID or passport number</dt><dd className="is-mono">{profileForm.idOrPassportNumber || "Not set"}</dd></div>
                <div><dt>Place of issue</dt><dd>{profileForm.idPlaceOfIssue || "Not set"}</dd></div>
              </dl>
            )}
          </section>
        )}

        {activeView === "account" && (
          <>
            <section className="prop-settings-card settings-account-card">
              <header className="settings-account-summary">
                <div className="settings-account-avatar-wrap">
                  <ProfileAvatar
                    src={profileImageUrl}
                    initials={initials}
                    className="settings-account-avatar"
                  />
                  <button
                    type="button"
                    className="settings-account-avatar-edit"
                    aria-label="Edit profile picture"
                    title="Edit profile picture"
                    disabled={saving || loading}
                    onClick={() => setEditing("account")}
                  >
                    <Plus size={15} strokeWidth={2.5} aria-hidden="true" />
                  </button>
                </div>
                <div className="settings-account-summary-name">
                  <strong>{value(accountProfile, "name", "User name")}</strong>
                  <span>User name</span>
                </div>
                <div className="settings-account-password">
                  <LockKeyhole size={17} aria-hidden="true" />
                  <span className="settings-password-mask">••••••••••••</span>
                </div>
                <button
                  type="button"
                  className="settings-account-edit-icon"
                  aria-label="Edit account"
                  title="Edit account"
                  disabled={saving || loading}
                  onClick={() => setEditing("account")}
                >
                  <Pencil size={17} aria-hidden="true" />
                </button>
              </header>
              {profileImageError && (
                <p className="settings-validation-message" role="alert">{profileImageError}</p>
              )}
            </section>

            {editing === "account" && (
              <div
                className="settings-account-modal-backdrop"
                onMouseDown={(event) => {
                  if (event.target === event.currentTarget) cancelEdit("account");
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && !saving) cancelEdit("account");
                }}
              >
                <section
                  className="settings-account-modal"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="settings-account-modal-title"
                >
                  <header className="settings-account-modal-header">
                    <div>
                      <h2 id="settings-account-modal-title">Edit account</h2>
                      <p>Update your picture, username, or password.</p>
                    </div>
                    <button
                      type="button"
                      className="settings-account-modal-close"
                      aria-label="Close account editor"
                      disabled={saving || loading}
                      autoFocus
                      onClick={() => cancelEdit("account")}
                    >
                      <X size={18} aria-hidden="true" />
                    </button>
                  </header>
                  <form onSubmit={(event) => void submitAccount(event)}>
                    <header className="settings-account-edit-header">
                      <label className="settings-avatar-picker">
                        <ProfileAvatar
                          src={avatarPreview ?? profileImageUrl}
                          initials={initials}
                          className="settings-account-avatar"
                        />
                        <span className="settings-avatar-add" aria-hidden="true">
                          <Plus size={16} strokeWidth={2.5} />
                        </span>
                        <input
                          accept="image/jpeg,image/png,image/webp"
                          aria-label="Add profile picture"
                          disabled={saving || loading}
                          type="file"
                          onChange={(event) => {
                            const file = event.currentTarget.files?.[0] ?? null;
                            if (!file) return;
                            if (
                              !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
                              file.size < 1 ||
                              file.size > 5 * 1024 * 1024
                            ) {
                              setAvatarInputError("Choose a JPEG, PNG, or WebP image no larger than 5 MB.");
                              event.currentTarget.value = "";
                              return;
                            }
                            setAvatarInputError(null);
                            setAvatarFile(file);
                          }}
                        />
                      </label>
                      <div>
                        <strong>Profile picture</strong>
                        <small>JPEG, PNG, or WebP. Maximum 5 MB.</small>
                      </div>
                    </header>
                    {(avatarInputError || profileImageError) && (
                      <p className="settings-validation-message" role="alert">
                        {avatarInputError ?? profileImageError}
                      </p>
                    )}
                    <div className="settings-edit-grid">
                      <label className="settings-input">
                        <span>User name</span>
                        <input
                          autoComplete="name"
                          disabled={saving || loading}
                          maxLength={160}
                          minLength={2}
                          required
                          value={profileForm.name}
                          onChange={(event) => onProfileFieldChange("name", event.target.value)}
                        />
                      </label>
                    </div>
                    <div className="settings-account-password-edit">
                      <div className="settings-account-password-heading">
                        <span><LockKeyhole size={16} aria-hidden="true" /> Password</span>
                        <button
                          type="button"
                          disabled={saving || loading}
                          onClick={() => {
                            const shouldChange = !changePassword;
                            setChangePassword(shouldChange);
                            if (!shouldChange) {
                              onPasswordFieldChange("currentPassword", "");
                              onPasswordFieldChange("newPassword", "");
                              onPasswordFieldChange("confirmPassword", "");
                            }
                          }}
                        >
                          {changePassword ? "Keep current password" : "Change password"}
                        </button>
                      </div>
                      {changePassword && (
                        <>
                          <div className="settings-security-toggle-row">
                            <span>Show passwords</span>
                            <button
                              type="button"
                              className="settings-visibility-toggle"
                              aria-pressed={showPasswords}
                              onClick={onToggleShowPasswords}
                            >
                              {showPasswords ? <EyeOff size={15} /> : <Eye size={15} />}
                              {showPasswords ? "Hide passwords" : "Show passwords"}
                            </button>
                          </div>
                          <div className="settings-security-fields">
                            <label className="settings-input">
                              <span>Current password</span>
                              <input
                                autoComplete="current-password"
                                disabled={saving || loading}
                                maxLength={128}
                                required
                                type={showPasswords ? "text" : "password"}
                                value={passwordForm.currentPassword}
                                onChange={(event) => onPasswordFieldChange("currentPassword", event.target.value)}
                              />
                            </label>
                            <label className="settings-input">
                              <span>New password</span>
                              <input
                                autoComplete="new-password"
                                aria-invalid={Boolean(passwordValidationMessage)}
                                disabled={saving || loading}
                                maxLength={128}
                                minLength={8}
                                required
                                type={showPasswords ? "text" : "password"}
                                value={passwordForm.newPassword}
                                onChange={(event) => onPasswordFieldChange("newPassword", event.target.value)}
                              />
                            </label>
                            <label className="settings-input">
                              <span>Confirm new password</span>
                              <input
                                autoComplete="new-password"
                                aria-invalid={Boolean(passwordValidationMessage)}
                                disabled={saving || loading}
                                maxLength={128}
                                minLength={8}
                                required
                                type={showPasswords ? "text" : "password"}
                                value={passwordForm.confirmPassword}
                                onChange={(event) => onPasswordFieldChange("confirmPassword", event.target.value)}
                              />
                            </label>
                          </div>
                          {passwordValidationMessage && (
                            <p className="settings-validation-message" role="alert">
                              {passwordValidationMessage}
                            </p>
                          )}
                        </>
                      )}
                    </div>
                    <footer className="settings-edit-footer">
                      <button
                        type="button"
                        className="settings-cancel-button"
                        disabled={saving || loading}
                        onClick={() => cancelEdit("account")}
                      >
                        Cancel
                      </button>
                      <button type="submit" className="settings-save-button" disabled={saving || loading}>
                        <Check size={15} aria-hidden="true" />
                        Save changes
                      </button>
                    </footer>
                  </form>
                </section>
              </div>
            )}
          </>
        )}

        {activeView === "payment" && (
          <div className="settings-payment-view">
            <div className="settings-payment-controls">
              <div className="settings-role-switch" role="group" aria-label="Payment profile role">
                <button type="button" aria-pressed={paymentMode === "owner"} onClick={() => { setEditing(null); setPaymentMode("owner"); }}>Owner / Landlord</button>
                <button type="button" aria-pressed={paymentMode === "management"} onClick={() => { setEditing(null); setPaymentMode("management"); }}>Management Co.</button>
              </div>
              <span className="settings-completion-pill">{completedPaymentFields}/{totalPaymentFields} complete</span>
            </div>

            <section className="prop-settings-card">
              <header className="prop-settings-card-header">
                <span className="settings-section-icon"><CreditCard size={18} /></span>
                <div className="prop-settings-card-title"><h2>Rent receiving account</h2></div>
                {editing !== "payment" && (
                  <button type="button" className="settings-edit-button" onClick={() => setEditing("payment")}>Edit</button>
                )}
              </header>
              {editing === "payment" ? (
                <form onSubmit={(event) => void submit(event, onSavePayment)}>
                  <div className="settings-edit-grid">
                    <label className="settings-input">
                      <span>Preferred payment method</span>
                      <select disabled={saving || loading} value={workspaceForm.landlordPaymentMethod ?? ""} onChange={(event) => onWorkspaceFieldChange("landlordPaymentMethod", event.target.value)}>
                        <option value="">Choose later</option>
                        <option value="BANK_TRANSFER">Bank transfer</option>
                        <option value="MOBILE_MONEY">Mobile money</option>
                        <option value="CASH">Cash</option>
                      </select>
                    </label>
                    <label className="settings-input">
                      <span>Bank or mobile money provider</span>
                      <input disabled={saving || loading} maxLength={160} value={workspaceForm.landlordBankName ?? ""} onChange={(event) => onWorkspaceFieldChange("landlordBankName", event.target.value)} />
                    </label>
                    <label className="settings-input">
                      <span>Account / MoMo number</span>
                      <input disabled={saving || loading} maxLength={80} value={workspaceForm.landlordBankAccount ?? ""} onChange={(event) => onWorkspaceFieldChange("landlordBankAccount", event.target.value)} />
                    </label>
                    <label className="settings-input">
                      <span>Account holder name</span>
                      <input disabled={saving || loading} maxLength={160} value={workspaceForm.landlordBankAccountOwner ?? ""} onChange={(event) => onWorkspaceFieldChange("landlordBankAccountOwner", event.target.value)} />
                    </label>
                  </div>
                  <footer className="settings-edit-footer">
                    <button type="button" className="settings-cancel-button" onClick={() => cancelEdit("payment")}>Cancel</button>
                    <button type="submit" className="settings-save-button" disabled={saving || loading}><Check size={15} />Save</button>
                  </footer>
                </form>
              ) : (
                <dl className="settings-readonly-list">
                  <div><dt>Preferred payment method</dt><dd>{paymentMethodLabels[workspaceForm.landlordPaymentMethod] ?? "Choose later"}</dd></div>
                  <div><dt>Bank or provider</dt><dd>{workspaceForm.landlordBankName || "Not set"}</dd></div>
                  <div><dt>Account / MoMo number</dt><dd className="is-mono">{workspaceForm.landlordBankAccount || "Not set"}</dd></div>
                  <div><dt>Account holder name</dt><dd>{workspaceForm.landlordBankAccountOwner || "Not set"}</dd></div>
                </dl>
              )}
            </section>

            {paymentMode === "management" && (
              <section className="prop-settings-card">
                <header className="prop-settings-card-header">
                  <span className="settings-section-icon"><UserRound size={18} /></span>
                  <div className="prop-settings-card-title"><h2>Default property owner details</h2></div>
                  {editing !== "owner" && (
                    <>
                      <button type="button" className="settings-autofill-button" onClick={autofillOwnerDetails}>Autofill from User Profile</button>
                      <button type="button" className="settings-edit-button" onClick={() => setEditing("owner")}>Edit</button>
                    </>
                  )}
                </header>
                {editing === "owner" ? (
                  <form onSubmit={(event) => void submit(event, onSaveOwnerDetails)}>
                    <div className="settings-edit-grid">
                      <label className="settings-input"><span>Landlord's full legal name</span><input disabled={saving || loading} maxLength={180} value={workspaceForm.landlordLegalName ?? ""} onChange={(event) => onWorkspaceFieldChange("landlordLegalName", event.target.value)} /></label>
                      <label className="settings-input"><span>Landlord ID or passport number</span><input disabled={saving || loading} maxLength={80} value={workspaceForm.landlordId ?? ""} onChange={(event) => onWorkspaceFieldChange("landlordId", event.target.value)} /></label>
                      <label className="settings-input"><span>ID or passport place of issue</span><input disabled={saving || loading} maxLength={120} value={workspaceForm.landlordIdPlace ?? ""} onChange={(event) => onWorkspaceFieldChange("landlordIdPlace", event.target.value)} /></label>
                      <label className="settings-input"><span>Landlord telephone</span><input autoComplete="tel" disabled={saving || loading} maxLength={32} type="tel" value={workspaceForm.landlordTel ?? ""} onChange={(event) => onWorkspaceFieldChange("landlordTel", event.target.value)} /></label>
                      <label className="settings-input"><span>Landlord approval email</span><input autoComplete="email" disabled={saving || loading} maxLength={320} type="email" value={workspaceForm.landlordApprovalEmail ?? ""} onChange={(event) => onWorkspaceFieldChange("landlordApprovalEmail", event.target.value)} /></label>
                    </div>
                    <footer className="settings-edit-footer">
                      <button type="button" className="settings-cancel-button" onClick={() => cancelEdit("owner")}>Cancel</button>
                      <button type="submit" className="settings-save-button" disabled={saving || loading}><Check size={15} />Save</button>
                    </footer>
                  </form>
                ) : (
                  <dl className="settings-readonly-list">
                    <div><dt>Landlord's full legal name</dt><dd>{workspaceForm.landlordLegalName || "Not set"}</dd></div>
                    <div><dt>Landlord ID or passport number</dt><dd className="is-mono">{workspaceForm.landlordId || "Not set"}</dd></div>
                    <div><dt>ID or passport place of issue</dt><dd>{workspaceForm.landlordIdPlace || "Not set"}</dd></div>
                    <div><dt>Landlord telephone</dt><dd>{workspaceForm.landlordTel || "Not set"}</dd></div>
                    <div><dt>Landlord approval email</dt><dd>{workspaceForm.landlordApprovalEmail || "Not set"}</dd></div>
                  </dl>
                )}
              </section>
            )}
          </div>
        )}

        {activeView === "audit" && (
          <section className="prop-settings-card settings-audit-card">
            <header className="settings-audit-page-header">
              <div>
                <h2>Audit log</h2>
                <span className="settings-completion-pill">{filteredLogs.length} Events</span>
              </div>
              <button type="button" className="settings-export-button" onClick={exportCsv}>
                <ArrowDownToLine size={15} aria-hidden="true" />
                Export CSV
              </button>
            </header>
            <div className="settings-audit-filters">
              <label className="settings-audit-filter-search">
                <Search size={15} aria-hidden="true" />
                <input
                  aria-label="Filter audit log"
                  placeholder="Filter by activity, resource ID, or user..."
                  value={auditSearch}
                  onChange={(event) => { setAuditSearch(event.target.value); setAuditPage(1); }}
                />
              </label>
              <select aria-label="Filter by category" value={auditCategoryFilter} onChange={(event) => { setAuditCategoryFilter(event.target.value); setAuditPage(1); }}>
                <option value="all">All categories</option>
                {auditCategories.map((category) => <option key={category} value={category}>{category}</option>)}
              </select>
            </div>
            <div className="settings-audit-table-wrap">
              <table className="settings-audit-ledger">
                <thead>
                  <tr><th scope="col">Activity</th><th scope="col">Resource</th><th scope="col">Actor</th><th scope="col">Date</th></tr>
                </thead>
                <tbody>
                  {visibleLogs.map((log) => {
                    const actor = log.user && typeof log.user === "object" ? log.user as RecordValue : {};
                    const category = auditCategory(log);
                    return (
                      <tr key={value(log, "id", `${value(log, "action")}-${value(log, "createdAt")}`)}>
                        <td><strong>{activityLabel(value(log, "action", "Activity"))}</strong><span className={`settings-audit-category is-${category.toLowerCase().replace(/[^a-z]+/g, "-")}`}>{category}</span></td>
                        <td className="is-mono">{value(log, "entityId", "—")}</td>
                        <td>{value(actor, "name", "System")}<small>{value(actor, "email")}</small></td>
                        <td className="settings-audit-date">{dateLabel(value(log, "createdAt"))}</td>
                      </tr>
                    );
                  })}
                  {!visibleLogs.length && (
                    <tr><td className="settings-audit-empty" colSpan={4}>{auditSearch || auditCategoryFilter !== "all" ? "No events match these filters." : "No audit events yet."}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <footer className="settings-pagination">
              <span>Showing {filteredLogs.length ? (currentPage - 1) * pageSize + 1 : 0}–{Math.min(currentPage * pageSize, filteredLogs.length)} of {filteredLogs.length} events</span>
              <div>
                <button type="button" aria-label="Previous page" disabled={currentPage <= 1} onClick={() => setAuditPage((page) => Math.max(1, page - 1))}><ChevronLeft size={16} />Prev</button>
                <span>{currentPage} / {totalPages}</span>
                <button type="button" aria-label="Next page" disabled={currentPage >= totalPages} onClick={() => setAuditPage((page) => Math.min(totalPages, page + 1))}>Next<ChevronRight size={16} /></button>
              </div>
            </footer>
          </section>
        )}
      </main>
    </div>
  );
}
