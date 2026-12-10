# Security policy

## Reporting a vulnerability

Email **security@twitterapis.com** with a description of the issue, the affected
version of `@twitterapis/mcp` (or the hosted endpoint at `https://api.twitterapis.com/mcp`),
and the steps to reproduce it. If email is not an option, use
https://www.twitterapis.com/contact. These are the same contacts published in
https://www.twitterapis.com/.well-known/security.txt.

Please report privately rather than in a public GitHub issue, and leave out live
API keys, X session cookies or other secrets; a redacted value or a request id is
enough for us to investigate.

We acknowledge each report, keep you updated while we investigate, and ship a
confirmed fix in a new release, with credit in its CHANGELOG entry if you want it.

## Supported versions

Fixes ship in a new release of the latest minor version on npm. Older versions do
not receive backports; upgrade with `npx -y @twitterapis/mcp@latest`.

| Version | Supported |
|---|---|
| latest minor on npm | yes |
| anything older | no |

## Scope

In scope: this package's source (`src/`), its handling of API keys and per-call
X session arguments (`auth_token`, `ct0`, `proxy_url`, `user_agent`), and the
hosted MCP endpoint. Issues in the twitterapis.com REST API itself are also
welcome at the same address.

Out of scope: findings that need a compromised local machine or a leaked API key,
and rate limiting or availability of X itself.

## How the package handles credentials

- The API key is read from `TWITTERAPIS_KEY` and sent as a request header only to
  the API origin, `https://api.twitterapis.com` unless `TWITTERAPIS_BASE_URL`
  overrides it.
- Per-call X session arguments travel as request headers or in a JSON request
  body, never in a URL query string, so they do not reach URLs or access logs.
- The hosted server (`inlineCredentials: false`) does not offer per-call session
  arguments at all.
- Listing tools, resources and prompts works without a key; every tool call that
  reaches the API needs one.
