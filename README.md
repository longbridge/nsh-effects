# Native Shell Effects

[![Newest Native Shell](https://github.com/longbridge/nsh-effects/actions/workflows/newest.yml/badge.svg)](https://github.com/longbridge/nsh-effects/actions/workflows/newest.yml)

Motion and visual effects written with [Native Shell](https://nsh.dev), shown running at [nsh.dev/effects](https://nsh.dev/effects). Each is one TSX file to read, change and take along.

- `effects/<id>/` is one effect:
  - `App.tsx`, the whole of it. It imports only `nsh` and `nsh/base`.
  - `effect.json`, what its page says about it.
  - `still.webp` and `loop.mp4`, its tile, and for a phone effect `stage.webp`, its screen.
- `order.json` is the order on the wall.
- `photos/` has the photographs the effects share, and `photos.json` who took them: the photographs a picture is made from (`of`) and, where it was more than cropped, what was done to it (`changes`).

## Try an effect

Its page runs it live, and its "Playground" button opens it to be changed. In an app of your own, copy `App.tsx`; photographs it shows are read from `/effects/photos/`, so put your own in their place.

To run a checkout's effects in the web player, build them with a [Native Shell](https://github.com/longbridge/nsh) checkout next to this one, as its `website/README.md` describes under "Effects".

## `effect.json`

| Field | |
|---|---|
| `name`, `description`, `goodFor` | The title, what it does in one sentence, where it is useful |
| `use` | `product` for a pattern an everyday app needs, `showpiece` for one to be looked at |
| `category` | A `product`'s: `Input`, `Menus & search`, `Lists & sheets`, `Data` or `Cards` |
| `techniques` | Of `Drag`, `Spring`, `Shader`, `3D`, `Text`, `Layout` |
| `stage` | `phone`, shown in a phone's frame, or `wide` |
| `platforms` | Where it has been run and looked at |
| `credit` | `{ "kind": "own" }`, or `inspired` with the `title`, `creator` and `url` of the work, which `App.tsx` names too |
| `since` | The first Native Shell version it runs on, when it needs a new one |
| `banner` | `true` for a season's effect that stands first, across the whole row above the others |

`bun run validate` checks all of it.

## Publishing

A push to `main` starts the build of the website, which publishes it (`.github/workflows/check.yml`). Every day the effects are built with the newest Native Shell and opened in its web player (`newest.yml`): the badge above turns red when one fails.

## License

The code is licensed under [Apache-2.0](LICENSE). The photographs are not: each is under the licence `photos/photos.json` names, by the photographer it names.
