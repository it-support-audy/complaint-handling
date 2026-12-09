import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Every page needs a login and reads per-user data, so pages render on each
  // request (the pre-Cache-Components model, still supported in Next.js 16).
  serverExternalPackages: ["@electric-sql/pglite"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
