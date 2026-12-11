"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Home,
} from "lucide-react";
import { useAuthenticatedUser } from "@/components/auth-user-context";

type AccountType = "landlord" | "company";
type CountryOption = { code: string; label: string; currency: string };
type ApiError = { message?: string | string[] };

const apiBaseUrl = (
  process.env.NEXT_PUBLIC_API_URL ?? "/api/v1"
).replace(/\/+$/, "");

const countries: CountryOption[] = [
  { code: "RW", label: "Rwanda", currency: "RWF" },
  { code: "KE", label: "Kenya", currency: "KES" },
  { code: "UG", label: "Uganda", currency: "UGX" },
  { code: "TZ", label: "Tanzania", currency: "TZS" },
  { code: "US", label: "United States", currency: "USD" },
  { code: "GB", label: "United Kingdom", currency: "GBP" },
  { code: "FR", label: "France", currency: "EUR" },
];

const currencies: Record<string, string> = {
  RWF: "Rwandan Franc",
  USD: "US Dollar",
  KES: "Kenyan Shilling",
  UGX: "Ugandan Shilling",
  TZS: "Tanzanian Shilling",
  EUR: "Euro",
  GBP: "British Pound",
};

function getErrorMessage(body: ApiError | undefined, fallback: string): string {
  if (Array.isArray(body?.message)) return body.message.join(". ");
  return body?.message || fallback;
}

