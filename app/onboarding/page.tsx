import { OnboardingForm } from "@/components/onboarding-form";

export default function OnboardingPage() {
  return (
    <section className="onboarding-registration-page">
      <div className="onboarding-registration-content">
        <div className="auth-flow-card onboarding-registration-card">
          <div className="auth-flow-card-body">
            <OnboardingForm />
          </div>
        </div>
      </div>
    </section>
  );
}
