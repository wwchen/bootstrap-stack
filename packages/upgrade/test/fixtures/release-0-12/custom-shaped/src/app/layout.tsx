import { htmlClassName, resolveTheme, StackRoot } from "@wwchen/stack/ui";
import type { ReactNode } from "react";
import { ICONS } from "../components/ui/lds.tsx";
import "./globals.css";

// The theme cookie is read on the server, so the first response has the right classes.
export default async function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={htmlClassName(await resolveTheme())}>
      <body className="min-h-dvh bg-bg text-fg">
        <StackRoot icons={ICONS}>{children}</StackRoot>
      </body>
    </html>
  );
}
