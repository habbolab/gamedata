# gamedata

A copy of the Habbo gamedata (texts, settings, furni and figure data, and the help pages) that any page may read, for
[openclient](https://github.com/habbolab/openclient). A hotel only gives these files to its own pages; this copy is
served from GitHub Pages, which answers every page.

    https://habbolab.github.io/gamedata/<hotel>/gamedata/hashes2

`<hotel>` is `com`, `nl`, `de`, `fr`, `it`, `es`, `fi`, `br` or `tr`.

`index.json` says when each hotel was last copied. A workflow copies every hotel every four hours. A hotel's new
copy replaces the old one only when its file list and every file in it loaded; when a hotel fails, its previous copy
stays and the run is marked failed. A help page that fails to load keeps its previous copy, or is left out when there
is none.

## Versions and protocols

`versions.json` says which client release each hotel and the sandbox run, and lists the protocol files in
`protocols/`: per release the packet ids, the hello and the key. With them an older openclient build connects to a
hotel that already runs a newer release.

The protocol files are made and uploaded automatically. Every four hours a workflow fetches every client release the
hotels serve, writes a protocol file for each new one and pushes it to `protocols/` here. That push starts the copy,
which adds the release to `versions.json`. Nothing has to be done by hand.

## Run it yourself

    node mirror.mjs --out <dir> [--base <address the copy is served from>] [--hotels com,nl,…]

Node 22 or newer, no dependencies. Every gamedata address in the files becomes one under `<base>/<hotel>`; other addresses of the hotel stay as they are.
It exits with 1 when any hotel fails.

Tests: `node --test`. They run before every copy.

## License

The MIT license in `LICENSE` covers `mirror.mjs`, the tests and the workflows only. The copied files belong to Sulake.
This project is not affiliated with Habbo or Sulake.
