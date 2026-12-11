import { join } from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactCompiler: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // A self-contained server in .next/standalone, so the Docker image needs no npm install.
  output: "standalone",
  // Monorepo: trace from the repo root, so packages/types is included in the standalone output.
  outputFileTracingRoot: join(import.meta.dirname, "../.."),
  poweredByHeader: false,
  images: { formats: ["image/avif", "image/webp"] },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          // Camera and mic for this site only (calls), never for embedded frames. On every page, not
          // just /rooms/:id: the policy is fixed when a document loads, and going from /home to a
          // room by link keeps /home's document.
          { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
