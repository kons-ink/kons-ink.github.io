# kons.ink

The Kons website: plain HTML and CSS, no build step, no third-party requests. One script, `live/live.js`, runs the live page; without it the page is a picture.

| file | what |
|---|---|
| `index.html`, `sl/index.html` | front page, English and Slovenian: change both |
| `privacy/`, `sl/privacy/` | privacy policy |
| `benchmark/`, `sl/meritev/` | how opening a book was measured |
| `style.css`, `fonts/`, `img/` | look, fonts (SIL OFL 1.1), logo and pages drawn by libkons |
| `live/` | the live page: libkons as WebAssembly, its fonts, theme, two public-domain books, and `LICENSES.txt` (must ship with them) |
| `CNAME`, `.nojekyll` | GitHub Pages: the domain, and serve the files as they are |

At the first release, replace the text in `#install` on both front pages with the APK link, the steps, the version
and the signing certificate's SHA-256: the app's Licences screen sends people here for them.
After changing `style.css` or `live/live.js`, change their `?v=` in every page: Cloudflare caches them for hours.
Look at it locally: `python3 -m http.server`, then http://localhost:8000.
