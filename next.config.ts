import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  ...(process.env.ARC_ACCEPTANCE_WEB === '1' ? {distDir:'.next-acceptance'} : {}),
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
