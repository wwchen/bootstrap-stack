import { connectionTable } from "@wwchen/stack-connections";
import { pgTable, text } from "drizzle-orm/pg-core";

export const user = pgTable("user", { id: text("id").primaryKey() });

export const connection = connectionTable(user);
