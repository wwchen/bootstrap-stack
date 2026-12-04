import { createDb } from "@wwchen/stack-db";
import * as schema from "../db/schema.ts";
import { env } from "./env.ts";

export const { db } = createDb({ url: env.DATABASE_URL, schema });
