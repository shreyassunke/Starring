import type { NextConfig } from "next";

const config: NextConfig = {
  // It loads its own WebAssembly files, which bundling would lose.
  serverExternalPackages: ["@electric-sql/pglite"],
  images: {
    remotePatterns: [{ protocol: "https", hostname: "image.tmdb.org", pathname: "/t/p/**" }],
  },
};

export default config;
