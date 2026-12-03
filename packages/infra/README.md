# @wwchen/stack-infra

Hosting on Vercel for an app on [`@wwchen/stack`](../stack): Vercel's build command and a read-only audit of the linked Vercel project. Each runs what the app's composed packages contribute, so infra itself knows no database, sign-in or mail.

Peer: [`@wwchen/stack`](../stack), at this package's version.

`@wwchen/stack-infra/stack` exports `infra()` for the app's `stack.config.ts`, with its agent rules, written by `stack sync-blocks`:

```ts
import { defineStack } from "@wwchen/stack";
import { infra } from "@wwchen/stack-infra/stack";

export default defineStack({ packages: [infra() /* , the app's other packages */] });
```

## Commands

| Command | Does |
|---|---|
| `stack vercel-build` | Vercel's build command (`vercel.json`'s `"buildCommand": "pnpm exec stack vercel-build"`): runs every composed package's build steps in `stack.config.ts`'s order, the stack's own first, then `next build`. A step that throws fails the build with `[build] <step>: <reason>`, and `next build` never runs |
| `stack doctor` | a read-only audit of the linked Vercel project (`vercel link`): infra checks the framework preset, then every composed package checks its own variables. Prints the findings, errors first, and exits 1 on an error; a check that throws is named with its package (`[doctor] <package>: <check>: <message>`), counted failed, and the other checks still run |

The doctor reads each variable's metadata through `vercel api` (name, type, environments, git branch, the integration's `configurationId` and comment), never a value, and hands only that to the packages' checks.
