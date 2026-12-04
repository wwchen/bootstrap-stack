import { z } from "zod";

/**
 * Mail's variables, an env fragment the app passes to the stack's `defineEnv({ fragments })`. Its shape is the stack's `EnvFragment`, written out here because this package imports no stack package.
 */
export const notifyEnv = {
  name: "notifyEnv",
  schema: {
    // Sign-in mail. Production sends through Resend; elsewhere the link goes to the sink file.
    RESEND_API_KEY: z.string().optional(),
    EMAIL_FROM: z.string().default("App <no-reply@example.invalid>"),
    MAGIC_LINK_SINK_PATH: z.string().default(".magic-links.log"),
  },
  productionRequired: ["RESEND_API_KEY", "EMAIL_FROM"],
} as const;
