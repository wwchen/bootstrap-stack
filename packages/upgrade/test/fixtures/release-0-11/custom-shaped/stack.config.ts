// Sign-in's commands load our auth object from the server folder.
import { defineStack } from "@wwchen/stack";
import { authCommands } from "@wwchen/stack-auth/stack";
import { infra } from "@wwchen/stack-infra/stack";
import { notify } from "@wwchen/stack-notify/stack";

export default defineStack({
  packages: [
    authCommands({ auth: () => import("./src/server/auth.ts").then((m) => m.auth) }),
    notify(),
    infra(),
  ],
});
