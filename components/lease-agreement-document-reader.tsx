"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Download, Minus, Plus, Printer, X } from "lucide-react";
import Image from "next/image";
import type { LeaseAgreementDocumentData } from "./lease-agreement-document";

export function LeaseAgreementDocumentReader({
  document,
  fileName,
  onReady,
  onEdit,
  openLabel = "Open lease PDF",
}: {
  document: LeaseAgreementDocumentData;
  fileName: string;
  onReady: (ready: boolean) => void;
  onEdit: () => void;
  openLabel?: string;
}) {
  const [zoom, setZoom] = useState(100);
  const [printError, setPrintError] = useState("");
  const [isOpen, setIsOpen] = useState(true);

  useEffect(() => {
    onReady(true);
    return () => onReady(false);
  }, [document, onReady]);

  useEffect(() => {
    if (!isOpen) return;
    const previousOverflow = window.document.body.style.overflow;
    window.document.body.style.overflow = "hidden";
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  function handlePrint() {
    setPrintError("");
    const previousTitle = window.document.title;
    const restoreTitle = () => {
      window.document.title = previousTitle;
      window.removeEventListener("afterprint", restoreTitle);
    };

    try {
      window.document.title = fileName.replace(/\.pdf$/i, "");
      window.addEventListener("afterprint", restoreTitle, { once: true });
      window.print();
    } catch (printFailure) {
      restoreTitle();
      setPrintError(
        printFailure instanceof Error
          ? printFailure.message
          : "The PDF export could not be opened.",
      );
    }
  }

  const reader = isOpen ? (
    <div
      className="lease-agreement-reader-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) setIsOpen(false);
      }}
    >
      <section
        className="lease-agreement-reader-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lease-agreement-reader-title"
      >
    <div className="lease-agreement-reader">
      <header className="lease-agreement-reader-toolbar">
        <div className="lease-agreement-reader-file">
          <span className="lease-agreement-reader-badge">PDF</span>
          <div className="lease-agreement-reader-file-copy">
            <h2 id="lease-agreement-reader-title" title={fileName}>{fileName}</h2>
            <span className="lease-agreement-reader-status">
              Lease preview
            </span>
          </div>
        </div>
        <div className="lease-agreement-reader-controls">
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => setZoom((current) => Math.max(80, current - 10))}
            disabled={zoom <= 80}
          >
            <Minus size={15} aria-hidden="true" />
          </button>
          <span className="lease-agreement-reader-zoom" aria-live="polite">
            {zoom}%
          </span>
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => setZoom((current) => Math.min(120, current + 10))}
            disabled={zoom >= 120}
          >
            <Plus size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="lease-agreement-reader-edit"
            onClick={onEdit}
          >
            Edit
          </button>
          <button
            type="button"
            className="lease-agreement-reader-download"
            onClick={handlePrint}
            title="Choose Save as PDF in the browser print dialog."
          >
            <Download size={15} aria-hidden="true" />
            Save as PDF
          </button>
          <button type="button" onClick={handlePrint}>
            <Printer size={15} aria-hidden="true" />
            Print
          </button>
          <button
            type="button"
            className="lease-agreement-reader-close"
            aria-label="Close document preview"
            onClick={() => setIsOpen(false)}
          >
            <X size={17} aria-hidden="true" />
          </button>
        </div>
      </header>

      {printError && (
        <p className="lease-agreement-reader-error" role="alert">
          {printError}
        </p>
      )}

      <div className="lease-agreement-reader-viewport">
        <div
          className="lease-agreement-paper-scale"
          style={{
            transform: `scale(${zoom / 100})`,
            transformOrigin: "top center",
          }}
        >
          <article className="lease-agreement-paper">
            <div className="lease-agreement-running-header">
              <Image
                className="lease-agreement-brand"
                src="/images/new logo.png"
                alt="PropEase"
                width={138}
                height={46}
              />
              <span>REF: {document.reference}</span>
            </div>

            <header className="lease-agreement-title-block">
              <p>REPUBLIC OF RWANDA · RESIDENTIAL TENANCY CONTRACT</p>
              <h1>RESIDENTIAL LEASE AGREEMENT</h1>
              <span>
                Currency: <strong>{document.currency}</strong>
                <i aria-hidden="true">·</i>
                Payment frequency: <strong>{document.paymentFrequency}</strong>
              </span>
              <span className="lease-agreement-generated-date">
                Generated: {document.generatedDate}
              </span>
            </header>

            <p className="lease-agreement-preamble">
              This Residential Lease Agreement (the <strong>“Agreement”</strong>)
              is entered into on <strong>{document.leaseStart}</strong>, by and
              between:
            </p>

            <section className="lease-agreement-parties">
              <h2>PARTIES AND PREMISES</h2>
              <p>
                <strong>1. THE LESSOR (LANDLORD):</strong>{" "}
                <strong>{document.landlordName}</strong>, reachable at{" "}
                <strong>{document.landlordPhone}</strong>
                {document.managementCompanyMode && (
                  <>
                    {" "}(represented in administration by the appointed
                    Property Management Company, approval email:{" "}
                    <strong>{document.landlordEmail}</strong>)
                  </>
                )}
                , hereinafter referred to as the <strong>“Landlord”</strong>.
              </p>
              <p>
                <strong>2. THE LESSEE (TENANT):</strong>{" "}
                <strong>{document.tenantName}</strong>, holder of National ID /
                Passport No. <strong>{document.tenantId}</strong>, issued at{" "}
                <strong>{document.tenantIssuePlace}</strong>, email{" "}
                <strong>{document.tenantEmail}</strong>, hereinafter referred to
                as the <strong>“Tenant”</strong>.
              </p>
              <p>
                <strong>3. THE PREMISES:</strong> The Landlord hereby agrees to
                lease to the Tenant, and the Tenant agrees to rent from the
                Landlord for strictly residential purposes, the residential
                premises known and designated as{" "}
                <strong>{document.premises}</strong> at{" "}
                <strong>{document.propertyAddress}</strong> (the{" "}
                <strong>“Premises”</strong>).
              </p>
            </section>

            <section className="lease-agreement-article">
              <h2>ARTICLE 1 — FIXED LEASE TERM</h2>
              <p>
                This Agreement shall be for a fixed residential term commencing
                on <strong>{document.leaseStart}</strong> and expiring on{" "}
                <strong>{document.leaseEnd}</strong>. During this agreed fixed
                period, the base rental rate set forth in Article 2 shall remain
                fixed and shall not be converted into an open-ended
                month-to-month tenancy unless executed in writing by both
                parties.
              </p>
            </section>

            <section className="lease-agreement-article">
              <h2>ARTICLE 2 — RENT, SECURITY DEPOSIT &amp; MOVE-IN PAYMENT</h2>
              <p>
                <strong>2.1 Base Rent &amp; Due Date.</strong> The Tenant agrees
                to pay a fixed base rent of <strong>{document.monthlyRent}</strong>{" "}
                per month, payable{" "}
                <strong>{document.paymentFrequency.toLowerCase()}</strong> in
                advance on or before the <strong>{document.dueDay}</strong> day of
                each billing period.
              </p>
              <p>
                <strong>2.2 Advance Rent Credit.</strong>{" "}
                {document.advanceEnabled ? (
                  <>
                    Upon execution of this Agreement, the Tenant shall pay
                    advance rent in the sum of{" "}
                    <strong>{document.advanceRent}</strong>, covering{" "}
                    <strong>
                      {document.advanceMonths === "0"
                        ? "less than one full month"
                        : `${document.advanceMonths} full ${document.advanceMonths === "1" ? "month" : "months"}`}
                    </strong>{" "}
                    of occupancy
                    {document.advanceRentCredit && (
                      <>
                        , with{" "}
                        <strong>{document.advanceRentCredit}</strong> remaining
                        as a rent credit
                      </>
                    )}
                    . Subsequent recurring rent payments shall resume
                    automatically once the advance rent credit period has elapsed.
                    {document.nextRentPaymentDate && (
                      <>
                        {" "}The next rent payment is due{" "}
                        <strong>{document.nextRentPaymentDate}</strong>.
                      </>
                    )}
                  </>
                ) : (
                  "No advance rent is paid under this Agreement."
                )}
              </p>
              <p>
                <strong>2.3 Refundable Security Deposit.</strong> Prior to taking
                possession of the Premises, the Tenant shall deposit with the
                Landlord a refundable security deposit of{" "}
                <strong>{document.securityDeposit}</strong>. This deposit shall
                be held as security against unpaid rent, utility arrears, or
                damage to the Premises beyond ordinary wear and tear, and shall
                be refunded within{" "}
                <strong>{document.depositReturnDays} calendar days</strong>{" "}
                following vacant possession and final inspection, subject to
                agreed deductions.
              </p>

              <div className="lease-agreement-schedule">
                <h3>SCHEDULE A — MOVE-IN FINANCIAL SUMMARY ({document.currency})</h3>
                <table>
                  <tbody>
                    <tr>
                      <th>
                        {document.advanceEnabled
                          ? `Advance Rent (${document.advanceMonths} full ${document.advanceMonths === "1" ? "month" : "months"} @ ${document.monthlyRent}/mo)`
                          : "First Month Base Rent"}
                      </th>
                      <td>
                        {document.advanceEnabled
                          ? document.advanceRent
                          : document.monthlyRent}
                      </td>
                    </tr>
                    <tr>
                      <th>
                        Refundable Security Deposit (returnable within{" "}
                        {document.depositReturnDays} days post move-out)
                      </th>
                      <td>{document.securityDeposit}</td>
                    </tr>
                    <tr className="lease-agreement-schedule-total">
                      <th>Total Move-In Amount Payable Prior to Activation</th>
                      <td>{document.totalMoveInPayable}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>

            <section className="lease-agreement-article">
              <h2>
                {document.paymentMethod === "Cash"
                  ? "ARTICLE 3 — CASH PAYMENTS & RECEIPTS"
                  : "ARTICLE 3 — DESIGNATED PAYMENT DETAILS & PAYMENT PROOF"}
              </h2>
              <p>
                {document.paymentMethod === "Cash" ? (
                  <>
                    Rent and other lease payments shall be paid in cash to the
                    Landlord. The Landlord shall issue a written receipt for
                    each payment.
                  </>
                ) : (
                  <>
                    All rental and deposit payments shall be made via{" "}
                    <strong>{document.paymentMethod}</strong> to the designated
                    account below, quoting the payment reference. The Tenant
                    shall provide proof of payment to the Landlord.
                  </>
                )}
              </p>
              {document.paymentMethod !== "Cash" && (
                <dl className="lease-agreement-banking-grid">
                  {document.paymentMethod === "Bank payment" && (
                    <div>
                      <dt>Bank</dt>
                      <dd>{document.bankProvider}</dd>
                    </div>
                  )}
                  <div>
                    <dt>
                      {document.paymentMethod === "Mobile money"
                        ? "Mobile money number"
                        : "Account number"}
                    </dt>
                    <dd>{document.accountNumber}</dd>
                  </div>
                  <div>
                    <dt>Account Owner Name</dt>
                    <dd>{document.accountOwner}</dd>
                  </div>
                  <div>
                    <dt>Payment Reference</dt>
                    <dd>{document.paymentReference}</dd>
                  </div>
                </dl>
              )}
            </section>

            <section className="lease-agreement-article">
              <h2>ARTICLE 4 — UTILITIES, OCCUPANCY &amp; HOUSE RULES</h2>
              <p>
                <strong>4.1 Allocation of Utilities.</strong> The Landlord shall
                cover and pay for{" "}
                <strong>
                  {document.landlordUtilities.join(", ") || "no recurring utilities"}
                </strong>
                .
              </p>
              <p>
                <strong>4.2 Occupancy, Pets &amp; Subletting.</strong> Occupancy
                shall not exceed <strong>{document.maxOccupants}</strong>{" "}
                permanent resident(s). Pets on the Premises are{" "}
                <strong>{document.petsAllowed}</strong>. Subletting, assigning,
                or transferring possession of the Premises in whole or in part is{" "}
                <strong>{document.sublettingAllowed}</strong>.
              </p>
              <p>
                <strong>4.3 Maintenance &amp; Care.</strong> The
                Landlord shall maintain the structural integrity and essential
                installations of the Premises, whereas the Tenant shall promptly
                repair damage caused by the Tenant’s misuse or negligence. The
                Tenant shall keep the Premises clean and promptly report
                maintenance concerns to the Landlord.
              </p>
            </section>

            <section className="lease-agreement-article">
              <h2>ARTICLE 5 — RENEWAL &amp; EARLY TERMINATION</h2>
              <p>
                <strong>5.1 Lease Renewal &amp; Escalation.</strong> Either party
                shall notify the other in writing at least{" "}
                <strong>{document.renewalNoticeDays} days</strong> prior to
                expiration regarding renewal or intent to vacate.
                {document.renewalIncreasePercent !== "" && (
                  <>
                    {" "}Upon renewal for a subsequent term, the proposed
                    monthly rent increase is{" "}
                    <strong>{document.renewalIncreasePercent}%</strong>, subject
                    to written agreement.
                  </>
                )}
              </p>
              <p>
                <strong>5.2 Early Termination.</strong> If the Tenant elects to
                terminate before the fixed expiration date, the Tenant must
                provide at least{" "}
                <strong>{document.earlyExitNoticeDays} days’</strong> prior
                written notice and pay an early-termination fee equal to{" "}
                <strong>{document.earlyExitPenaltyPercent}%</strong> of the
                remaining unpaid rent balance through the end of the fixed term.
              </p>
            </section>

            <section className="lease-agreement-article">
              <h2>ARTICLE 6 — MOVE-IN INSPECTION &amp; SPECIAL CONDITIONS</h2>
              <p className="lease-agreement-special-conditions">
                {document.inspectionAndConditions ||
                  "The Tenant acknowledges receipt of the Premises in clean, habitable condition and agrees to return all keys, access devices, and fixtures in the same condition at the conclusion of the tenancy, fair wear and tear excepted. The parties should record the move-in condition in writing, with photographs where practical."}
              </p>
            </section>

            <section className="lease-agreement-article">
              <h2>ARTICLE 7 — EXECUTION &amp; SIGNATURES</h2>
              <p>
                IN WITNESS WHEREOF, the parties confirm that they have reviewed
                the terms of this Agreement. Signatures may be made below or
                through a signing service separately arranged by the parties.
                PropEase does not initiate a DocuSign signing request.
              </p>
              <p className="lease-agreement-receipt-note">
                Tenant attaches proof of payment for{" "}
                <strong>{document.totalMoveInPayable}</strong> and signs before
                lease activation.
              </p>
              <div className="lease-agreement-signature-grid">
                <div>
                  <span>Landlord / Lessor Signature</span>
                  <i aria-hidden="true" />
                  <small>Date</small>
                  <i aria-hidden="true" />
                </div>
                <div>
                  <span>Tenant / Lessee Signature</span>
                  <i aria-hidden="true" />
                  <small>Date</small>
                  <i aria-hidden="true" />
                </div>
                {document.includeWitness && (
                  <>
                    <div>
                      <span>Witness 1 Signature</span>
                      <i aria-hidden="true" />
                      <small>Date</small>
                      <i aria-hidden="true" />
                    </div>
                    <div>
                      <span>Witness 2 Signature</span>
                      <i aria-hidden="true" />
                      <small>Date</small>
                      <i aria-hidden="true" />
                    </div>
                  </>
                )}
              </div>
            </section>

            <p className="lease-agreement-legal-review">
              Draft for party review. Have a qualified Rwandan lawyer or notary
              review this template before relying on it. PropEase does not
              provide legal advice or guarantee enforceability.
            </p>

            <footer className="lease-agreement-running-footer">
              <span>Generated electronically by PropEase</span>
              <span>Draft for review · Signing service not connected</span>
            </footer>
          </article>
        </div>
      </div>
    </div>
      </section>
    </div>
  ) : null;

  return (
    <>
      {!isOpen && (
        <button
          type="button"
          className="lease-agreement-preview-open"
          onClick={() => setIsOpen(true)}
        >
          {openLabel}
        </button>
      )}
      {typeof window !== "undefined" && reader
        ? createPortal(reader, window.document.body)
        : null}
    </>
  );
}
