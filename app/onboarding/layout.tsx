import type { ReactNode } from "react";
import { AuthRouteGuard } from "@/components/auth-route-guard";

export default function OnboardingLayout({ children }: { children: ReactNode }) {
  return <AuthRouteGuard mode="onboarding">{children}</AuthRouteGuard>;
}
