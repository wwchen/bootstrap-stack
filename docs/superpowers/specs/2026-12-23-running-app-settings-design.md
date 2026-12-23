# Settings that reach the running app

Date: 2026-12-23 · Status: approved

Project 2 of `2026-12-21-three-kinds-of-app-roadmap.md`: three things an app decides in `stack.config.ts`, and one way for a setting to reach the code that serves requests. It lives in `@wwchen/stack`, `@wwchen/stack-auth`, the template and the upgrade.

## Intent

A new app should never edit a file the stack owns, or wait for a release, to load a picture from another site, choose its sign-in page's address or open a page to everyone.

| | At 0.16.0 |
|---|---|
| Other origins | The Content-Security-Policy (the policy, below) is fixed. On a production build of a new site, an image, a script and a video frame from other origins are all refused, and no setting reaches the policy. |
| Replacing the policy | An app's own header in `next.config.app.ts` replaces the whole policy, every directive with it, and nothing reports it. |
| The sign-in page's address | `/sign-in` is written out in the request hook, `createAuth`, the Better Auth provider, two files the stack owns and the template's connect route. |
| Pages anyone may see | `publicPaths` in `authSettings` works. |
| How a setting travels | Two ways, each for one setting: `stack sync` splices `publicPaths` into `src/proxy.ts` and the `assume` settings into `src/lib/assume.ts`. |
| The site kind | Has no `stack.config.ts`. |

## Goals

- `stack.config.ts` lists the other origins an app's pages may load from, by kind.
- The policy always wins: an app widens it through the setting and in no other way, and an attempt to replace it fails with a message that names the setting.
- One setting is the sign-in page's address, and every redirect, action and mailed link follows it.
- `publicPaths` and `assume` are written as they are today and mean what they mean today.
- One generated module carries every package's settings to the running app. The files the stack owns read it, so each is the same text in every app.
- Every kind of app has a `stack.config.ts`.
- An app on 0.16 upgrades with no edit by hand, and serves the same headers and pages until it sets something.

## Non-goals

- Per-request nonces, a policy that differs by page, and letting another site embed the app.
- Wildcard hosts (`https://*.example.com`), whole schemes (`https:`), `data:` and `blob:` as entries. An app that needs one asks for it here, and the setting grows.
- A policy in development. The dev server cannot run under it, so an origin missing from the setting shows on a production build and on a Vercel preview, not under `pnpm dev`.
- `next/image`. It serves a remote image from the app's own origin, so it needs `images.remotePatterns` in `next.config.app.ts` and not this setting.
- The other security headers. An app may still replace one of those from `next.config.app.ts`.
- Applying a setting without `stack sync`. Editing `stack.config.ts` means running it, and `stack check` fails until someone has.

## Anti-goals

- **A setting that weakens the policy by accident.** Nothing the stack puts in the policy can be removed, and an entry that is not a plain origin is refused, never passed through: a `;` in an entry would start a directive of its own.
- A policy replaced in silence.
- Settings in the running app that differ from `stack.config.ts` without `stack check` failing.
- Code that serves requests importing `stack.config.ts`. That file loads the app's auth object.
- A secret in the generated module. It is committed, and a page may import it.

## Approaches

### How a setting travels

1. **One generated module** (chosen). `stack sync` writes every package's resolved settings into `src/stack/settings.ts`, beside the modules it already generates. The owned files import it and never change between apps, which project 4 needs.
2. **Splicing each setting into the file that uses it**, as `publicPaths` does (dropped). No new module, but every setting needs a splice of its own, the sign-in address would go into four files, and owned files differ from app to app.
3. **Reading `stack.config.ts` while serving requests** (dropped). No sync step, but the request hook would bundle the app's auth object and its database, and a wrong setting would show on a request instead of in CI.

### An app's own policy

1. **The stack's always wins** (the owner's choice). A need the setting cannot express is added upstream, so an app with an unusual one waits for a release.
2. **A setting that hands the whole policy to the app**, reported by `stack doctor` (dropped).

