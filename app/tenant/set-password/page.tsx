import Image from "next/image";
import { TenantPasswordSetupForm } from "@/components/tenant-password-setup-form";

export default function TenantPasswordSetupPage() {
  return (
    <section className="auth-page" style={{ gridTemplateColumns: "1fr" }}>
      <div className="auth-card">
        <Image
          src="/images/new logo.png"
          alt="PropEase"
          width={156}
          height={52}
          style={{ width: 156, height: "auto", filter: "brightness(0)" }}
        />
        <h1>Set your PropEase password.</h1>
        <p className="auth-intro">
          Your tenant profile has been connected to your lease. You can continue
          using Google to sign in; this password also gives you another secure
          way to access your account.
        </p>
        <TenantPasswordSetupForm />
      </div>
    </section>
  );
}
