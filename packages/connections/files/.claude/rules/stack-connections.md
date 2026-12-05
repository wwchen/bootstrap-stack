---
description: How to write a connected-account provider, and what disconnecting does (owned by @wwchen/stack-connections)
---

<!-- Owned by @wwchen/stack-connections: `stack sync` writes this file. Put this app's own connection rules in another file under .claude/rules/. -->

# Connected accounts (stack)

- A provider is the app's own `ConnectionProvider` from `@wwchen/stack-connections`: an `id`, `authorizeUrl({ redirectUri, state })`, which sends the person to approve access, and `exchange({ code, redirectUri, fetch })`, which turns the code into `{ token, subject, name }`. `subject` is the account's stable id at the provider; `name` is what the person sees, or `null`.
- A provider's errors never carry the token, the code or a URL that holds either: the callback logs the error's message. Never log a token, a code or a decrypted value.
- `disconnect` forgets the token and nothing more: revoking the app's access at the provider is the person's to do there.
- One account at a provider belongs to one person here: connecting an account someone else holds answers `taken`. Removing a person removes their connections.
