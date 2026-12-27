# gamedata

A copy of the Habbo gamedata (texts, settings, furni and figure data, and the help pages) that any page may read, for
[openclient](https://github.com/habbolab/openclient). A hotel only gives these files to its own pages; this copy is
served from GitHub Pages, which answers every page.

    https://habbolab.github.io/gamedata/<hotel>/gamedata/hashes2

`<hotel>` is `com`, `nl`, `de`, `fr`, `it`, `es`, `fi`, `br`, `tr` or `sandbox`.

Every hour a workflow looks at every hotel. What changed becomes a commit here, and the website is made again from
that. A hotel is only updated when its file list and every file in it loaded; when a hotel fails, it stays as it was and
the run is marked failed. A help page that fails to load stays as it was too, or is left out when there was none.

## See what changed

[hotels](hotels) has the gamedata of each hotel, and the [history](https://github.com/habbolab/gamedata/commits/main/hotels)
is a list of what Habbo changed: new furni, texts, settings, clothes. Click a commit to see the lines.

| File | What is in it |
|---|---|
| `furnidata.json` | the furni, one on each line |
| `productdata.json` | names and descriptions in the catalog, one on each line |
| `external_flash_texts.txt` | the texts of the client |
| `external_variables.txt` | its settings |
| `figuredata.json`, `figuredata.xml` | the parts and colours avatars are made of |
| `pages/` | the help pages |
| `hashes.json`, `hashes2.json` | which version of each file the hotel uses |

The big files are one long line at the hotel. The line breaks are only here: the website has the files as the hotel gives
them.

## Versions and protocols

`versions.json` says which client release each hotel and the sandbox run. On the website it also lists the protocol
files in `protocols/`: per release the packet ids, the hello and the key. With them an older openclient build connects to a
hotel that already runs a newer release.

The protocol files are made and uploaded automatically. Every ten minutes a workflow looks for a client release
that has none yet, writes its protocol file and pushes it to `protocols/` here. That push starts the copy,
which adds the release to `versions.json`. Nothing has to be done by hand.

## Run it yourself

    node mirror.mjs [com nl ...]
    node site.mjs --out <dir> [--base <address the copy is served from>]

The first brings `hotels/` up to date, the second makes the website. Node 22 or newer, no dependencies. On the website
every gamedata address in the files becomes one under `<base>/<hotel>`; other addresses of the hotel stay as they are.

## License

The MIT license in `LICENSE` covers the code, the tests and the workflows only. The files in `hotels/` belong to Sulake.
This project is not affiliated with Habbo or Sulake.
