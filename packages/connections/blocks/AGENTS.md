<!-- Owned by @wwchen/stack-connections: `stack sync` rewrites everything between these markers. Put your own text outside them. -->

## Connected accounts

A signed-in person connects an account at another service so the app works there on their behalf. The wiring is the app's connections module and connect routes (in a new app, `src/lib/connections.ts` and `src/app/api/connections/`).

1. A connection never signs anyone in and never creates a user.
2. Tokens are encrypted at rest under `TOKEN_ENCRYPTION_KEY`. Never log a token, a code or a decrypted value.
3. Keep `TOKEN_ENCRYPTION_KEY` forever: a new key makes every stored token unreadable.
4. A preview holds its own key, never production's.
5. The callback redirects with a short result code, never free text from the URL.