### The sign-in page's address

1. **The page's file stays, and the request hook serves it at the address** (chosen). The setting is the whole change to a new app. Tried on 0.16.0 with a browser, with and without JavaScript, on the dev server and a production build: the address holds through asking for a link and signing out, and `/sign-in` leads to it. On the dev server it also holds through opening a link and reusing one.
2. **The app moves the page's folder to match** (dropped). `copier update` writes the page back at `/sign-in` in every release, because the template names it as a file the app keeps, so each upgrade would need a deletion by hand. The stack would also need a check that a page exists at the address.

## What an app writes

```ts
import { coreSettings, defineStack } from "@wwchen/stack";
import { authSettings } from "@wwchen/stack-auth/stack";

export default defineStack({
  settings: [
    coreSettings({
      allowedOrigins: {
        images: ["https://images.example.com"],
        frames: ["https://player.example.com"],
      },
    }),
    authSettings({
      auth: () => import("./src/lib/auth.ts").then((m) => m.auth),
      signInPath: "/login",
      publicPaths: ["/", "/about"],
    }),
  ],
});
```

The core takes settings the way every other package does: `coreSettings` returns settings for `@wwchen/stack`, and the core's built-in package is built from them. Everything in it is optional, and so is `coreSettings` itself. An app without a `stack.config.ts` keeps working.

A mistake in either is refused by every `stack` command, naming the setting and the value, as a wrong `publicPaths` is.

### `allowedOrigins`

| Key | Directive | What it covers |
|---|---|---|
| `images` | `img-src` | `<img>`, CSS images, favicons |
| `scripts` | `script-src` | `<script src>` |
| `styles` | `style-src` | stylesheets |
| `fonts` | `font-src` | font files |
| `frames` | `frame-src` | `<iframe>` |
| `media` | `media-src` | `<video>`, `<audio>` |
| `connect` | `connect-src` | `fetch`, `EventSource`, `WebSocket` |
| `forms` | `form-action` | where a form posts, and where the answer to a form redirects |

- An entry is added after what the directive already allows. `frame-src` and `media-src` are not in the policy at 0.16.0; each appears, starting with `'self'`, only when its key has an entry. With nothing set, the header is byte for byte the one 0.16.0 sends.
- An entry is a scheme, a host and optionally a port. The scheme is `https:`, or also `wss:` in `connect`. The host is letters, digits, hyphens and dots, written in lower case. A path, a trailing slash, a wildcard, credentials and a default port are refused, and where the entry has an evident plain form the message gives it (`https://images.example.com/a.png` → `https://images.example.com`). Parsing as a URL is not enough of a check: `https://a.example;script-src` parses and is its own origin.
- An unknown key is refused. An origin listed twice under a key counts once.
- `connect` takes the place of `withStack`'s `cspConnectSrc` option, which goes. An app could reach the option only by editing `next.config.ts`, a file the stack owns, and the upgrade says where its origins go.
- A redirect counts against `forms` because browsers check it. Tried on 0.16.0 in Chromium: a form posted to a route that redirects to another site is refused. A server action's redirect works with JavaScript and is refused without it, so "Continue with Google" needs JavaScript on a production build. This design leaves that as it is; connecting an account is a link, which the policy does not check.
- `scripts` carries a warning where it is documented: any script from that origin runs with the page's own rights, and a public package CDN serves anyone's.

### `signInPath`

The address people see for the page in `src/app/(auth)/sign-in/page.tsx`. The default is `/sign-in`. It is one or more `/`-separated segments of letters, digits, `-`, `_` and `~`. Refused: `/`, anything under `/api` or `/_next`, and anything under `/sign-in` other than `/sign-in` itself.

The page's file does not move. A page of the app's own at the same address is hidden by it.

## What the running app reads

`stack sync` writes `src/stack/settings.ts`:

