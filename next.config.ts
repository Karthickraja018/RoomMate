import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async headers() {
    return [{
      // The service worker must always be re-checked so updates reach every device.
      source: "/sw.js",
      headers: [
        { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        { key: "Service-Worker-Allowed", value: "/" },
      ],
    }];
  },
  experimental: {
    serverActions: { bodySizeLimit: "4mb" },
    // Revisiting a page within 30 seconds reuses the client copy; any mutation clears it.
    staleTimes: { dynamic: 30, static: 180 },
  },
};

export default nextConfig;
