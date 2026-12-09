import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "RoomMate", template: "%s · RoomMate" },
  description: "A shared home for household chores, groceries, and expenses.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