```ts
// Owned by @wwchen/stack: `stack sync` writes this file from `stack.config.ts`.

import type { CoreConfig } from "@wwchen/stack";
import type { AuthConfig } from "@wwchen/stack-auth";

export const coreConfig: CoreConfig = {
  allowedOrigins: {
    images: ["https://images.example.com"],
    frames: ["https://player.example.com"],
  },
};

export const authConfig: AuthConfig = {
  signInPath: "/login",
  publicPaths: ["/", "/about"],
  assume: {
    viewAsUser: { production: true, preview: true, development: true },
    impersonate: { production: "see", preview: "act", development: "act" },
    signInWithoutMail: { preview: "secret", development: true },
  },
};
```

- `…Settings` is what an app writes and `…Config` is the same thing resolved, defaults included, as `AssumeSettings` and `AssumeConfig` are today. The file says everything that is in force.
- One export per package that has something for the running app, so a file imports its own package's and no other. An app without sign-in has `coreConfig` alone.
- A package gives its share through its `runtime` piece, beside `env`, `health` and `tracing`: the export's name, its type, and the resolved value. The value is plain data, and sync refuses anything that would not survive being written as JSON. `authSettings`'s `auth` loader is for the CLI and is not part of it.
- The file has type imports only, so Next's config, the request hook, the server and plain Node (the `stack` CLI loading the app's auth object) can all load it.
- It passes the app's own `biome ci`, as the other generated modules do.

The readers:

