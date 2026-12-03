<!-- Owned by @wwchen/stack-notify: `stack sync-blocks` rewrites everything between these markers. Put your own text outside them. -->

## Mail

Mail goes out through Resend's HTTP API, from `@wwchen/stack-notify`'s mailer. Outside production nothing is sent: the first link in each message is appended to the sink file (`MAGIC_LINK_SINK_PATH`, default `.magic-links.log`), which is how development and the tests read it.

- `EMAIL_FROM` must be on a domain verified in Resend, which need not be `APP_URL`'s host; never derive one from the other.
- Name `EMAIL_FROM`, never a sender's address or domain, in code, docs and this file.
