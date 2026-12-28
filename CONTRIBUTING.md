# Contributing

An effect has a place here when an app could use it tomorrow, or when it shows something people have not seen a native app do. Better a few than many: maintainers may decline one that works.

## What an effect is

- **One idea**, in a scene of a real product, with words and numbers that make sense.
- **It answers the hand.** It can be caught, turned round and let go midway, and it is as good with keys, a screen reader and reduced motion.
- **It looks finished.** Real photographs and materials, or none. No glow, glitter or particles for show.
- **It is quick.** At a phone's size it keeps every frame while it moves, and draws nothing at rest.
- **It is your own.** An idea may come from someone else's work: change its subject and look, and name the work in `credit` and in the first lines of `App.tsx`.
- **One file** that needs only `nsh` and `nsh/base`, with an opening comment that says what to take from it.

## Photographs

Only photographs whose licence allows commercial use and changes. No faces, brands or artworks, and no building that is itself protected, such as a lit tower or a modern museum; a lighthouse or a row of cabins in a landscape is fine. Add `<name>.webp` (at most 1600 pixels, 450 kB) and `<name>-small.webp` (480 pixels) to `photos/`, and to `photos.json` the photographs it is made from:

```json
"harbour": { "of": [{ "photographer": "…", "page": "https://…", "licence": "Unsplash License" }] }
```

A picture that was more than cropped (graded, retouched, put together from several) also says so for the reader: `"changes": "Graded to a later evening"`. Look at each at its full size: letters on a box, a sign or a newspaper are cropped away.

An effect writes the address as one string, `"/effects/photos/harbour.webp"`.

## The prompt

`prompt.md` is what "Copy prompt" on the effect's page puts on the clipboard: a brief from which a coding agent builds the effect. It begins with one line, "Build …", then says what is there (Scene), what it does (Behavior), how it moves (Motion) and how else it is used (Input and access). Give the numbers that `App.tsx` has, durations, springs and thresholds, and change them with it. The page adds where the documentation and the source are, so leave both out.

## Adding one

1. Make `effects/<id>/` with `App.tsx`, `effect.json` and `prompt.md`, and put the id in `order.json`.
2. Give it a scene in `scripts/record.py`, what to press and drag, ending as it began, and a frame in `FRAMES`: its tile's shape on the wall and what of the effect the tile shows, one thing, large, without lists or small text. Then record it: `python3 scripts/record.py <id> --play <folder>`.
3. Run `bun run validate` and `bun test`.
4. In the pull request, say what you ran it on and add a picture.

Everything is tried on the newest `main` of Native Shell.
