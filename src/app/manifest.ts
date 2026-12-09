import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "RoomMate",
    short_name: "RoomMate",
    description: "A shared home for household chores, groceries, and expenses.",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    background_color: "#eef1ed",
    theme_color: "#eef1ed",
    icons: [
      { src: "/icons/roommate-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/roommate-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/roommate-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
