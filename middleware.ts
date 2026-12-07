import { NextRequest, NextResponse } from "next/server";

const protectedPrefixes = [
  "/dashboard",
  "/tenant",
  "/onboarding",
] as const;

export async function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const accessToken = request.cookies.get("access_token")?.value;

  if (!protectedPrefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    return NextResponse.next();
  }

  if (!accessToken) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.searchParams.set("sessionExpired", "1");
    return NextResponse.redirect(loginUrl);
  }

  const apiOrigin = (process.env.API_ORIGIN ?? "http://127.0.0.1:4000").replace(/\/+$/, "");
  try {
    const response = await fetch(`${apiOrigin}/api/v1/auth/me`, {
      headers: { cookie: request.headers.get("cookie") ?? "" },
      cache: "no-store",
    });
    if (!response.ok) throw new Error("unauthorized");
    const result = await response.json() as {
      user?: {
        role?: "TENANT" | "LANDLORD" | "MANAGER" | null;
        onboardingCompleted?: boolean;
      };
    };
    const user = result.user;
    if (!user) throw new Error("unauthorized");

    if (!user.onboardingCompleted || !user.role) {
      if (!pathname.startsWith("/onboarding")) {
        const onboardingUrl = request.nextUrl.clone();
        onboardingUrl.pathname = "/onboarding";
        onboardingUrl.search = "";
        return NextResponse.redirect(onboardingUrl);
      }
      return NextResponse.next();
    }

    if (pathname.startsWith("/onboarding")) {
      const destinationUrl = request.nextUrl.clone();
      destinationUrl.pathname = user.role === "TENANT" ? "/tenant" : "/dashboard";
      destinationUrl.search = "";
      return NextResponse.redirect(destinationUrl);
    }

    if (user.role === "TENANT" && (pathname.startsWith("/dashboard") || pathname.startsWith("/onboarding"))) {
      const tenantUrl = request.nextUrl.clone();
      tenantUrl.pathname = "/tenant";
      tenantUrl.search = "";
      return NextResponse.redirect(tenantUrl);
    }

    if ((user.role === "LANDLORD" || user.role === "MANAGER") && pathname.startsWith("/tenant")) {
      const dashboardUrl = request.nextUrl.clone();
      dashboardUrl.pathname = "/dashboard";
      dashboardUrl.search = "";
      return NextResponse.redirect(dashboardUrl);
    }
  } catch {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.searchParams.set("sessionExpired", "1");
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*", "/tenant/:path*", "/onboarding/:path*"],
};
