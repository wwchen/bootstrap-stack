// Owned by @wwchen/stack: `copier update` rewrites this file. Put this app's own Storybook setup in `.storybook/preview.tsx`.
import type { StorybookConfig } from "@storybook/nextjs-vite";
import tailwindcss from "@tailwindcss/vite";

/**
 * Storybook: every UI state on one screen, from fixture data. Stories live beside their component as `*.stories.tsx`. Nothing here reads an environment variable or touches a database.
 */
const config: StorybookConfig = {
  framework: "@storybook/nextjs-vite",
  stories: ["../src/**/*.stories.tsx"],
  addons: [],
  core: { disableTelemetry: true },
  viteFinal: (vite) => ({ ...vite, plugins: [...(vite.plugins ?? []), tailwindcss()] }),
};

export default config;
