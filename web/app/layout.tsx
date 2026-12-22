import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Tribal Market",
  description: "Auction price tracker: is now a good time to sell?",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
