# MINT brand and logo guidelines

The vector masters are in `docs/brand/svg/`. They use outlined paths only: no live text, embedded images, filters or gradients.

## 1. The logo

The logo is the word "mint" in heavy lowercase letters. The round red dot on the "i" is a mint. The symbol, `.m`, puts the same dot in front of the "m", as in the `.md` file extension.

In text, the product name is still written `MINT`.

| Use | File |
|---|---|
| Light backgrounds | `svg/mint-logo-color.svg`, `svg/mint-symbol-color.svg` |
| Dark backgrounds | `svg/mint-logo-dark.svg`, `svg/mint-symbol-dark.svg` |
| One color | `svg/mint-logo-black.svg`, `svg/mint-logo-white.svg`, `svg/mint-symbol-black.svg`, `svg/mint-symbol-white.svg` |
| Desktop app icon, with the margin macOS expects | `svg/mint-desktop-icon.svg` |
| App icon without a margin | `svg/mint-app-icon.svg` |
| Icons of 32 px and smaller, and favicons | `svg/mint-app-icon-small.svg` |
| Bitmap copies | `png/`, `docs/mint-logo.png` |
| Websites | `web/` |

## 2. Clear space and minimum size

Keep a space as wide as the dot free on every side of the logo.

| Version | Minimum width on screen |
|---|---|
| Logo | `64 px` |
| Symbol | `24 px` |
| App icon | `48 px` |
| Small app icon | `16 px` |

The small app icon is a separate drawing with a larger mark, aligned to a 16-pixel grid. Do not scale the normal app icon down to these sizes.

## 3. Colors

| Name | HEX | RGB | Role |
|---|---|---|---|
| **Butter** | `#FFD54A` | `255 213 74` | App icon, brand backgrounds, logo letters on dark |
| **Plum** | `#24123A` | `36 18 58` | Logo letters, text, dark brand backgrounds |
| **Tomato** | `#DE3315` | `222 51 21` | The dot, on light backgrounds and Butter |
| **Bright tomato** | `#FF5A36` | `255 90 54` | The dot, on Plum |
| **Violet** | `#5B36C2` | `91 54 194` | Links, focus and selection in the light interface |
| **Light violet** | `#B9A3FF` | `185 163 255` | Links, focus and selection in the dark interface |

| Pair | Contrast |
|---|---|
| Plum on Butter, Butter on Plum | `12.16:1` |
| Violet on `#FDFDFC` | `7.50:1` |
| Light violet on `#1C1624` | `8.19:1` |
| Bright tomato on Plum | `5.54:1` |
| Tomato on Butter | `3.24:1`, enough for the dot but not for text |

- The brand does not use green. In the base theme, green only marks success and added text.
- Butter stays out of the editor interface, where yellow already marks highlights, search matches and notices.
- The base theme values are in `apps/desktop/src/theme/builtin.css` and are documented in `docs/themes.md`.

## 4. Don'ts

- Do not stretch, rotate or outline the logo, or add shadows or gradients.
- Do not use Tomato for text, buttons or errors. It belongs to the dot.
- Do not remove the dot or move it.
- Do not retype the logo in a font. Use the vector files.

## 5. Changing the app icon

1. Render `svg/mint-desktop-icon.svg` at 1024 × 1024 to `apps/desktop/src-tauri/icons/icon-source.png`.
2. In `apps/desktop/`, run `pnpm tauri icon src-tauri/icons/icon-source.png`.
3. Render `svg/mint-app-icon-small.svg` for the sizes of 32 px and smaller, and replace them in `32x32.png`, `Square30x30Logo.png`, `icon.ico` and `icon.icns`. Step 2 overwrites them with the normal icon.

Before filing a trademark, search the registers and check for similar logos. This has not been done.
