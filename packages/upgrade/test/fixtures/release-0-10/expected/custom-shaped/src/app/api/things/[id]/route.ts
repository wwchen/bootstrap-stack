import { apiHandler } from "@wwchen/stack/next";
import { auth } from "../../../../lib/auth.ts";

export const PUT = apiHandler({ gate: auth.gate(), label: "PUT /api/things/:id" }, async () =>
  Response.json({ ok: true }),
);
