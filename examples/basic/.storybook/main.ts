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
  // Tailwind as Vite's plugin. Under PostCSS alone, Vite inlines a stylesheet's `@import`s before Tailwind runs, so an imported stylesheet's `url()`s (LDS's fonts) stay relative to the wrong file and 404. The plugin compiles each stylesheet with its imports' URLs rebased; the PostCSS config still runs and has nothing left to do.
  viteFinal: (vite) => ({ ...vite, plugins: [...(vite.plugins ?? []), tailwindcss()] }),
};

export default config;
