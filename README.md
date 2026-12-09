# gamedata

A copy of the Habbo gamedata (texts, settings, furni and figure data, and the help pages) that any page may read, for
[openclient](https://github.com/habbolab/openclient). A hotel only gives these files to its own pages; this copy is
served from GitHub Pages, which answers every page.

    https://habbolab.github.io/gamedata/<hotel>/gamedata/hashes2

`<hotel>` is `com`, `nl`, `de`, `fr`, `it`, `es`, `fi`, `br` or `tr`. `index.json` says when each hotel was last
copied. A workflow copies every hotel every four hours; when a hotel fails, its previous copy stays.

## Run it yourself

    node mirror.mjs --out <dir> [--base <address the copy is served from>] [--hotels com,nl,…]

Node 22 or newer, no dependencies. Every gamedata address in the files becomes one under `<base>/<hotel>`; other addresses of the hotel stay as they are.

The files belong to Sulake. This project is not affiliated with Habbo or Sulake.
