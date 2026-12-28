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

## In `stack launch`

Mail brings to [`stack launch`](../infra/README.md#stack-launch) Resend's tool (`resend`, 2.36.0 or later); the sender's address, asked for or given by `--mail-from`, as `EMAIL_FROM` for Production and Preview; its domain, added to Resend when Resend does not list it, with the DNS records for its owner to add; and `RESEND_API_KEY`, a key for each of Production and Preview (`<app> production`, `<app> preview`) that can only send, limited to the domain. Where Resend will not limit a key to a domain that is not verified, the key is not limited, and the run says so.

