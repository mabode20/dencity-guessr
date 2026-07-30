import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "DenCity Drop",
  description: "Guess the population center of a highlighted region."
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#17193f"
};

export default function RootLayout({
  children
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