export function OnboardingForm() {
  const router = useRouter();
  const user = useAuthenticatedUser();
  const [step, setStep] = useState<1 | 2>(1);
  const [accountType, setAccountType] = useState<AccountType | null>(null);
  const email = user?.email ?? "";
  const [legalLandlordName, setLegalLandlordName] = useState(user?.name ?? "");
  const [profileName, setProfileName] = useState(user?.name ?? "");
  const [telephone, setTelephone] = useState(user?.phone ?? "");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [country, setCountry] = useState("RW");
  const [currency, setCurrency] = useState("RWF");
  const emailVerified = Boolean(user?.emailVerifiedAt);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isChangingAccount, setIsChangingAccount] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user?.pendingInvitation) {
      return;
    }

    if (user?.role === "TENANT" || user?.hasTenantAccess) {
      router.replace("/tenant");
    } else if (user?.onboardingCompleted) {
      router.replace("/dashboard");
    }
  }, [router, user]);

  async function changeAccount() {
    if (isChangingAccount) return;
    setIsChangingAccount(true);
    setError(null);
    try {
      const response = await fetch(`${apiBaseUrl}/auth/logout`, {
        method: "POST",
        credentials: "include",
      });
      if (!response.ok) {
        throw new Error("We couldn't sign you out. Please try again.");
      }
      router.replace("/login");
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "We couldn't sign you out. Please try again.",
      );
      setIsChangingAccount(false);
    }
  }

  async function completeOnboarding(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!accountType || isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    const formData = new FormData(event.currentTarget);
    const payload = {
      accountType,
      telephone: String(formData.get("telephone") ?? "").trim(),
      country,
      currency,
      ...(accountType === "landlord"
        ? {
            legalLandlordName: String(formData.get("legalLandlordName") ?? "").trim(),
            idOrPassportNumber: String(formData.get("idOrPassportNumber") ?? "").trim(),
            idPlaceOfIssue: String(formData.get("idPlaceOfIssue") ?? "").trim(),
            landlordApprovalEmail:
              String(formData.get("landlordApprovalEmail") ?? "").trim() || undefined,
            landlordPaymentMethod: String(formData.get("landlordPaymentMethod") ?? "") || undefined,
            landlordBankName: String(formData.get("landlordBankName") ?? "").trim(),
            landlordBankAccount: String(formData.get("landlordBankAccount") ?? "").trim(),
            landlordBankAccountOwner: String(formData.get("landlordBankAccountOwner") ?? "").trim(),
          }
        : {
            organisationName: String(formData.get("organisationName") ?? "").trim(),
          }),
    };

    try {
      const response = await fetch(`${apiBaseUrl}/auth/onboarding`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      let body: ApiError | undefined;
      try {
        body = (await response.json()) as ApiError;
      } catch {
        body = undefined;
      }
      if (!response.ok) {
        throw new Error(
          getErrorMessage(
            body,
            response.status >= 500
              ? "The service is temporarily unavailable. Please try again."
              : "We couldn't save your workspace details. Check the form and try again.",
          ),
        );
      }
      router.replace("/dashboard");
    } catch (caught) {
      setError(
        caught instanceof TypeError
          ? "Couldn't reach the PropEase API. Make sure it is running and try again."
          : caught instanceof Error
            ? caught.message
            : "We couldn't save your workspace details. Please try again.",
      );
      setIsSubmitting(false);
    }
  }

  async function completeInvitationSetup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;
    if (newPassword !== confirmPassword) {
      setError("Password confirmation does not match.");
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      const response = await fetch(`${apiBaseUrl}/auth/invitation/setup`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: profileName.trim(),
          telephone: telephone.trim(),
          newPassword,
          confirmPassword,
        }),
      });
      let body: ApiError | undefined;
      try {
        body = (await response.json()) as ApiError;
      } catch {
        body = undefined;
      }
      if (!response.ok) {
        throw new Error(
          getErrorMessage(
            body,
            response.status >= 500
              ? "The service is temporarily unavailable. Please try again."
              : "We couldn't complete account setup. Check the form and try again.",
          ),
        );
      }
      router.replace("/dashboard");
    } catch (caught) {
      setError(
        caught instanceof TypeError
          ? "Couldn't reach the PropEase API. Make sure it is running and try again."
          : caught instanceof Error
            ? caught.message
            : "We couldn't complete account setup. Please try again.",
      );
      setIsSubmitting(false);
    }
  }

  if (!user) {
    return (
      <p className="auth-feedback auth-feedback-error" role="alert">
        We couldn&apos;t verify your account. Please try again.
      </p>
    );
  }
  if (!email || !user.name) {
    return (
      <p className="auth-feedback auth-feedback-error" role="alert">
        Your account details were incomplete. Please try again.
      </p>
    );
  }

  return (
    <div className="onboarding-form">
      {error && <p className="auth-feedback auth-feedback-error" role="alert">{error}</p>}

      {user.pendingInvitation ? (
        <form className="onboarding-step" onSubmit={(event) => void completeInvitationSetup(event)}>
          <div className="onboarding-identity">
            <CheckCircle2 size={17} aria-hidden="true" />
            <span>Invitation for <strong>{email}</strong></span>
            <button
              type="button"
              onClick={() => void changeAccount()}
              disabled={isChangingAccount}
            >
              {isChangingAccount ? "Signing out…" : "Change"}
            </button>
          </div>
          <div className="onboarding-step-label">INVITED ACCOUNT · PROFILE SETUP</div>
          <h2>Complete your account</h2>
          <p>Set up your profile and password before joining the workspace.</p>
          <div className="form-field">
            <label htmlFor="invitation-profile-name">Full name</label>
            <input
              id="invitation-profile-name"
              autoComplete="name"
              minLength={2}
              maxLength={160}
              required
              value={profileName}
              onChange={(event) => setProfileName(event.currentTarget.value)}
            />
          </div>
          <div className="form-field">
            <label htmlFor="invitation-profile-phone">Phone number</label>
            <input
              id="invitation-profile-phone"
              type="tel"
              autoComplete="tel"
              minLength={7}
              maxLength={32}
              required
              value={telephone}
              onChange={(event) => setTelephone(event.currentTarget.value)}
            />
          </div>
          <div className="form-field">
            <label htmlFor="invitation-new-password">Set password</label>
            <input
              id="invitation-new-password"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
              value={newPassword}
              onChange={(event) => setNewPassword(event.currentTarget.value)}
            />
          </div>
          <div className="form-field">
            <label htmlFor="invitation-confirm-password">Confirm password</label>
            <input
              id="invitation-confirm-password"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.currentTarget.value)}
            />
          </div>
          <button type="submit" className="onboarding-primary-button" disabled={isSubmitting}>
            {isSubmitting ? "Completing setup…" : "Complete setup and join"}
            {!isSubmitting && <ArrowRight size={16} aria-hidden="true" />}
          </button>
        </form>
      ) : step === 1 ? (
        <div className="onboarding-step">
          <div className="onboarding-identity">
            <CheckCircle2 size={17} aria-hidden="true" />
            <span>Signed in as <strong>{email}</strong></span>
            <button
              type="button"
              onClick={() => void changeAccount()}
              disabled={isChangingAccount}
            >
              {isChangingAccount ? "Signing out…" : "Change"}
            </button>
          </div>
          <div className="onboarding-step-label">ACCOUNT SETUP · STEP 1 OF 2</div>
          <h2>How will you use PropEase?</h2>
          <p>Select your role so we only ask for the required details next.</p>
          <div className="onboarding-account-types" role="group" aria-label="Account type">
            <button
              type="button"
              aria-pressed={accountType === "landlord"}
              className={`onboarding-account-type${accountType === "landlord" ? " is-selected" : ""}`}
              onClick={() => setAccountType("landlord")}
            >
              <span className="onboarding-account-icon"><Home size={18} aria-hidden="true" /></span>
              <span>
                <strong>Individual landlord</strong>
                <small>I own and manage my own residential or commercial rental properties.</small>
              </span>
              <span className="onboarding-selection-indicator" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-pressed={accountType === "company"}
              className={`onboarding-account-type${accountType === "company" ? " is-selected" : ""}`}
              onClick={() => setAccountType("company")}
            >
              <span className="onboarding-account-icon"><Building2 size={18} aria-hidden="true" /></span>
              <span>
                <strong>Property management company</strong>
                <small>We manage properties on behalf of owners with a team and multiple portfolios.</small>
              </span>
              <span className="onboarding-selection-indicator" aria-hidden="true" />
            </button>
          </div>
          <button
            type="button"
            className="onboarding-primary-button"
            disabled={!accountType}
            onClick={() => setStep(2)}
          >
            Continue <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
      ) : (
        <form className="onboarding-step" onSubmit={(event) => void completeOnboarding(event)}>
          <div className="onboarding-step-nav">
            <button type="button" className="onboarding-back-button" onClick={() => setStep(1)}>
              <ArrowLeft size={15} aria-hidden="true" />
              Back
            </button>
            <span>Step 2 of 2</span>
          </div>
          <h2>{accountType === "landlord" ? "Legal landlord verification" : "Organisation & company details"}</h2>
          <p>
            {emailVerified ? "Email verified" : "Signed in as"} {email}. Complete the
            remaining details below.
          </p>
          <div className="onboarding-details-heading">
            <span>{accountType === "landlord" ? "Legal landlord verification" : "Organisation details"}</span>
            <strong>{accountType === "landlord" ? "Individual Landlord" : "Management Company"}</strong>
          </div>
          {accountType === "landlord" ? (
            <>
              <div className="form-field">
                <div className="onboarding-label-row">
                  <label htmlFor="onboarding-legal-name">Legal landlord name</label>
                  <span>As shown on ID/Passport</span>
                </div>
                <input
                  id="onboarding-legal-name"
                  name="legalLandlordName"
                  autoComplete="name"
                  minLength={2}
                  maxLength={180}
                  value={legalLandlordName}
                  onChange={(event) => setLegalLandlordName(event.currentTarget.value)}
                  required
                />
              </div>
              <div className="onboarding-location-fields">
                <div className="form-field">
                  <label htmlFor="onboarding-id">ID / Passport number</label>
                  <input
                    id="onboarding-id"
                    name="idOrPassportNumber"
                    minLength={2}
                    maxLength={80}
                    required
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="onboarding-id-place">ID place of issue</label>
                  <input
                    id="onboarding-id-place"
                    name="idPlaceOfIssue"
                    placeholder="e.g. Kigali, Rwanda"
                    minLength={2}
                    maxLength={120}
                    required
                  />
                </div>
              </div>
            </>
          ) : (
            <div className="form-field">
              <label htmlFor="onboarding-organisation">Organisation name</label>
              <input
                id="onboarding-organisation"
                name="organisationName"
                autoComplete="organization"
                minLength={2}
                maxLength={180}
                placeholder="e.g. Skyline Property Management Ltd"
                required
              />
            </div>
          )}
          <div className="form-field">
            <label htmlFor="onboarding-telephone">
              {accountType === "landlord" ? "Landlord telephone" : "Business telephone"}
            </label>
            <input
              id="onboarding-telephone"
              name="telephone"
              type="tel"
              autoComplete="tel"
              minLength={7}
              maxLength={32}
              placeholder="+250 7xx xxx xxx"
              required
            />
          </div>
          <div className="onboarding-location-fields">
            <div className="form-field">
              <label htmlFor="onboarding-country">Country</label>
              <select
                id="onboarding-country"
                name="country"
                value={country}
                onChange={(event) => {
                  const nextCountry = countries.find(
                    (option) => option.code === event.currentTarget.value,
                  );
                  setCountry(event.currentTarget.value);
                  if (nextCountry) setCurrency(nextCountry.currency);
                }}
              >
                {countries.map((option) => (
                  <option key={option.code} value={option.code}>{option.label}</option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="onboarding-currency">Currency</label>
              <select
                id="onboarding-currency"
                name="currency"
                value={currency}
                onChange={(event) => setCurrency(event.currentTarget.value)}
              >
                {Object.entries(currencies).map(([value, label]) => (
                  <option key={value} value={value}>{value} — {label}</option>
                ))}
              </select>
            </div>
          </div>
          {accountType === "landlord" && (
            <>
              <div className="onboarding-details-heading">
                <span>Lease agreement defaults</span>
                <strong>Optional</strong>
              </div>
              <p>Save reusable landlord and payment details now, or add them later in Organisation settings.</p>
              <div className="form-field">
                <label htmlFor="onboarding-approval-email">Landlord approval email</label>
                <input
                  id="onboarding-approval-email"
                  name="landlordApprovalEmail"
                  type="email"
                  autoComplete="email"
                  maxLength={320}
                  defaultValue={email}
                />
              </div>
              <div className="onboarding-location-fields">
                <div className="form-field">
                  <label htmlFor="onboarding-payment-method">Preferred payment method</label>
                  <select id="onboarding-payment-method" name="landlordPaymentMethod" defaultValue="">
                    <option value="">Choose later</option>
                    <option value="BANK_TRANSFER">Bank transfer</option>
                    <option value="MOBILE_MONEY">Mobile money</option>
                    <option value="CASH">Cash</option>
                  </select>
                </div>
                <div className="form-field">
                  <label htmlFor="onboarding-bank-name">Bank or mobile money provider</label>
                  <input id="onboarding-bank-name" name="landlordBankName" maxLength={160} />
                </div>
              </div>
              <div className="onboarding-location-fields">
                <div className="form-field">
                  <label htmlFor="onboarding-bank-account">Account / mobile money number</label>
                  <input id="onboarding-bank-account" name="landlordBankAccount" maxLength={80} />
                </div>
                <div className="form-field">
                  <label htmlFor="onboarding-bank-account-owner">Account holder name</label>
                  <input id="onboarding-bank-account-owner" name="landlordBankAccountOwner" maxLength={160} />
                </div>
              </div>
            </>
          )}
          <button type="submit" className="onboarding-primary-button" disabled={isSubmitting}>
            {isSubmitting ? "Completing registration…" : "Complete registration"}
            {!isSubmitting && <ArrowRight size={16} aria-hidden="true" />}
          </button>
        </form>
      )}
    </div>
  );
}
