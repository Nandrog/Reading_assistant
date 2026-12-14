import withSerwistInit from "@serwist/next";
import { randomUUID } from "node:crypto";
import nextEnv from "@next/env";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

// Local development and builds use the repository-root .env for both the
// frontend and backend. Vercel/Render environment variables still override it.
const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
nextEnv.loadEnvConfig(projectRoot, process.env.NODE_ENV !== "production");

const revision = randomUUID(); // new on every build, so phones pick up new versions

const withSerwist = withSerwistInit({
  swSrc: "app/sw.js",
  swDest: "public/sw.js",
  disable: process.env.NODE_ENV === "development",
  reloadOnOnline: false, // never reload in the middle of listening
  additionalPrecacheEntries: ["/", "/book", "/study"].map((url) => ({ url, revision })),
});

const backend = (
  process.env.BACKEND_URL ||
  (process.env.NODE_ENV === "production"
    ? "https://reading-assistant-api.onrender.com"
    : "http://127.0.0.1:8000")
).replace(/\/$/, "");

export default withSerwist({
  // Pass /api straight to the Python server. No logic lives in Next.js, and the
  // phone only needs to reach one address.
  async rewrites() {
    const pythonRoutes = [
      "/api/health",
      "/api/library",
      "/api/settings",
      "/api/books",
      "/api/books/:path*",
      "/api/library/:path*",
      "/api/sections/:path*",
      "/api/needs/:path*",
      "/api/struggle",
      "/api/conversation",
      "/api/chapters/:path*",
      "/api/figures/:path*",
      "/api/transcribe",
      "/api/audio/:path*",
      "/api/ask",
      "/api/pace",
      "/api/progress/:path*",
    ];
    return pythonRoutes.map((source) => ({
      source,
      destination: `${backend}${source}`,
    }));
  },
  experimental: {
    proxyTimeout: 3_600_000,          // converting scanned pages can take many minutes
    proxyClientMaxBodySize: "500mb",  // textbooks are large (the default cuts uploads at 10 MB)
  },
});
