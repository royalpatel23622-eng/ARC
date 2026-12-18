import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Models, credentials, personal data and diagnostic logs are runtime-only.
  outputFileTracingExcludes: {
    "/*": ["./.arc-data/**/*", "./reports/windows/**/*"],
  },
  cacheComponents: true,
  partialPrefetching: true,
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
