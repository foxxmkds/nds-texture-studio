# The website

A static page that reads a Nintendo DS ROM in the browser, scales its 3D textures to 4x with a small AI model and saves them as a texture pack for DeSmuME WiDeScreen. Visitors can also drop in their own PNGs to use instead. There is no server and nothing is uploaded. It is made for Mario Kart DS and also opens other games that use Nintendo's 3D format, see [Supported games](../docs/supported-games.md).

```sh
npm ci
npm run build          # type check and the finished page in dist/
npm run preview        # serves dist/ on this computer
npm test               # reader, scaling and packing
npm run test:browser   # the built page in Chrome, Firefox and WebKit
BROWSERS=firefox ONLY='own images' npm run test:browser   # a part of it
```

Install the test browsers once with `npx playwright-core install firefox webkit`. Outside CI the Chromium tests use your installed Chrome. To check the reader against your own Mario Kart DS ROM, run `NDS_ROM=/path/to/game.nds npm test`. Other games fail this test.

| File | Job |
| --- | --- |
| `src/rom.ts` | Files inside a ROM |
| `src/textures.ts` | Textures, palettes and tiling |
| `src/mkds.ts` | What is special about Mario Kart DS |
| `src/scale.ts` | Preparing a texture for the model, transparency |
| `src/look.ts`, `src/look-panel.ts` | Looks: colours, detail and grain, and the panel to pick them |
| `src/pack.ts` | PNG files, texture keys and the ZIP |
| `src/worker.ts` | Reading and scaling, away from the page |
| `src/engine.ts` | Loading the model, the three workers, time estimates |
| `src/own.ts` | The visitor's own images: finding their texture, checking the size |
| `src/app.ts` | The page: state, dropping files, making and saving a pack |
| `src/settings.ts`, `src/settings-window.ts` | The settings, the 16 colours, and the window built from them |
| `src/edge.ts` | The edges that can be dragged |
| `src/filters.ts`, `src/filter-editor.ts` | The visitor's own filters and their editor |
| `src/share.ts` | Filters and settings as a file, filters as a link |
| `src/arrange.ts` | Where each texture goes on the sheet |
| `src/rail.ts`, `src/sheet.ts`, `src/stage.ts` | The course list, the sheet of textures, the comparison view |
| `src/demo.ts` | The picture on the start page, drawn by code |
| `public/early.js` | Puts the stored settings in place before the page is drawn |
| `public/licenses.txt` | Licences of the models and libraries, linked from Help |

The page must load everything before it says Ready and make no request afterwards. Its Content-Security-Policy allows workers only from blobs, because those inherit the policy and a normal worker file on GitHub Pages does not. The browser tests check both.

A new setting needs one entry in `settings` in `src/settings.ts`. It then has its field in the window, is stored, and sets `data-<id>` on the page for `style.css` or `app.ts` to use.

A link to filters holds the values of each filter in a fixed order (`src/share.ts`). Links are in bookmarks and chats, so that order must not change. A new value goes at the end, and links without it must still work.

Looks run on the finished 4× pixels. The page keeps upscaled textures without their look, so another look never needs the model again. The filters only use whole numbers where they read neighbouring pixels, so a repeating texture gives the same result wherever it starts. A test checks that.

The runtime is compiled once per model and shared by its workers. With one copy per worker, Firefox needed over 200 MB more. With one copy for both models, Chrome briefly needed 500 MB more.

The models in `public/models` are ONNX versions of `realesr-general-x4v3` and `realesr-animevideov3` from [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN). See the licence next to them. `src/scale.ts` holds their SHA-256, so a damaged download is noticed.

To publish the page, start the workflow **Publish the website** in the Actions tab of the repository. It builds and tests the page first. In the repository's Pages settings, the source must be set to GitHub Actions. All paths in the build are relative, so `dist/` also works on any other static host.
