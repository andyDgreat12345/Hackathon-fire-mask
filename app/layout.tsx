import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Firemask Cloud",
  description:
    "Private device telemetry, prototype capability tracking and maintenance for Firemask.",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
