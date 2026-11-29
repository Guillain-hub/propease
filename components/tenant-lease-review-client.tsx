"use client";

import { useEffect, useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, LoaderCircle, Send } from "lucide-react";
import { TenantLeaseDocument } from "@/components/tenant-lease-document";

type JsonRecord = Record<string, unknown>;
type TenantResponse = "ACCEPTED" | "CHANGES_REQUESTED" | "DECLINED";

type LeaseReview = {
  status: string;
  response: TenantResponse | null;
  responseAt: string | null;
  tenantSignatureName?: string | null;
  tenantSignedAt?: string | null;
  expiresAt: string;
  agreementVersion: number;
  agreement: JsonRecord;
};

const apiBaseUrl = (process.env.NEXT_PUBLIC_API_URL ?? "/api/v1").replace(/\/+$/, "");
const leaseDocumentApiBaseUrl = (
  process.env.NEXT_PUBLIC_LEASE_DOCUMENT_API_BASE_URL || apiBaseUrl
).replace(/\/+$/, "");

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown, fallback = "—"): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : fallback;
}

function formatDate(value: unknown): string {
  if (typeof value !== "string") return "—";
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(undefined, { dateStyle: "long" }).format(date);
}

function responseLabel(response: TenantResponse): string {
  switch (response) {
    case "ACCEPTED":
      return "You accepted this lease offer.";
    case "CHANGES_REQUESTED":
      return "You requested changes to this lease offer.";
    case "DECLINED":
      return "You declined this lease offer.";
  }
}

