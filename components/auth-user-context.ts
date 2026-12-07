"use client";

import { createContext, useContext } from "react";

const apiBaseUrl = (
  process.env.NEXT_PUBLIC_API_URL ?? "/api/v1"
).replace(/\/+$/, "");

export type AuthUser = {
  id: string;
  email: string;
  emailVerifiedAt: string | null;
  name: string;
  role: string | null;
  onboardingCompleted: boolean;
  memberships: Array<{
    organisationId: string;
    organisationName: string;
    organisationType: "LANDLORD" | "PROPERTY_MANAGEMENT_COMPANY";
    organisationCountry: string;
    organisationCurrency: string;
    role: string;
  }>;
  hasTenantAccess: boolean;
};

export type AuthProfileResponse = {
  ok: boolean;
  status: number;
  user?: AuthUser;
};

export type AuthProfileRequestScope =
  | "auth-redirect"
  | "dashboard"
  | "tenant"
  | "onboarding";

const authProfileRequests = new Map<
  AuthProfileRequestScope,
  Promise<AuthProfileResponse>
>();
let authRefreshRequest: Promise<boolean> | null = null;

export const AuthUserContext = createContext<AuthUser | null>(null);

export function useAuthenticatedUser() {
  return useContext(AuthUserContext);
}

export function requestAuthProfile(
  scope: AuthProfileRequestScope,
): Promise<AuthProfileResponse> {
  const existing = authProfileRequests.get(scope);
  if (existing) return existing;

  const request = fetch(`${apiBaseUrl}/auth/me`, {
    credentials: "include",
    cache: "no-store",
  })
    .then(async (response) => {
      const body = response.ok
        ? (await response.json()) as { user?: AuthUser }
        : undefined;
      return {
        ok: response.ok,
        status: response.status,
        user: body?.user,
      };
    })
    .finally(() => {
      if (authProfileRequests.get(scope) === request) {
        authProfileRequests.delete(scope);
      }
    });
  authProfileRequests.set(scope, request);
  return request;
}

export function refreshAuthSession(): Promise<boolean> {
  if (!authRefreshRequest) {
    const request = fetch(`${apiBaseUrl}/auth/refresh`, {
      method: "POST",
      credentials: "include",
    })
      .then((response) => response.ok)
      .finally(() => {
        if (authRefreshRequest === request) {
          authRefreshRequest = null;
        }
      });
    authRefreshRequest = request;
  }
  return authRefreshRequest;
}
