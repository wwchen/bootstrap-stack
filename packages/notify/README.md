# @wwchen/stack-notify

The one way an app sends mail. Production posts to Resend's HTTP API with `fetch`; everywhere else nothing is sent and the first URL in the text is appended to a sink file, so development and tests need no mail account and no network.

```ts
import { mailerFromEnv } from "@wwchen/stack-notify";

const mailer = mailerFromEnv(env);
await mailer.send({ to, subject, text });
```

| Export | Purpose |
| --- | --- |
| `createMailer(options)` | a `Mailer` in `resend` or `sink` mode |
| `mailerFromEnv(env)` | Resend in production, the sink elsewhere |
| `notifyEnv` | the env fragment for the stack's `defineEnv`: `RESEND_API_KEY` and `EMAIL_FROM` (both required in production), `MAGIC_LINK_SINK_PATH` |
| `countSinkLines(path)` | how many links the sink holds now |
| `waitForLink(path, afterLine, timeoutMs?)` | the first link after line `afterLine`, polling until the timeout |

`@wwchen/stack-notify/stack`'s default export is mail's factory, which takes no settings; listing the package in the app's `package.json` composes it. It adds to the app:

- Blocks in `AGENTS.md`, `CLAUDE.md`, `.gitignore` and `.env.example`, written by `stack sync`, and its env fragment, `notifyEnv`, in the generated `src/stack/env.ts`.
- A `stack doctor` check: a warning when `RESEND_API_KEY` is one variable for Production and Preview.
- No commands, build steps or owned files.

