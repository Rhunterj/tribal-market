import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // @tribal-market/core is source-only TypeScript.
  transpilePackages: ["@tribal-market/core"],
  webpack(config) {
    // core imports its own files as "./x.js" (NodeNext style); resolve those to the .ts sources.
    config.resolve.extensionAlias = { ".js": [".ts", ".tsx", ".js"] };
    return config;
  },
};

export default nextConfig;
