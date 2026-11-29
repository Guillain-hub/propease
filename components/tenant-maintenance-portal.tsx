"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { Info, LoaderCircle, Phone, Plus, UserRound, Wrench } from "lucide-react";

const apiBaseUrl = (process.env.NEXT_PUBLIC_API_URL ?? "/api/v1").replace(/\/+$/, "");

type PortalMedia = {
  id: string;
  fileId: string;
  stage: string;
  file?: { fileName: string; mimeType: string };
};

type PortalActivity = {
  id: string;
  action: string;
  details?: string | null;
  actorLabel: string;
  createdAt: string;
};

type PortalRequest = {
  id: string;
  category: string;
  description: string;
  priority: string;
  status: string;
  resolutionNotes?: string | null;
  assignedPersonName?: string | null;
  assignedPersonPhone?: string | null;
  managerNote?: string | null;
  createdAt: string;
  assignedTo?: { name?: string | null; phone?: string | null } | null;
  media: PortalMedia[];
  activities: PortalActivity[];
};

type PortalData = {
  tenant: { name: string };
  property: { name: string };
  unit: { unitNumber: string };
  requests: PortalRequest[];
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => undefined) as { message?: string | string[] } | undefined;
    const message = Array.isArray(body?.message) ? body.message.join(". ") : body?.message;
    throw new Error(message || `Request failed (${response.status})`);
  }
  return response.json() as Promise<T>;
}

function dateLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function maintenanceSummaryTitle(description: string, fallback: string) {
  const firstLine = description.split(/\r?\n/)[0]?.trim() ?? "";
  const title = firstLine.split(/[.!?](?:\s|$)/)[0].trim();
  return title || fallback;
}

async function uploadPhoto(token: string, file: File): Promise<string> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw new Error("Photos must be JPEG, PNG, or WebP images.");
  }
  if (file.size < 1 || file.size > 10 * 1024 * 1024) {
    throw new Error("Each photo must be between 1 byte and 10 MB.");
  }
  const base = `/tenant-maintenance/${encodeURIComponent(token)}/uploads`;
  const upload = await request<{ fileId: string; uploadUrl: string }>(`${base}/upload-url`, {
    method: "POST",
    body: JSON.stringify({ fileName: file.name, mimeType: file.type, sizeBytes: file.size }),
  });
  const response = await fetch(upload.uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": file.type },
    body: file,
  });
  if (!response.ok) throw new Error(`Could not upload ${file.name}.`);
  await request(`${base}/${upload.fileId}/complete`, { method: "POST" });
  return upload.fileId;
}

