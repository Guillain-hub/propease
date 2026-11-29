import { fileURLToPath } from "node:url";

const apiOriginUrl = new URL(
  process.env.API_ORIGIN ?? "http://127.0.0.1:4000",
);
if (apiOriginUrl.hostname === "localhost") {
  apiOriginUrl.hostname = "127.0.0.1";
}
const apiOrigin = apiOriginUrl.toString().replace(/\/+$/, "");
const leaseDocumentApiBaseUrl =
  process.env.NEXT_PUBLIC_LEASE_DOCUMENT_API_BASE_URL ??
  (process.env.NODE_ENV === "development"
    ? `${apiOrigin}/api/v1`
    : process.env.NEXT_PUBLIC_API_URL ?? "");

/** @type {import('next').NextConfig} */
const nextConfig = {
  distDir: process.env.NODE_ENV === "development" ? ".next-dev" : ".next",
  env: {
    NEXT_PUBLIC_LEASE_DOCUMENT_API_BASE_URL: leaseDocumentApiBaseUrl,
  },
  experimental: {
    cpus: 1,
  },
  outputFileTracingRoot: fileURLToPath(new URL(".", import.meta.url)),
  async rewrites() {
    return [
      {
        source: "/api/v1/:path*",
        destination: `${apiOrigin}/api/v1/:path*`,
      },
    ];
  },
};

export default nextConfig;
