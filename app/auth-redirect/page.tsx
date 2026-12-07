"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

const API = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";
const pendingLoginProfileKey = "propease:pending-login-profile";

export default function AuthRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    async function determineDestination() {
      const tenantEntry =
        new URLSearchParams(window.location.search).get("flow") === "tenant";
      try {
        const meRes = await fetch(`${API}/auth/me`, {
          credentials: "include",
        });
        if (!meRes.ok) {
          router.replace(
            tenantEntry
              ? "/login?flow=tenant&sessionExpired=1"
              : "/login?sessionExpired=1",
          );
          return;
        }

        const account = await meRes.json();
        const user = account?.user;
        if (tenantEntry) {
          router.replace(
            user?.hasTenantAccess === true
              ? "/tenant"
              : "/login?flow=tenant&noAccess=1",
          );
          return;
        }
        if (user?.onboardingCompleted === false || user?.role == null) {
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
          try {
            window.sessionStorage.setItem(
              pendingLoginProfileKey,
              JSON.stringify({ user, savedAt: Date.now() }),
            );
          } catch {
            // The dashboard falls back to loading the profile from the API.
          }
          router.replace("/dashboard");
          return;
        }
        if (user?.hasTenantAccess === true) {
          router.replace("/tenant-portal");
          return;
        }
        router.replace("/login?noAccess=1");
      } catch {
        router.replace(
          tenantEntry
            ? "/login?flow=tenant&sessionExpired=1"
            : "/login?sessionExpired=1",
        );
      }
    }

    determineDestination();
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
