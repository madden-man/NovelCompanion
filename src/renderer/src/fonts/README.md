# Bundled fonts

The five families of the design standard (`docs/design/DESIGN.md` "Typography", `type.families` in `docs/design/tokens.json`), as the Latin subset woff2 files Google Fonts serves, fetched on 2026-12-03 from the css2 endpoint with a Chrome user agent. All are under the SIL Open Font License 1.1; each family's text, with the copyright line read from the name table of its font file (name ID 0, read with a short script that unpacks the woff2 with Node's Brotli), is in `LICENSES/`. `theme.css` declares them with `@font-face` and Vite hashes them from their `url()`; the app loads nothing remote (ARCH-1).

Every file is variable where the family is, so one file covers all the weights the app asks for.

| File                    | Family           | Weights used  | Axes in the file | Source URL                                                             |
| ----------------------- | ---------------- | ------------- | ---------------- | ---------------------------------------------------------------------- |
| `SourceSans3.woff2`     | Source Sans 3    | 400, 500, 600 | wght 200 to 900  | https://fonts.googleapis.com/css2?family=Source+Sans+3:wght@200..900   |
| `SourceCodePro.woff2`   | Source Code Pro  | 400           | wght 200 to 900  | https://fonts.googleapis.com/css2?family=Source+Code+Pro:wght@200..900 |
| `YoungSerif.woff2`      | Young Serif      | 400           | none (static)    | https://fonts.googleapis.com/css2?family=Young+Serif                   |
| `Grenze.woff2`          | Grenze           | 400, 500, 600 | wght 100 to 900  | https://fonts.googleapis.com/css2?family=Grenze:wght@400;500;600       |
| `InstrumentSerif.woff2` | Instrument Serif | 400           | none (static)    | https://fonts.googleapis.com/css2?family=Instrument+Serif              |

Google serves Grenze as one variable file for all three weights, so the three files fetched were byte for byte the same; one face (`font-weight: 400 600`) covers them and the copies are gone. No display face has an italic: the design standard never sets display in italic.

The copyright lines, from each file:

- Source Sans 3 and Source Code Pro: © 2023 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'.
- Young Serif: Copyright 2023 The Young Serif Project Authors (https://github.com/noirblancrouge/YoungSerif)
- Grenze: Copyright 2019, The Grenze Project Authors (https://github.com/Omnibus-Type/Grenze)
- Instrument Serif: Copyright 2022 The Instrument Serif Project Authors (https://github.com/Instrument/instrument-serif)

The CJK stack (`--font-cjk`, Noto Sans SC first) is not bundled: Chinese names fall back to the system's PingFang SC or Hiragino Sans GB.

Every face's url ends in `?no-inline`: Vite writes an asset under 4 KB into the CSS as a `data:` URL, which the CSP's `font-src 'self'` refuses, and the build drops the query from the hashed file name. `tests/unit/fonts.test.ts` checks every face's file is here and every url carries the query.

To replace a file: fetch the same request with a Chrome user agent, take the `/* latin */` file, keep the name, read the copyright line again, and update the table.