export function TenantLeaseReviewClient({ token }: { token: string }) {
  const [review, setReview] = useState<LeaseReview | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [requestingChanges, setRequestingChanges] = useState(false);
  const [signatureName, setSignatureName] = useState("");
  const [signatureConsent, setSignatureConsent] = useState(false);

  useEffect(() => {
    let active = true;
    if (!token) {
      setReview(null);
      setError("This lease review link is missing its secure token.");
      setLoading(false);
      return () => { active = false; };
    }

    setReview(null);
    setLoading(true);
    setError("");
    fetch(`${apiBaseUrl}/tenant-lease-reviews/${encodeURIComponent(token)}`, {
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) {
          const body = await response.json().catch(() => undefined) as
            | { message?: string | string[] }
            | undefined;
          const detail = Array.isArray(body?.message) ? body.message.join(". ") : body?.message;
          throw new Error(detail || "This lease review link is invalid or has expired.");
        }
        return response.json() as Promise<LeaseReview>;
      })
      .then((data) => {
        if (active) setReview(data);
      })
      .catch((requestError: unknown) => {
        if (active) {
          setError(requestError instanceof Error ? requestError.message : "The lease could not be loaded.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [token]);

  async function respond(responseAction: TenantResponse, event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!token) return;
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch(
        `${apiBaseUrl}/tenant-lease-reviews/${encodeURIComponent(token)}/response`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            response: responseAction,
            ...(responseAction === "ACCEPTED"
              ? { signatureName: signatureName.trim(), signatureConsent }
              : {}),
            ...(responseAction === "CHANGES_REQUESTED" ? { message: message.trim() } : {}),
          }),
          cache: "no-store",
        },
      );
      if (!response.ok) {
        const body = await response.json().catch(() => undefined) as
          | { message?: string | string[] }
          | undefined;
        const detail = Array.isArray(body?.message) ? body.message.join(". ") : body?.message;
        throw new Error(detail || "Your response could not be submitted. Please try again.");
      }
      const result = await response.json() as {
        status: string;
        response: TenantResponse;
        responseAt: string;
        tenantSignatureName?: string | null;
        tenantSignedAt?: string | null;
      };
      setReview((current) => current
        ? {
            ...current,
            status: result.status,
            response: result.response,
            responseAt: result.responseAt,
            tenantSignatureName: result.tenantSignatureName,
            tenantSignedAt: result.tenantSignedAt,
          }
        : current);
      setRequestingChanges(false);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Your response could not be submitted.");
    } finally {
      setSubmitting(false);
    }
  }

  const agreement = review?.agreement ?? {};
  const tenant = isRecord(agreement.tenant) ? agreement.tenant : {};
  const tenantLegalName = text(tenant.legalName, "").trim();
  const signatureNameMatches = Boolean(tenantLegalName)
    && signatureName.trim().toLocaleLowerCase() === tenantLegalName.toLocaleLowerCase();
  const signatureGuidance = !tenantLegalName
    ? "We couldn't verify the legal name on this lease. Contact your property manager."
    : !signatureName.trim()
      ? `Enter “${tenantLegalName}” as your legal signature.`
      : !signatureNameMatches
        ? `The entered name doesn't match. Use “${tenantLegalName}” exactly.`
        : !signatureConsent
          ? "Check the box to confirm your electronic signature."
          : "Your name and consent are ready to submit.";
  const reviewed = Boolean(review?.responseAt || review?.response);
  const reviewable = review?.status === "PENDING_TENANT_REVIEW" && !reviewed;
  const documentUrl = token
    ? `${leaseDocumentApiBaseUrl}/tenant-lease-reviews/${encodeURIComponent(token)}/document`
    : "";

  return (
    <section className="tenant-review-page">
      {loading ? (
        <div className="tenant-review-card">
          <div className="tenant-review-brand">PROPEASE <span>LEASE REVIEW</span></div>
          <div className="tenant-review-state" role="status">
            <LoaderCircle className="tenant-review-spinner" size={24} />
            <p>Loading your lease agreement…</p>
          </div>
        </div>
      ) : error && !review ? (
        <div className="tenant-review-card">
          <div className="tenant-review-brand">PROPEASE <span>LEASE REVIEW</span></div>
          <div className="tenant-review-state is-error" role="alert">
            <AlertCircle size={25} />
            <h1>Unable to open this lease</h1>
            <p>{error}</p>
          </div>
        </div>
      ) : review ? (
        <>
          <div className="tenant-review-review-header">
            <div className="tenant-review-review-brand-row">
              <div className="tenant-review-brand">PROPEASE <span>LEASE REVIEW</span></div>
              <span className="tenant-review-secure-label">Secure tenant review</span>
            </div>
            <header className="tenant-review-header">
              <div>
                <span className="tenant-review-eyebrow">AGREEMENT VERSION {review.agreementVersion}</span>
                <h1>Review your lease</h1>
              </div>
              <p>Read the agreement, then sign or request changes from your property manager.</p>
            </header>
          </div>

          <section className="tenant-review-document-section" aria-label="Lease agreement document">
            <div className="tenant-review-document-heading">
              <div>
                <h2>Lease agreement</h2>
                <p>Full document · Version {review.agreementVersion}</p>
              </div>
              <span>{reviewable ? "Awaiting your response" : "Review record"}</span>
            </div>
            <TenantLeaseDocument src={documentUrl} />
          </section>

          <div className="tenant-review-card tenant-review-response-card">
            <div className="tenant-review-response-card-header">
              <div>
                <span className="tenant-review-eyebrow">LEASE RESPONSE</span>
                <h2>
                  {review.response
                    ? "Response recorded"
                    : requestingChanges
                      ? "Request a change"
                      : "Respond to this lease"}
                </h2>
                <p>
                  {review.response
                    ? "Your property manager has been notified."
                    : requestingChanges
                      ? "Describe what you would like changed in the agreement."
                      : "Confirm your legal name, then accept the lease or request a change."}
                </p>
              </div>
              {review.expiresAt && (
                <span className="tenant-review-expiry-badge">
                  Link expires {formatDate(review.expiresAt)}
                </span>
              )}
            </div>

            {review.response && (
              <div className="tenant-review-response" role="status">
                <CheckCircle2 size={18} />
                <span>{responseLabel(review.response)}</span>
              </div>
            )}

            {reviewable && !requestingChanges && (
              <>
                <form
                  id="tenant-review-signature-form"
                  className="tenant-review-signature-form"
                  onSubmit={(event) => respond("ACCEPTED", event)}
                >
                  <label htmlFor="tenant-lease-signature-name">Type your full legal name to sign</label>
                  <input
                    id="tenant-lease-signature-name"
                    required
                    maxLength={180}
                    autoComplete="name"
                    aria-describedby="tenant-review-signature-guidance"
                    value={signatureName}
                    onChange={(event) => setSignatureName(event.target.value)}
                  />
                  <label className="tenant-review-signature-consent">
                    <input
                      type="checkbox"
                      required
                      checked={signatureConsent}
                      aria-describedby="tenant-review-signature-guidance"
                      onChange={(event) => setSignatureConsent(event.target.checked)}
                    />
                    <span>I intend my typed name to be my electronic signature and agree to this lease.</span>
                  </label>
                  <p
                    id="tenant-review-signature-guidance"
                    className="tenant-review-signature-guidance"
                    role="status"
                    aria-live="polite"
                  >
                    {signatureGuidance}
                  </p>
                </form>
                <div className="tenant-review-response-actions">
                  <button
                    type="submit"
                    form="tenant-review-signature-form"
                    className="tenant-review-accept"
                    disabled={submitting || !signatureNameMatches || !signatureConsent}
                  >
                    {submitting ? <LoaderCircle className="tenant-review-spinner" size={16} /> : null}
                    Sign and accept lease
                  </button>
                  <button type="button" className="tenant-review-secondary" disabled={submitting} onClick={() => setRequestingChanges(true)}>
                    Request changes
                  </button>
                  <button type="button" className="tenant-review-decline" disabled={submitting} onClick={() => respond("DECLINED")}>
                    Decline
                  </button>
                </div>
              </>
            )}

            {reviewable && requestingChanges && (
              <form className="tenant-review-change-form" onSubmit={(event) => respond("CHANGES_REQUESTED", event)}>
                <label htmlFor="tenant-review-message">What would you like changed?</label>
                <textarea
                  id="tenant-review-message"
                  required
                  maxLength={2000}
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                  rows={4}
                />
                <div className="tenant-review-response-actions">
                  <button type="submit" className="tenant-review-accept" disabled={submitting || !message.trim()}>
                    {submitting ? <LoaderCircle className="tenant-review-spinner" size={16} /> : <Send size={15} />}
                    Submit request
                  </button>
                  <button type="button" className="tenant-review-secondary" disabled={submitting} onClick={() => setRequestingChanges(false)}>
                    Cancel
                  </button>
                </div>
              </form>
            )}

            {!reviewed && !reviewable && (
              <p className="tenant-review-inline-error" role="status">
                This lease offer is no longer open for a response. Contact your property manager if you need help.
              </p>
            )}

            {error && <p className="tenant-review-inline-error" role="alert">{error}</p>}
            <p className="tenant-review-footnote">
              {review.response
                ? review.response === "ACCEPTED"
                  ? `Your electronic signature${review.tenantSignatureName ? ` from ${review.tenantSignatureName}` : ""} has been recorded. Your property manager has been notified.`
                  : "Your property manager has been notified of your response."
                : "Signing records your electronic acceptance of this agreement. No rent or deposit payment is made through this page."}
            </p>
          </div>
        </>
      ) : null}
    </section>
  );
}
