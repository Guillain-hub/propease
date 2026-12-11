"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, LoaderCircle, Send } from "lucide-react";
import { TenantLeaseDocument } from "@/components/tenant-lease-document";
import { leaseAgreementDocumentDataFromSnapshot } from "@/components/lease-agreement-document";

type JsonRecord = Record<string, unknown>;
type TenantResponse = "ACCEPTED" | "CHANGES_REQUESTED" | "DECLINED";

type LeaseReview = {
  status: string;
  response: TenantResponse | null;
  responseAt: string | null;
  docusignStatus?: string | null;
  tenantSignatureName?: string | null;
  tenantSignedAt?: string | null;
  expiresAt: string;
  agreementVersion: number;
  agreement: JsonRecord;
};

const apiBaseUrl = (process.env.NEXT_PUBLIC_API_URL ?? "/api/v1").replace(/\/+$/, "");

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
      return "You signed this lease with DocuSign.";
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
  const [startingSigning, setStartingSigning] = useState(false);
  const [completingSigning, setCompletingSigning] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [requestingChanges, setRequestingChanges] = useState(false);
  const completionAttempted = useRef(false);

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

  async function respond(
    responseAction: Exclude<TenantResponse, "ACCEPTED">,
    event?: FormEvent<HTMLFormElement>,
  ) {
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
            agreement: {
              ...current.agreement,
              execution: {
                ...(isRecord(current.agreement.execution) ? current.agreement.execution : {}),
                ...(typeof result.tenantSignatureName === "string"
                  ? { tenantSignatureName: result.tenantSignatureName }
                  : {}),
                ...(typeof result.tenantSignedAt === "string"
                  ? { tenantSignedAt: result.tenantSignedAt }
                  : {}),
              },
            },
          }
        : current);
      setRequestingChanges(false);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Your response could not be submitted.");
    } finally {
      setSubmitting(false);
    }
  }

  async function startSigning() {
    if (!token) return;
    setStartingSigning(true);
    setError("");
    try {
      const response = await fetch(
        `${apiBaseUrl}/tenant-lease-reviews/${encodeURIComponent(token)}/signing`,
        { method: "POST", cache: "no-store" },
      );
      if (!response.ok) {
        const body = await response.json().catch(() => undefined) as
          | { message?: string | string[] }
          | undefined;
        const detail = Array.isArray(body?.message) ? body.message.join(". ") : body?.message;
        throw new Error(detail || "DocuSign could not start. Please try again.");
      }
      const result = await response.json() as { signingUrl: string };
      if (!result.signingUrl) {
        throw new Error("DocuSign did not return a signing link.");
      }
      window.location.assign(result.signingUrl);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "DocuSign could not start.");
    } finally {
      setStartingSigning(false);
    }
  }

  async function completeSigning() {
    if (!token || completingSigning) return;
    setCompletingSigning(true);
    setError("");
    try {
      const response = await fetch(
        `${apiBaseUrl}/tenant-lease-reviews/${encodeURIComponent(token)}/signing/complete`,
        { method: "POST", cache: "no-store" },
      );
      if (!response.ok) {
        const body = await response.json().catch(() => undefined) as
          | { message?: string | string[] }
          | undefined;
        const detail = Array.isArray(body?.message) ? body.message.join(". ") : body?.message;
        throw new Error(detail || "DocuSign has not confirmed your signature yet.");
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
            docusignStatus: "completed",
            agreement: {
              ...current.agreement,
              execution: {
                ...(isRecord(current.agreement.execution) ? current.agreement.execution : {}),
                ...(typeof result.tenantSignatureName === "string"
                  ? { tenantSignatureName: result.tenantSignatureName }
                  : {}),
                ...(typeof result.tenantSignedAt === "string"
                  ? { tenantSignedAt: result.tenantSignedAt }
                  : {}),
                signatureProvider: "DOCUSIGN",
              },
            },
          }
        : current);
      const url = new URL(window.location.href);
      url.searchParams.delete("docusign");
      window.history.replaceState({}, "", url);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "DocuSign has not confirmed your signature yet.");
    } finally {
      setCompletingSigning(false);
    }
  }

  function openChangeRequest() {
    setRequestingChanges(true);
    document.getElementById("tenant-review-response-card")?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }

  const agreement = review?.agreement ?? {};
  const leaseDocument = useMemo(
    () => review
      ? leaseAgreementDocumentDataFromSnapshot(review.agreement)
      : null,
    [review?.agreement],
  );
  const reviewed = Boolean(review?.responseAt || review?.response);
  const reviewable = review?.status === "PENDING_TENANT_REVIEW" && !reviewed;
  const docusignState = review?.docusignStatus?.toLowerCase();

  useEffect(() => {
    if (!reviewable || completionAttempted.current) return;
    const returnedFromDocuSign =
      new URLSearchParams(window.location.search).get("docusign") === "completed";
    if (!returnedFromDocuSign && review?.docusignStatus?.toLowerCase() !== "completed") {
      return;
    }
    completionAttempted.current = true;
    void completeSigning();
  }, [reviewable, review?.docusignStatus]);

  return (
    <section className="tenant-review-page">
      {loading ? (
        <div className="tenant-review-card">
          <div className="tenant-review-state" role="status">
            <LoaderCircle className="tenant-review-spinner" size={24} />
            <p>Loading your lease agreement…</p>
          </div>
        </div>
      ) : error && !review ? (
        <div className="tenant-review-card">
          <div className="tenant-review-state is-error" role="alert">
            <AlertCircle size={25} />
            <h1>Unable to open this lease</h1>
            <p>{error}</p>
          </div>
        </div>
      ) : review ? (
        <>
          <section className="tenant-review-document-section" aria-label="Lease agreement review">
            <div className="tenant-review-document-heading">
              <div>
                <h2>Lease agreement</h2>
                <p>Full agreement · Version {review.agreementVersion}</p>
              </div>
              <span>{reviewable ? "Awaiting your response" : "Review record"}</span>
            </div>
            <TenantLeaseDocument
              document={leaseDocument ?? leaseAgreementDocumentDataFromSnapshot(review.agreement)}
              fileName={`PropEase-Lease-${(leaseDocument ?? leaseAgreementDocumentDataFromSnapshot(review.agreement)).reference}.pdf`}
              toolbarActions={reviewable && !requestingChanges ? (
                <>
                  <button
                    type="button"
                    className="tenant-review-toolbar-request"
                    disabled={submitting}
                    onClick={openChangeRequest}
                  >
                    Request changes
                  </button>
                  <button
                    type="button"
                    className="tenant-review-toolbar-approve"
                    disabled={submitting || startingSigning || completingSigning}
                    onClick={() => docusignState === "completed"
                      ? void completeSigning()
                      : void startSigning()}
                  >
                    {startingSigning || completingSigning
                      ? "Connecting to DocuSign…"
                      : docusignState === "completed"
                        ? "Confirm DocuSign signature"
                        : docusignState === "sent" || docusignState === "delivered"
                          ? "Continue with DocuSign"
                          : "Sign with DocuSign"}
                  </button>
                </>
              ) : null}
            >
              <div className="tenant-review-card tenant-review-response-card" id="tenant-review-response-card">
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
                          : "Sign this lease securely with DocuSign, or request a change."}
                    </p>
                  </div>
                  {review.expiresAt && !reviewed && (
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

                {review.response === "ACCEPTED" && (
                  <a
                    className="tenant-review-signed-download"
                    href={`${apiBaseUrl}/tenant-lease-reviews/${encodeURIComponent(token)}/document`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Download signed DocuSign PDF
                  </a>
                )}

                {error && <p className="tenant-review-inline-error" role="alert">{error}</p>}
                <p className="tenant-review-footnote">
                  {review.response
                    ? review.response === "ACCEPTED"
                      ? "Your DocuSign signature has been recorded. Your property manager has been notified."
                      : "Your property manager has been notified of your response."
                    : "Signing opens a secure DocuSign session. No rent or deposit payment is made through this page."}
                </p>
              </div>
            </TenantLeaseDocument>
          </section>
        </>
      ) : null}
    </section>
  );
}
