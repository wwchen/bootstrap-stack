import * as next from "@wwchen/stack/next";
import * as lib from "../../../../lib/auth.ts";

export const DELETE = next.apiHandler(
  {
    label: "DELETE /api/admin/users",
    auth: lib.auth,
    admin: true,
  },
  async () => Response.json({ ok: true }),
);
