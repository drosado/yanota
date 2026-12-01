# Licence texts for bundled packages that do not ship one

Used by the `yanota-licenses` build plugin (vite.config.ts) when a package in the bundle has no
licence file of its own. Each file is the package author's licence, copied verbatim:

| File | Package (bundled version) | Source |
|---|---|---|
| `bezier-js.txt` | bezier-js 6.1.4 (MIT per its package.json and README) | `LICENSE.md` on the default branch of github.com/Pomax/bezierjs (the file was added after v6.1.4) |
| `react-force-graph-2d.txt` | react-force-graph-2d 1.29.2 (MIT) | `LICENSE` of github.com/vasturiano/react-force-graph (unchanged since 2018) |

File names are the package name with `/` replaced by `__`.
