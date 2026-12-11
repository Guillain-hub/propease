import type { Metadata } from "next";
import Link from "next/link";
import { AuthForm } from "@/components/auth-form";

export const metadata: Metadata = { title: "Log in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ flow?: string; googleFallback?: string }>;
}) {
  const params = await searchParams;
  const tenantFlow = params.flow === "tenant";
  const googleFallback = params.googleFallback === "otp";
  return (
    <section className="auth-entry-page">
      <div className="stripe-auth-card auth-entry-card">
        <div className="auth-entry-content">
          <h1>Sign in to PropEase</h1>
          <p className="auth-entry-subtitle">Manage your property portfolio easily</p>
          <AuthForm
            mode="login"
            initialGoogleFallback={googleFallback}
            initialTenantFlow={tenantFlow}
          />
          <div className="stripe-auth-footer">
            {tenantFlow
              ? "Tenant access is provided by your property manager."
              : <>New to PropEase? <Link href="/register">Create account</Link></>}
          </div>
        </div>
      </div>
    </section>
  );
}
