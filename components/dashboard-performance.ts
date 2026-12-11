"use client";

type DashboardPerformanceDetails = Record<string, string | number | boolean>;

export function reportDashboardPerformance(
  event: string,
  details: DashboardPerformanceDetails = {},
): void {
  if (process.env.NODE_ENV !== "development" || typeof window === "undefined") {
    return;
  }

  console.info("[dashboard-perf]", {
    event,
    navigationElapsedMs: Math.round(performance.now()),
    ...details,
  });
}

export function dashboardEndpointLabel(path: string): string {
  return path
    .split("?")[0]
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, ":id");
}
