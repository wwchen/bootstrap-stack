import type { Preview } from "@storybook/nextjs-vite";
import { stackPreview } from "@wwchen/stack-fe/storybook";
import { Inter } from "next/font/google";
import { APP_ICONS } from "../src/components/app-icons.ts";
import "../src/app/globals.css";

// The root layout's face and classes, so a story looks as the page does (src/app/layout.tsx).
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

const preview: Preview = {
  ...stackPreview({
    icons: APP_ICONS,
    fontVariable: inter.variable,
    bodyClassName: "min-h-dvh bg-bg font-sans text-copy text-fg antialiased",
  }),
};

export default preview;
