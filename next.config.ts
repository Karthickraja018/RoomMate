import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    serverActions: { bodySizeLimit: "4mb" },
    // Revisiting a page within 30 seconds reuses the client copy; any mutation clears it.
    staleTimes: { dynamic: 30, static: 180 },
  },
};

export default nextConfig;
