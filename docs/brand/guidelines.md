# MINT — Brand & Logo Guidelines

> Compact reference for MINT's **Twin Leaf** identity system. All master vector files live under `docs/brand/svg/` and use pure outlined paths (no live `<text>`, no embedded rasters, no filters or gradients).

## 1. The Logo

- **Concept**: Two geometric mint leaves constructed from exact concentric circular arcs (`R = 91 / R = 109`, uniform `18`-unit channels) float above grounded vertical stems to form an open-page **M**.
- **Lockups & Versions**:
  - **Symbol-only** (`mint-symbol-*.svg`): app icons, avatars, favicons, compact UI marks.
  - **Horizontal lockup** (`mint-logo-horizontal-*.svg`): primary lockup for README headers, websites, docs, and release banners.
  - **Stacked lockup** (`mint-logo-stacked-*.svg`): square layouts, splash screens, social cards, and print.
  - **Wordmark-only** (`mint-wordmark-*.svg`): custom geometric path `MINT` lettering for editorial contexts where the symbol already appears.
  - **Small-size cut** (`mint-symbol-small*.svg`): widened `22`-unit channels optimised for `16–24 px` favicons and menu-bar marks.
  - **Reversed white** (`mint-symbol-white.svg`, `mint-symbol-dark.svg`): optically thinned (~3.5 % stroke inset) to compensate for white-on-dark irradiation.

### File Usage Map

| Context | Recommended File |
|---|---|
| macOS / Windows / Linux Tauri app icon | `apps/desktop/src-tauri/icons/*` (master: `docs/brand/svg/mint-desktop-icon.svg`) |
| GitHub README & light documentation | `docs/brand/svg/mint-logo-horizontal-color.svg` or `docs/mint-logo.png` |
| Dark-mode documentation & banners | `docs/brand/svg/mint-logo-horizontal-dark.svg` / `mint-symbol-dark.svg` |
| Web / PWA favicon & touch icons | `docs/brand/web/favicon.ico`, `favicon.svg`, `apple-touch-icon.png`, `icon-*.png` |
| Single-colour print / monochrome UI | `docs/brand/svg/mint-symbol-black.svg`, `mint-symbol-white.svg`, `mint-symbol-mono-2f7d6d.svg` |
| High-res raster sharing | `docs/brand/png/*.png` |

## 2. Clear Space

Maintain a minimum clear zone of **1 × stem width** (`w`, equal to one vertical stem of the symbol — `44` units on the `256`-unit canvas, or `~22 %` of symbol width) around all four sides of the logo. No text, borders, or UI chrome should enter this zone. The clear zone scales proportionally with the logo.

## 3. Minimum Size

| Version | Screen | Print |
|---|---|---|
| Horizontal lockup | `120 px` wide | `28 mm` wide |
| Stacked lockup | `64 px` wide | `18 mm` wide |
| Symbol (standard) | `24 px` | `8 mm` |
| Symbol (small cut / favicon) | `16 px` (`mint-symbol-small*.svg` / `favicon.ico`) | `6 mm` |

## 4. Colour Palette

Anchored directly in MINT's UI accent (`--mint-accent: #2f7d6d`), with verified WCAG contrast ratios across light and dark modes. *(Pantone values are closest coated approximations; verify against a physical swatch book before spot-colour print production.)*

### Primary

| Name | HEX | RGB | CMYK | Pantone (approx.) | Role |
|---|---|---|---|---|---|
| **Mint Viridian** | `#2F7D6D` | `47 125 109` | `62 0 13 51` | `7720 C` | Light-mode leaves, UI accent, mono brand mark (`4.91:1` on white) |
| **Deep Pine** | `#173B34` | `23 59 52` | `61 0 12 77` | `5467 C` | Light-mode stems & `MINT` wordmark (`12.27:1` on white) |
| **Pine Slate** | `#1A433B` | `26 67 59` | `61 0 12 74` | `5467 C` | Desktop & web app-icon squircle tile (`11.00:1` on white) |
| **Fresh Mint** | `#5ECFB1` | `94 207 177` | `55 0 14 19` | `338 C` | Dark-mode & app-icon leaves (`5.78:1` on `#1A433B`, `8.30:1` on `#1F2328`) |

### Neutrals & Surfaces

| Name | HEX | RGB | CMYK | Role |
|---|---|---|---|---|
| **Mint Paper** | `#F4FAF8` | `244 250 248` | `2 0 1 2` | Dark-mode & app-icon stems and wordmark (`10.41:1` on `#1A433B`) |
| **Mist Paper** | `#EBF5F1` | `235 245 241` | `4 0 2 4` | Soft light tint containers & alternate editorial backgrounds |
| **Carbon Ink** | `#1F2328` | `31 35 40` | `22 13 0 84` | Body copy & dark UI surfaces |

### Approved Combinations

- **Light backgrounds (`#FFFFFF`, `#FDFDFC`, `#EBF5F1`)**: full-colour light mark (`#2F7D6D` + `#173B34`), mono `#2F7D6D`, or pure black `#111111`.
- **Dark backgrounds (`#1A433B`, `#173B34`, `#1F2328`, `#111111`)**: dark-mode mark (`#5ECFB1` + `#F4FAF8`) or optically thinned pure white `#FFFFFF`.
- **Photographs / busy textures**: place the pure white mark on a calm dark area, or use the contained `mint-app-icon.svg` tile.

## 5. Typography

- **Wordmark**: Custom geometric vector paths (exact `60°` diagonals on `M` and `N`, optically thinned `T` crossbar, optically tightened `N–T` kerning). Always use the vector files; never recreate the wordmark by typing `MINT` in a system font.
- **Product & Docs UI**: System sans-serif UI stack (`-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`) for interface chrome; user-selected editorial serif / sans / monospace themes inside the Markdown editor.

## 6. Don'ts

- Do not stretch, squash, shear, or rotate the symbol or lockups.
- Do not add drop shadows, bevels, glows, outlines, or gradients to the flat vector masters.
- Do not recolour outside the approved palette or swap the leaf and stem tones on light backgrounds.
- Do not narrow the `18`-unit negative-space channels between leaves and stems (they guarantee `16 px` clarity).
- Do not alter the relative size, alignment, or spacing between the symbol and wordmark inside a lockup.
- Do not recreate the wordmark with a stock typeface.

## 7. Handover & Audit Notes

- **Automated validation**: All 18 SVG masters under `docs/brand/svg/` pass `svg_audit.py` at `100/100` (zero live `<text>`, zero rasters, zero near-miss angles, clean integer/1-decimal geometry).
- **Visual verification**: Inspected rendered PNGs at `16 px`, `32 px`, `64 px`, `256 px`, `512 px`, and `1024 px`, plus reversed white-on-dark, blurred squint, mirrored/180° rotation, and productivity-category shelf tests.
- **Desktop icon regeneration**: Whenever `docs/brand/svg/mint-desktop-icon.svg` changes, re-render `1024×1024` transparent PNG to `apps/desktop/src-tauri/icons/icon-source.png` and run `tauri icon src-tauri/icons/icon-source.png` inside `apps/desktop/`.
- **Open items before public trademark filing**: Perform a formal trademark registry search and reverse-image check in target jurisdictions; proof Pantone spot swatches physically before offset printing.