export function TenantMaintenancePortal({ token }: { token: string }) {
  const [portal, setPortal] = useState<PortalData | null>(null);
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState("NORMAL");
  const [requestPhotos, setRequestPhotos] = useState<File[]>([]);
  const [completionId, setCompletionId] = useState("");
  const [completionNotes, setCompletionNotes] = useState("");
  const [completionPhotos, setCompletionPhotos] = useState<File[]>([]);

  const refresh = useCallback(async () => {
    if (!token) {
      setLoading(false);
      setError("This maintenance link is missing its access token.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const data = await request<PortalData>(`/tenant-maintenance/${encodeURIComponent(token)}`);
      setPortal(data);
      const fileIds = [...new Set(data.requests.flatMap((item) => item.media.map((media) => media.fileId)))];
      const urls = await Promise.all(fileIds.map(async (fileId) => {
        const result = await request<{ downloadUrl: string }>(
          `/tenant-maintenance/${encodeURIComponent(token)}/media/${fileId}/download-url`,
        );
        return [fileId, result.downloadUrl] as const;
      }));
      setMediaUrls(Object.fromEntries(urls));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Maintenance information could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const photoFileIds = await Promise.all(requestPhotos.slice(0, 6).map((file) => uploadPhoto(token, file)));
      await request(`/tenant-maintenance/${encodeURIComponent(token)}/requests`, {
        method: "POST",
        body: JSON.stringify({ category, description, priority, photoFileIds }),
      });
      setCategory("");
      setDescription("");
      setPriority("NORMAL");
      setRequestPhotos([]);
      setSuccess("Your maintenance request has been submitted.");
      await refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Your request could not be submitted.");
    } finally {
      setSaving(false);
    }
  }

  async function submitCompletion(event: FormEvent<HTMLFormElement>, requestId: string) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const photoFileIds = await Promise.all(completionPhotos.slice(0, 6).map((file) => uploadPhoto(token, file)));
      await request(`/tenant-maintenance/${encodeURIComponent(token)}/requests/${requestId}/completion`, {
        method: "POST",
        body: JSON.stringify({ resolutionNotes: completionNotes, photoFileIds }),
      });
      setCompletionId("");
      setCompletionNotes("");
      setCompletionPhotos([]);
      setSuccess("Completion was reported to your property manager for verification.");
      await refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Completion could not be reported.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="tenant-maintenance-page">
      <header className="tenant-maintenance-header">
        <a className="tenant-maintenance-brand" href="/">PropEase</a>
        <span>Tenant maintenance</span>
      </header>
      <div className="tenant-maintenance-content">
        {loading ? (
          <div className="tenant-maintenance-loading"><LoaderCircle className="tenant-maintenance-spinner" size={20} /> Loading maintenance portal…</div>
        ) : portal ? (
          <>
            <section className="tenant-maintenance-welcome">
              <span className="tenant-maintenance-icon"><Wrench size={19} /></span>
              <div>
                <p>Welcome, {portal.tenant.name}</p>
                <h1>{portal.property.name} · {portal.unit.unitNumber}</h1>
                <span>Submit a repair request or follow up on work in progress.</span>
              </div>
            </section>
            {error && <p className="tenant-maintenance-message is-error" role="alert">{error}</p>}
            {success && <p className="tenant-maintenance-message is-success" role="status">{success}</p>}
            <section className="tenant-maintenance-panel">
              <div className="tenant-maintenance-panel-heading">
                <div><h2>Report a maintenance issue</h2><p>Include a clear description and photos if they help explain the problem.</p></div>
                <Plus size={18} />
              </div>
              <form className="tenant-maintenance-request-form" onSubmit={(event) => void submitRequest(event)}>
                <label>
                  <span>Issue type</span>
                  <input value={category} onChange={(event) => setCategory(event.currentTarget.value)} maxLength={100} required placeholder="e.g. Plumbing" />
                </label>
                <label>
                  <span>Priority</span>
                  <select value={priority} onChange={(event) => setPriority(event.currentTarget.value)}>
                    <option value="LOW">Low</option>
                    <option value="NORMAL">Normal</option>
                    <option value="HIGH">High</option>
                    <option value="URGENT">Urgent</option>
                  </select>
                </label>
                <label className="is-wide">
                  <span>Description</span>
                  <textarea value={description} onChange={(event) => setDescription(event.currentTarget.value)} minLength={5} maxLength={10000} required rows={4} placeholder="Describe the issue, where it is, and when it started." />
                </label>
                <label className="is-wide">
                  <span>Photos (up to 6, 10 MB each)</span>
                  <input accept="image/jpeg,image/png,image/webp" multiple type="file" onChange={(event) => setRequestPhotos(Array.from(event.currentTarget.files ?? []).slice(0, 6))} />
                </label>
                <button className="tenant-maintenance-submit" type="submit" disabled={saving}>
                  {saving ? "Submitting…" : "Submit request"}
                </button>
              </form>
            </section>
            <section className="tenant-maintenance-history">
              <div className="tenant-maintenance-panel-heading"><div><h2>Your maintenance history</h2><p>Updates and completion reports remain available here.</p></div></div>
              {portal.requests.length ? portal.requests.map((item) => {
                const assignedName = item.assignedPersonName || item.assignedTo?.name || "";
                const assignedPhone = item.assignedPersonPhone || item.assignedTo?.phone || "";
                const isAssigned = item.status === "ASSIGNED" && Boolean(assignedName);
                const phoneLink = assignedPhone.replace(/[^\d+*#]/g, "");
                return (
                  <article className={`tenant-maintenance-request-card${isAssigned ? " is-assigned" : ""}`} key={item.id}>
                    <header>
                      {isAssigned && <span className="tenant-maintenance-request-icon"><Wrench size={17} /></span>}
                      <div className={isAssigned ? "tenant-maintenance-request-heading" : undefined}>
                        <h3>{isAssigned ? maintenanceSummaryTitle(item.description, item.category) : item.category}</h3>
                        <p>
                          <span className={`tenant-maintenance-priority${["HIGH", "URGENT"].includes(item.priority) ? " is-high" : ""}`}>
                            {item.priority} priority
                          </span>
                          {!isAssigned && ` · Submitted ${dateLabel(item.createdAt)}`}
                        </p>
                      </div>
                      <span className={`tenant-maintenance-status is-${item.status.toLowerCase().replaceAll("_", "-")}`}>{item.status.replaceAll("_", " ")}</span>
                    </header>
                    {isAssigned ? (
                      <>
                        <div className="tenant-maintenance-assigned-contact">
                          <span><UserRound size={15} /> Technician: <strong>{assignedName}</strong></span>
                          {phoneLink && <a href={`tel:${phoneLink}`}><Phone size={14} /> {assignedPhone}</a>}
                          <details className="tenant-maintenance-request-details">
                            <summary>Details →</summary>
                            <p>{item.description}</p>
                          </details>
                        </div>
                        {item.managerNote && (
                          <div className="tenant-maintenance-assigned-update">
                            <Info size={15} />
                            <p><strong>Update:</strong> {item.managerNote}</p>
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        <p className="tenant-maintenance-description">{item.description}</p>
                        {(assignedName || assignedPhone) && (
                          <p className="tenant-maintenance-assignee">
                            Assigned to {assignedName || "worker"}{assignedPhone ? ` · ${assignedPhone}` : ""}
                          </p>
                        )}
                        {item.managerNote && (
                          <p className="tenant-maintenance-manager-note">
                            <strong>Manager update:</strong> {item.managerNote}
                          </p>
                        )}
                      </>
                    )}
                  {item.media.length > 0 && (
                    <div className="tenant-maintenance-photos">
                      {item.media.map((photo) => (
                        <a href={mediaUrls[photo.fileId]} key={photo.id} target="_blank" rel="noreferrer">
                          {photo.file?.fileName ?? "View photo"} · {photo.stage.toLowerCase()}
                        </a>
                      ))}
                    </div>
                  )}
                  {item.activities.length > 0 && (
                    <details className="tenant-maintenance-activity">
                      <summary>Activity history ({item.activities.length})</summary>
                      {item.activities.map((activity) => (
                        <p key={activity.id}>
                          <strong>{activity.action.replaceAll("_", " ")}</strong> · {activity.actorLabel} · {dateLabel(activity.createdAt)}
                          {activity.details ? ` — ${activity.details}` : ""}
                        </p>
                      ))}
                    </details>
                  )}
                  {item.status === "IN_PROGRESS" && (
                    completionId === item.id ? (
                      <form className="tenant-maintenance-completion-form" onSubmit={(event) => void submitCompletion(event, item.id)}>
                        <label>
                          <span>Completion details</span>
                          <textarea value={completionNotes} onChange={(event) => setCompletionNotes(event.currentTarget.value)} minLength={2} maxLength={10000} required rows={3} />
                        </label>
                        <label>
                          <span>Completion photos (optional)</span>
                          <input accept="image/jpeg,image/png,image/webp" multiple type="file" onChange={(event) => setCompletionPhotos(Array.from(event.currentTarget.files ?? []).slice(0, 6))} />
                        </label>
                        <div>
                          <button type="button" className="tenant-maintenance-cancel" onClick={() => setCompletionId("")}>Cancel</button>
                          <button className="tenant-maintenance-submit" type="submit" disabled={saving}>{saving ? "Sending…" : "Report completion"}</button>
                        </div>
                      </form>
                    ) : (
                      <button className="tenant-maintenance-report-completion" type="button" onClick={() => setCompletionId(item.id)}>Report completion</button>
                    )
                  )}
                  </article>
                );
              }) : (
                <div className="tenant-maintenance-empty"><Wrench size={18} /><strong>No maintenance requests yet</strong><span>Requests you submit will appear here.</span></div>
              )}
            </section>
          </>
        ) : (
          <section className="tenant-maintenance-invalid">
            <Wrench size={22} />
            <h1>Maintenance link unavailable</h1>
            <p>{error || "This link may have expired. Contact your property manager for a new one."}</p>
          </section>
        )}
      </div>
      <footer className="tenant-maintenance-footer">Secure tenant access powered by PropEase</footer>
    </div>
  );
}
