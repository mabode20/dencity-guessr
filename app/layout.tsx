import type { Metadata, Viewport } from "next";
import "cesium/Build/Cesium/Widgets/widgets.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Dencity Guessr",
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
