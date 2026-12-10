<!-- Owned by @wwchen/stack-connections: `stack sync` rewrites everything between these markers. Put your own text outside them. -->

## Connected accounts

A signed-in person connects an account at another service, through `@wwchen/stack-connections`, so the app works there on their behalf. The wiring is the app's connections module and its connect routes (in a new app, `src/lib/connections.ts` and `src/app/api/connections/`); how to write a provider is in `.claude/rules/stack-connections.md`.

1. A connection never signs anyone in and never creates a user.
2. Tokens are encrypted at rest (AES-256-GCM) under `TOKEN_ENCRYPTION_KEY`. A token, a code or a decrypted value is never logged.
3. `TOKEN_ENCRYPTION_KEY` is kept forever: a new key makes every stored token unreadable.
4. A preview holds its own `TOKEN_ENCRYPTION_KEY`, never production's.
5. The callback redirects with a short result code, never free text from the URL.