| Reader | Takes | For |
|---|---|---|
| `next.config.ts` (owned) | `coreConfig` | the policy |
| `src/proxy.ts` (owned) | `authConfig` | who is sent to sign in, and where the sign-in page is served |
| `src/lib/auth.ts` (the app's) | `authConfig` | `createAuth({ provider, config: authConfig })`, in place of `assume` |

Passing the whole config means a later setting of sign-in's reaches the auth object without another edit of `src/lib/auth.ts`. `config` is required, as `assume` is, so an app that does not pass it fails its typecheck.

`src/lib/assume.ts` goes, and so does `render`, the way an owned file could differ between apps: an owned file is written as its package ships it.

## The policy always wins

The policy is the `Content-Security-Policy` header and that header alone. `Content-Security-Policy-Report-Only` refuses nothing and stays the app's to use. Header names are compared without regard to case.

| Where an app could set it | What happens |
|---|---|
| `headers()` in `next.config.app.ts` | `withStack` throws, in development as in a build. |
| `vercel.json`'s `headers` | `stack check` fails. |
| The app's own source under `src/`: a request hook (`src/proxy.ts`, or `src/middleware.ts`, which Next still runs), a route handler | `stack check` fails when a file the stack does not own has the header's name as a string. |

Each message names the file and `coreSettings({ allowedOrigins })`.

One rule covers all of `src/` because what happens at run time depends on the place and the host. Tried on 0.16.0 with `next start`: a request hook's header replaces the policy, and a route handler's is dropped in silence. On Vercel, which applies `headers()` itself, a route handler's has not been tried, and with the rule it does not matter which wins. A handler that wants a stricter policy for its own response (one that serves uploaded files, say) is asking for a policy that differs by page, and that is added upstream.

The rule reads text, so a header name put together at run time gets past it. It is there to catch a mistake, not to resist someone.

## The sign-in page's address

With `signInPath` set to something other than `/sign-in`, the request hook does two more things, both before it asks whether anyone is signed in:

- A request for the address is served from `/sign-in`. The browser keeps the address.
- A request for `/sign-in` is redirected to the address, with its query and its method.

Both mean that one path and nothing under it, with or without a trailing slash (an app may set Next's `trailingSlash`). The address opens nothing else: with `/account` as the address, `/account/settings` is the app's own page and asks for a session like any other. The hook at 0.16.0 would open it, because it treats its `signInPath` as it treats a public path, which covers everything under it. What is under `/sign-in` stays where it is and open, as at 0.16.0, whatever the address.

So a bookmark, a link mailed before the change and a `/sign-in` written in the app's own code all still arrive.

`/sign-in` leaves the hook's matcher, and with it the matcher holds nothing an app can set: Next reads it as a literal, so it could not follow a setting. The hook itself lets the sign-in page through.

Everything the stack itself sends to the sign-in page uses the address directly, so the browser does not show `/sign-in` on the way: `requireSession`, the owned sign-in actions, a refused sign-in without mail, and the page a refused link or Google sign-in lands on. The provider has no address of its own: `createAuth` tells it where a refusal lands.

`auth.signInPath` is the address, for the app's own code. The template's connect route uses it, and so do the template's tests that expect a redirect to sign-in, so a new app that sets the address changes nothing else.

## The template

- Every app gets `stack.config.ts`. It shows `coreSettings({ allowedOrigins: {} })` with a comment that gives an example entry, and `authSettings` when the app has sign-in.
- `src/lib/auth.ts` passes `config: authConfig`.
- There is no new question. A person who wants another address or origin sets it after creating the app.

## Upgrading

The release is 0.17.0. The upgrade:

- replaces `assume` with `config: authConfig` in the app's `createAuth` call, with its import, and the comment above it where it is the one the stack wrote;
- writes `stack.config.ts` for an app that has none, with or without sign-in;
- prints a line to do by hand for a `createAuth` call it cannot read, for any other file that imports `src/lib/assume.ts`, and for `cspConnectSrc` or a Content-Security-Policy in a file `stack sync` writes over.

It brings an app from any release it already supports to the same result. `stack sync` then writes `src/stack/settings.ts`, `next.config.ts` and `src/proxy.ts`, and deletes `src/lib/assume.ts`, which it has recorded as the stack's.

`docs/upgrading.md` says where there is work by hand:

- **To upgrade:** only in an app that sets the policy itself or passes `withStack` `cspConnectSrc`. It moves its origins into `allowedOrigins` and deletes the header, and the build or `stack check` says so, or the upgrade's line where `stack sync` writes over the file.
- **To set `signInPath` in an app made before 0.17:** its tests and its connect route are its own, so the upgrade leaves them. Tests that expect `/sign-in` take `auth.signInPath` instead. A redirect of the app's own from the new address to `/sign-in`, in `next.config.app.ts` or `vercel.json`, has to go first: with the setting, the two send the browser round in a loop. A link or redirect that spells out `/sign-in` keeps arriving, through one more redirect, until the app changes it.

## What proves it

- A production build of a new site, in a browser: an image, a script and a frame from listed origins load, and the same from unlisted ones are refused.
- With nothing set, the policy equals 0.16.0's, byte for byte.
- Every way of replacing the policy in the table above is refused, and `Content-Security-Policy-Report-Only` is not.
- Every kind of entry the setting refuses, `;` among them.
- With another address: an anonymous visit, asking for a link, opening it, reusing it, signing out and `/sign-in` itself all end where they should, with and without JavaScript, and a new app's own tests pass with the address set.
- With `/account` as the address, a page at `/account/settings` is served to someone signed in and sends anyone else to sign in, with `trailingSlash` on and off.
- An app on 0.16 with `publicPaths` and `assume` set goes through the upgrade and `stack sync` with nothing left to do by hand, and passes its gate.
- The owned files are the same text in the example with sign-in settings and in one without.
- The roadmap's three apps, created again, with its table filled in.

## Documentation

The READMEs of `@wwchen/stack` and `@wwchen/stack-auth`, the runbook, `docs/upgrading.md`, and the blocks the stack writes into every app's `AGENTS.md` and `CLAUDE.md`: another origin goes in `allowedOrigins`, and no code sets the policy. The comment in `withStack` that leaves a stricter policy for the app to make in `src/proxy.ts` says that it is added upstream.

## Left to the builder

- The names and signatures inside the packages, how the generated module is laid out within Biome's format, and how the provider is told where a refusal lands.
- The wording of messages, given what each must name.
- Where the checks live in the core, and the order of the work.
