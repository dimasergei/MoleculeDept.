import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Normalize display literals before compiling both the server tree and client
  // chunks. Keep the resulting hashes and React hydration model in sync.
  webpack(config) {
    config.module.rules.push({
      test: /\.(?:tsx?|json|cjs)$/,
      include: ["app", "components", "lib", "../lib/product-research-notes.cjs"].map(dir => path.join(__dirname, dir)),
      enforce: "pre",
      use: [{ loader: path.resolve(__dirname, "../scripts/pure-brand-loader.cjs") }]
    });
    return config;
  },
  output: "export",
  poweredByHeader: false,
  images: { unoptimized: true },
};

export default nextConfig;
