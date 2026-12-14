# AstraTeam workspace integrations for OpenBot

Independent integration project for [OpenBot v0.89.0](https://github.com/nightly-labs/openbot/tree/v0.89.0).
This repository builds the browser client for a private HTTPS workspace app.

## Signal routing

Both preconnected and ordinary browser sockets reach the workspace origin at
`/v1/signal` over WSS, preserving the ticket query. This allows a workspace
to keep its internal Signal address private. The change is enabled by the
web build only. Desktop and mobile clients keep their upstream behavior.

The HTTPS endpoint must authenticate the visitor, serve the web files,
proxy the browser API and upgrade the account and Signal sockets. The bundle
does not authenticate users or provide a Host, Account API, Signal service
or TURN server. A web build alone cannot replace those services.

## Build

Install Quilt and mise. From a clean checkout, review mise.toml and run:

```sh
git submodule update --init
mise trust
mise install
mise run check
mise exec -- scripts/build install
mise exec -- scripts/build web
mise exec -- scripts/build pop
git -C lib/openbot status --short
(cd dist && shasum -a 256 -c SHA256SUMS)
```

The build produces `dist/openbot-web-0.89.0.tar.gz` with static files at the
archive root, upstream LICENSE and NOTICE, plus a separate SHA256SUMS file.
Run the build on a build machine. Deploy only the verified files to the web
root and serve app.html at /app. Do not start a development server in the
workspace. CI verifies the archive without publishing a release.

## Source layout

- `lib/openbot` pins the upstream tree as a Git submodule.
- `src/` contains new files at their upstream-relative paths.
- `patches/series` lists the Quilt changes to existing upstream files.
- `scripts/build apply` assembles the tree. `scripts/build pop` removes
  generated copies and restores the upstream files.

## Upstream terms

OpenBot is distributed under the [PolyForm Noncommercial License 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0/).
See the [pinned license](https://github.com/nightly-labs/openbot/blob/v0.89.0/LICENSE)
and [upstream notices](UPSTREAM-NOTICE). Commercial use requires a separate
license from the copyright owner. This project is independent of Synthetify Labs.

Required Notice: Copyright 2026 Synthetify Labs spółka z ograniczoną odpowiedzialnością.
Required Notice: For a commercial license, contact licenses@openbot.run.
