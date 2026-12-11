"use client";

import Image from "next/image";
import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  AuthUserContext,
  refreshAuthSession,
  requestAuthProfile,
  type AuthUser,
} from "@/components/auth-user-context";

type RouteGuardMode = "dashboard" | "tenant" | "onboarding";

export function AuthRouteGuard({
  mode,
  children,
}: {
  mode: RouteGuardMode;
  children: ReactNode;
}) {
  const router = useRouter();
  const [retryCount, setRetryCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [isAllowed, setIsAllowed] = useState(false);
  const [authenticatedUser, setAuthenticatedUser] = useState<AuthUser | null>(
    null,
  );

  useEffect(() => {
    let active = true;
    setError(null);
    setIsAllowed(false);
    setAuthenticatedUser(null);

    async function checkAccess() {
      try {
        let profileResponse = await requestAuthProfile(mode);
        if (profileResponse.status === 401) {
          const refreshed = await refreshAuthSession();
          if (!active) return;
          if (!refreshed) {
            router.replace(
              mode === "tenant"
                ? "/tenant-login?sessionExpired=1"
                : "/login?sessionExpired=1",
            );
            return;
          }
          profileResponse = await requestAuthProfile(mode);
          if (profileResponse.status === 401) {
            if (!active) return;
            router.replace(
              mode === "tenant"
                ? "/tenant-login?sessionExpired=1"
                : "/login?sessionExpired=1",
            );
            return;
          }
        }
        if (!profileResponse.ok) {
          throw new Error("We couldn't verify your account access.");
        }
        const user = profileResponse.user;
        if (
          !user ||
          typeof user.id !== "string" ||
          typeof user.name !== "string" ||
          typeof user.email !== "string" ||
          typeof user.onboardingCompleted !== "boolean" ||
          typeof user.pendingInvitation !== "boolean" ||
          !Array.isArray(user.memberships) ||
          !user.memberships.every(
            (membership) =>
              typeof membership.organisationId === "string" &&
              typeof membership.organisationName === "string" &&
              typeof membership.organisationType === "string" &&
              typeof membership.organisationCountry === "string" &&
              typeof membership.organisationCurrency === "string" &&
              typeof membership.role === "string",
          ) ||
          typeof user.hasTenantAccess !== "boolean"
        ) {
          throw new Error("The account response was incomplete. Please try again.");
        }
        if (!active) return;

        const hasWorkspace = user.memberships.length > 0;
        if (mode === "dashboard") {
          if (user.pendingInvitation) {
            router.replace("/onboarding");
            return;
          }
          if (!user.onboardingCompleted) {
            router.replace("/onboarding");
            return;
          }
          if (hasWorkspace) {
            if (active) {
              setAuthenticatedUser(user);
              setIsAllowed(true);
            }
            return;
          }
          router.replace(
            user.hasTenantAccess
              ? "/tenant-portal"
              : "/login?noAccess=1",
          );
          return;
        }

        if (mode === "tenant") {
          if (user.hasTenantAccess) {
            if (active) {
              setAuthenticatedUser(user);
              setIsAllowed(true);
            }
            return;
          }
          router.replace(
            user.onboardingCompleted && hasWorkspace
              ? "/dashboard"
              : "/login?noAccess=1",
          );
          return;
        }

        if (user.onboardingCompleted && !user.pendingInvitation) {
          router.replace(
            user.hasTenantAccess && !hasWorkspace
              ? "/tenant-portal"
              : hasWorkspace
                ? "/dashboard"
                : "/login?noAccess=1",
          );
          return;
        }
        if (user.hasTenantAccess && !hasWorkspace && !user.pendingInvitation) {
          router.replace("/tenant-portal");
          return;
        }
        if (active) {
          setAuthenticatedUser(user);
          setIsAllowed(true);
        }
      } catch (caught) {
        if (active) {
          setError(
            caught instanceof Error
              ? caught.message
              : "We couldn't verify your account access. Please try again.",
          );
        }
      }
    }

    void checkAccess();
    return () => {
      active = false;
    };
  }, [mode, retryCount, router]);

  if (isAllowed && authenticatedUser) {
    return (
      <AuthUserContext.Provider value={authenticatedUser}>
        {children}
      </AuthUserContext.Provider>
    );
  }

  return (
    <section className="auth-route-state" role={error ? undefined : "status"}>
      {error ? (
        <>
          <p>{error}</p>
          <button type="button" onClick={() => setRetryCount((count) => count + 1)}>
            Try again
          </button>
        </>
      ) : (
        <>
          {mode === "dashboard" && (
            <Image
              className="auth-route-state-logo"
              src="/images/new logo.png"
              alt="PropEase"
              width={400}
              height={133}
              priority
              fetchPriority="high"
            />
          )}
          <p>Checking your account…</p>
        </>
      )}
    </section>
  );
}
