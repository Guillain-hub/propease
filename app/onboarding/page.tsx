"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

type AccountProfile = {
  id: string;
  name: string;
  email: string;
  role: "TENANT" | "LANDLORD" | "MANAGER" | null;
  onboardingCompleted: boolean;
  hasTenantAccess: boolean;
};

const apiBaseUrl = (process.env.NEXT_PUBLIC_API_URL ?? "/api/v1").replace(/\/+$/, "");

const countries = [
  { name: "Rwanda", code: "RW", currency: "RWF" },
  { name: "Kenya", code: "KE", currency: "KES" },
  { name: "Uganda", code: "UG", currency: "UGX" },
  { name: "Tanzania", code: "TZ", currency: "TZS" },
  { name: "United States", code: "US", currency: "USD" },
  { name: "United Kingdom", code: "GB", currency: "GBP" },
  { name: "European Union", code: "EU", currency: "EUR" },
];

export default function OnboardingPage() {
  const router = useRouter();
  const [profile, setProfile] = useState<AccountProfile | null>(null);
  const [step, setStep] = useState<1 | 2>(1);
  const [accountType, setAccountType] = useState<"landlord" | "company">("landlord");
  const [country, setCountry] = useState("RW");
  const [currency, setCurrency] = useState("RWF");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    async function loadProfile() {
      const response = await fetch(`${apiBaseUrl}/auth/me`, { credentials: "include" });
      if (!response.ok) {
        router.replace("/login?sessionExpired=1");
        return;
      }
      const result = await response.json() as { user: AccountProfile };
      if (result.user.role === "TENANT" || result.user.hasTenantAccess) {
        router.replace("/tenant");
        return;
      }
      if (result.user.onboardingCompleted) {
        router.replace("/dashboard");
        return;
      }
      setProfile(result.user);
    }
    void loadProfile();
  }, [router]);

  function chooseCountry(code: string) {
    setCountry(code);
    const selected = countries.find((item) => item.code === code);
    if (selected) setCurrency(selected.currency);
  }

  async function submitOnboarding(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setFeedback("");
    const formData = new FormData(event.currentTarget);
    const payload = {
      accountType,
      telephone: String(formData.get("telephone") ?? "").trim(),
      country,
      currency,
      fullName: profile?.name,
      ...(accountType === "landlord"
        ? {
            legalLandlordName: String(formData.get("legalLandlordName") ?? "").trim(),
            idOrPassportNumber: String(formData.get("idOrPassportNumber") ?? "").trim(),
            idPlaceOfIssue: String(formData.get("idPlaceOfIssue") ?? "").trim(),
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
      const result = await response.json() as { message?: string | string[] };
      if (!response.ok) {
        throw new Error(Array.isArray(result.message) ? result.message.join(". ") : result.message || "Could not save onboarding details.");
      }
      router.replace("/dashboard");
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Could not save onboarding details.");
      setSubmitting(false);
    }
  }

  if (!profile) {
    return <section className="onboarding-page"><div className="onboarding-card">Loading...</div></section>;
  }

  return (
    <section className="onboarding-page">
      <div className="onboarding-card">
        <div className="onboarding-progress"><span className={step === 1 ? "active" : ""}>1</span><i /><span className={step === 2 ? "active" : ""}>2</span></div>
        {step === 1 ? (
          <>
            <h1>How will you use PropEase?</h1>
            <div className="onboarding-signed-in">Signed in as <strong>{profile.email}</strong><button type="button" onClick={() => router.push("/login")}>Change</button></div>
            <div className="onboarding-types">
              <label className={accountType === "landlord" ? "selected" : ""}>
                <input type="radio" name="accountType" value="landlord" checked={accountType === "landlord"} onChange={() => setAccountType("landlord")} />
                <div><strong>Individual Landlord</strong><span>Manage your own properties and tenants</span></div>
              </label>
              <label className={accountType === "company" ? "selected" : ""}>
                <input type="radio" name="accountType" value="company" checked={accountType === "company"} onChange={() => setAccountType("company")} />
                <div><strong>Property Management Company</strong><span>Manage properties for owners and teams</span></div>
              </label>
            </div>
            <button type="button" className="onboarding-next" onClick={() => setStep(2)}>Continue</button>
          </>
        ) : (
          <form onSubmit={submitOnboarding}>
            <h1>{accountType === "landlord" ? "Landlord details" : "Organisation details"}</h1>
            <div className="onboarding-signed-in">Signed in as <strong>{profile.email}</strong><button type="button" onClick={() => setStep(1)}>Change</button></div>
            {accountType === "landlord" ? (
              <>
                <div className="onboarding-field"><label>Legal landlord name</label><input name="legalLandlordName" defaultValue={profile.name} minLength={2} maxLength={180} required /></div>
                <div className="onboarding-field"><label>ID or passport number</label><input name="idOrPassportNumber" minLength={2} maxLength={80} required /></div>
                <div className="onboarding-field"><label>ID place of issue</label><input name="idPlaceOfIssue" minLength={2} maxLength={120} placeholder="Kigali, Rwanda" required /></div>
              </>
            ) : (
              <div className="onboarding-field"><label>Organisation name</label><input name="organisationName" minLength={2} maxLength={180} required /></div>
            )}
            <div className="onboarding-field"><label>Telephone</label><input name="telephone" minLength={3} maxLength={32} required /></div>
            <div className="onboarding-grid">
              <div className="onboarding-field"><label>Country</label><select value={country} onChange={(event) => chooseCountry(event.target.value)}>{countries.map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}</select></div>
              <div className="onboarding-field"><label>Currency</label><select value={currency} onChange={(event) => setCurrency(event.target.value)}>{["RWF","USD","KES","UGX","TZS","EUR","GBP"].map((item) => <option key={item} value={item}>{item}</option>)}</select></div>
            </div>
            {feedback && <div className="onboarding-feedback" role="alert">{feedback}</div>}
            <div className="onboarding-actions"><button type="button" className="onboarding-back" onClick={() => setStep(1)}>Back</button><button type="submit" className="onboarding-next" disabled={submitting}>{submitting ? "Saving..." : "Complete setup"}</button></div>
          </form>
        )}
      </div>
    </section>
  );
}
