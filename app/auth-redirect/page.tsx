"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { requestAuthProfile } from "@/components/auth-user-context";

export default function AuthRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    let active = true;

    async function determineDestination() {
      const tenantEntry =
        new URLSearchParams(window.location.search).get("flow") === "tenant";
      try {
        const profileResponse = await requestAuthProfile("auth-redirect");
        if (!active) return;
        if (!profileResponse.ok) {
          router.replace(
            tenantEntry
              ? "/login?flow=tenant&sessionExpired=1"
              : "/login?sessionExpired=1",
          );
          return;
        }

        const user = profileResponse.user;
        if (tenantEntry) {
          if (user?.hasTenantAccess !== true) {
            router.replace("/login?flow=tenant&noAccess=1");
            return;
          }
          const providers = Array.isArray(user.providers) ? user.providers : [];
          router.replace(
            !providers.includes("EMAIL_PASSWORD")
              ? "/tenant/set-password"
              : "/tenant",
          );
          return;
        }
        if (
          user?.pendingInvitation ||
          user?.onboardingCompleted === false ||
          user?.role == null
        ) {
          router.replace("/onboarding");
          return;
        }
        if (user?.role === "TENANT" || user?.hasTenantAccess === true) {
          router.replace("/tenant");
          return;
        }
        if (
          user?.role === "LANDLORD" ||
          user?.role === "MANAGER" ||
          (Array.isArray(user?.memberships) && user.memberships.length > 0)
        ) {
          router.replace("/dashboard");
          return;
        }
        router.replace("/login?noAccess=1");
      } catch {
        if (active) {
          router.replace(
            tenantEntry
              ? "/login?flow=tenant&sessionExpired=1"
              : "/login?sessionExpired=1",
          );
        }
      }
    }

    determineDestination();
    return () => {
      active = false;
    };
  }, [router]);

  return (
    <section className="auth-page" style={{ gridTemplateColumns: "1fr" }}>
      <div className="auth-card" style={{ textAlign: "center" }}>
        <span className="brand" style={{ justifyContent: "center" }}>
          <span className="brand-icon">
            <span />
            <span />
          </span>
          PropEase
        </span>
        <p className="auth-intro" style={{ marginTop: 24 }}>
          Signing you in…
        </p>
        {/* Simple CSS spinner using existing CSS variables */}
        <div
          style={{
            margin: "24px auto 0",
            width: 32,
            height: 32,
            border: "3px solid var(--light-gray)",
            borderTopColor: "var(--navy)",
            borderRadius: "50%",
            animation: "spin 0.8s linear infinite",
          }}
        />
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </div>
    </section>
  );
}
