# kons.ink

The Kons website: plain HTML and CSS, no build step, no third-party requests. One script, `live/live.js`, runs the live page; without it the page is a picture.

| file | what |
|---|---|
| `index.html`, `sl/index.html` | front page, English and Slovenian: change both |
| `privacy/`, `sl/privacy/` | privacy policy |
| `style.css`, `fonts/`, `img/` | look, fonts (SIL OFL 1.1), logo and pages drawn by libkons |
| `live/` | the live page: libkons as WebAssembly, its fonts, theme, two public-domain books, and `LICENSES.txt` (must ship with them) |
| `CNAME`, `.nojekyll` | GitHub Pages: the domain, and serve the files as they are |

At a release, set `#version` and `#certificate` on both front pages.
Look at it locally: `python3 -m http.server`, then http://localhost:8000.
