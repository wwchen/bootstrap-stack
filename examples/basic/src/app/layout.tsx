import { htmlClassName, resolveTheme, StackRoot } from "@wwchen/stack/ui";
import type { Metadata } from "next";
import { Inter } from "next/font/google";
import type { ReactNode } from "react";
import { APP_ICONS } from "@/components/app-icons";
import "./globals.css";

// Inter is the LDS product theme's face. LDS does not ship it as a file, so `next/font` loads it at
// build time and the stack's CSS points the theme's font roles at `--font-inter`.
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = {
  title: "Basic",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // The theme cookie is read on the server, so the first response already has the right classes.
  return (
    <html lang="en" className={htmlClassName(await resolveTheme(), inter.variable)}>
      <body className="min-h-dvh bg-bg font-sans text-copy text-fg antialiased">
        <StackRoot icons={APP_ICONS}>{children}</StackRoot>
      </body>
    </html>
  );
}
