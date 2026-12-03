import { createDb } from "@wwchen/stack/db";
import { env } from "./env.ts";

export const { db } = createDb({ url: env.DATABASE_URL });
