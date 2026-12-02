import type { StorybookConfig } from "@storybook/nextjs-vite";

/**
 * Storybook: every UI state on one screen, from fixture data. Stories live beside their component as `*.stories.tsx`. Nothing here reads an environment variable or touches a database.
 */
const config: StorybookConfig = {
  framework: "@storybook/nextjs-vite",
  stories: ["../src/**/*.stories.tsx"],
  addons: [],
  core: { disableTelemetry: true },
};

export default config;
