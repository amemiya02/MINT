export interface ThemeSwatch {
  readonly bg: string;
  readonly fg: string;
  readonly accent: string;
  readonly sidebarBg: string;
  readonly border: string;
  readonly codeBg: string;
}

export interface BuiltinTheme {
  readonly id: string;
  readonly label: string;
  readonly css: string;
  readonly swatches: { readonly light: ThemeSwatch; readonly dark: ThemeSwatch };
}

// Palette slot order: bg fg muted border hover selected sidebar-bg accent selection heading-fg link code-fg code-bg quote-fg find-current
const paletteKeys = [
  "bg",
  "fg",
  "muted",
  "border",
  "hover",
  "selected",
  "sidebar-bg",
  "accent",
  "selection",
  "heading-fg",
  "link",
  "code-fg",
  "code-bg",
  "quote-fg",
  "find-current",
] as const;

interface ThemeSpec {
  readonly id: string;
  readonly label: string;
  readonly light: string;
  readonly dark: string;
  readonly type?: Readonly<Record<string, string>>;
  readonly extra?: string;
}

function parsePalette(tokens: string): readonly string[] {
  return tokens.split(" ").map((v) => (v === "-" ? "" : v));
}

function swatchOf(values: readonly string[]): ThemeSwatch {
  return {
    bg: values[0] ?? "",
    fg: values[1] ?? "",
    border: values[3] ?? "",
    sidebarBg: values[6] ?? "",
    accent: values[7] ?? "",
    codeBg: values[12] ?? "",
  };
}

function block(selector: string, entries: readonly (readonly [string, string])[]): string {
  const body = entries
    .filter(([, value]) => value !== "")
    .map(([k, v]) => `  --mint-${k}: ${v};`)
    .join("\n");
  return `${selector} {\n${body}\n}`;
}

function buildTheme(spec: ThemeSpec): BuiltinTheme {
  const lightValues = parsePalette(spec.light);
  const darkValues = parsePalette(spec.dark);
  const lightEntries: [string, string][] = [
    ...Object.entries(spec.type ?? {}),
    ...paletteKeys.map((k, i): [string, string] => [k, lightValues[i] ?? ""]),
  ];
  const darkEntries: [string, string][] = paletteKeys.map((k, i) => [k, darkValues[i] ?? ""]);
  const parts = [
    block(":root", lightEntries),
    block(':root[data-appearance="dark"]', darkEntries),
    ...(spec.extra ? [spec.extra] : []),
  ];
  return {
    id: spec.id,
    label: spec.label,
    css: parts.join("\n\n"),
    swatches: { light: swatchOf(lightValues), dark: swatchOf(darkValues) },
  };
}

// A slash cannot occur in a theme filename, so the built-in IDs and user names never collide.
const specs: readonly ThemeSpec[] = [
  {
    id: "",
    label: "GitHub (default)",
    type: {
      "font-editor": '"Open Sans", var(--mint-font-ui)',
      "heading-weight": "700",
      "heading-1-size": "2.25em",
      "heading-2-size": "1.75em",
      "heading-3-size": "1.5em",
    },
    light:
      "#ffffff #24292f #57606a #d0d7de #eef1f4 #ddedff #f6f8fa #0969da #c6e2ff var(--mint-fg) #0969da #24292f #f0f3f6 #57606a #f5c675",
    dark: "#0d1117 #e6edf3 #9da7b3 #30363d #1c232d #172d48 #161b22 #58a6ff #21466f - #79b8ff #d2dfeb #1b222c #a4afbc #66461d",
    extra:
      ".mint-editor :is(.cm-mint-h1, .cm-mint-h2),\n.mint-document :is(h1, h2) {\n  border-bottom: 1px solid var(--mint-border);\n  padding-bottom: 0.25em;\n}",
  },
  {
    id: "builtin/academic",
    label: "Academic",
    type: {
      "font-editor":
        '"STIX Two Text", "Times New Roman", "Songti SC", "Noto Serif CJK SC", SimSun, serif',
      "font-code": '"Latin Modern Mono", "Courier New", monospace',
      "heading-weight": "700",
      "heading-1-size": "2.4em",
      "heading-2-size": "1.8em",
      "heading-3-size": "1.45em",
    },
    light:
      "#ffffff #27292c #555d65 #d8dce0 #eff2f4 #e4eaef #f5f6f7 #4b5964 #dfe6ec #16191c #2e567e #32383e #f2f4f5 #474c52 #f2d27c",
    dark: "#202225 #e5e7e9 #aeb5bc #444a51 #2c3035 #353e47 #1b1d20 #b9c7d4 #384857 #f1f3f4 #a1caf2 #d7dfe6 #2a2e32 #bdc6cf #60491f",
    extra:
      ".mint-editor .cm-mint-h1,\n.mint-document h1 {\n  text-align: center;\n}\n\n.mint-editor .cm-mint-blockquote,\n.mint-document blockquote {\n  border-left: 2px solid var(--mint-muted);\n  font-style: italic;\n}",
  },
  {
    id: "builtin/blueprint",
    label: "Blueprint",
    type: {
      "font-editor": "var(--mint-font-ui)",
      "font-heading": "var(--mint-font-code)",
      "heading-weight": "700",
      "heading-1-size": "2.05em",
    },
    light:
      "#f6f9fd #1e2e46 #505f77 #cbd8e9 #e9eff8 #dce9f9 #eaf0f8 #315eaa #cfdef6 #11274a #265491 #263d5d #e8f0fa #475d7b #f5c978",
    dark: "#131c2c #dfe9f8 #a9b8d1 #35455f #1d2a41 #263b59 #101827 #92b9fa #2e466b #e9f1ff #9fc5ff #dae8fb #1a2941 #acbfdd #5e451e",
    extra: ".cm-mint-heading-1,\n.mint-document h1 {\n  letter-spacing: -0.035em;\n}",
  },
  {
    id: "builtin/bookleaf",
    label: "Bookleaf",
    type: {
      "font-editor": 'Georgia, "Songti SC", SimSun, "Noto Serif CJK SC", serif',
      "heading-weight": "700",
      "heading-1-size": "2.4em",
      "heading-2-size": "1.62em",
    },
    light:
      "#faf6ec #342920 #6d584b #dccbb9 #f0e7d8 #ecddca #f2eadd #89452e #e9cdb5 #38241c #83452f #5d382a #f2e8d9 #624e41 #efbf72",
    dark: "#251f1d #eee0d1 #c0ad9b #4e3d36 #342b27 #48362c #211a18 #edae8f #583e33 #f3e4d7 #f0b395 #eed3bd #322823 #ccb6a4 #654319",
    extra:
      ".mint-editor .cm-mint-blockquote,\n.mint-document blockquote {\n  border-left-color: var(--mint-accent);\n  font-style: italic;\n}",
  },
  {
    id: "builtin/cobalt",
    label: "Cobalt",
    type: {
      "font-editor": '"Nunito Sans", var(--mint-font-ui)',
      "heading-weight": "700",
      "heading-1-size": "2.15em",
    },
    light:
      "#f5f8fc #233245 #495a70 #cad7e4 #e6edf6 #d2e1f1 #eaf0f7 #875802 var(--mint-selected) #263d59 #23647e #62430d #e7eef5 var(--mint-muted) -",
    dark: "#141d28 #dce6ed #aabac9 #374659 #203148 #2d4059 #0e1520 #f0b752 - #f7c568 #8bd6ee #f3cd89 #1e2b3a - -",
    extra:
      ".mint-editor .cm-mint-blockquote,\n.mint-document blockquote {\n  border-left-color: var(--mint-accent);\n}",
  },
  {
    id: "builtin/dracula",
    label: "Dracula",
    type: {
      "font-editor": "var(--mint-font-ui)",
      "heading-weight": "700",
      "heading-1-size": "2em",
    },
    light:
      "#faf7ff #372f49 #655775 #d8d0e4 #f1ebf7 #e7d9f3 #f4eff9 #713c94 var(--mint-selected) #67368a #135874 #8d285e #f0eaf5 var(--mint-muted) -",
    dark: "#282a36 #f8f8f2 #b9bdd3 #53566b #393c4d #47475e #222430 #bd93f9 - #bd93f9 #8be9fd #ff79c6 #353746 - -",
    extra:
      ".cm-mint-code-keyword {\n  color: var(--mint-code-fg);\n}\n\n.cm-mint-code-name {\n  color: var(--mint-link);\n}",
  },
  {
    id: "builtin/drake",
    label: "Drake",
    type: {
      "font-editor": '"Source Sans 3", var(--mint-font-ui)',
      "heading-weight": "700",
      "heading-1-size": "2.2em",
      "heading-2-size": "1.7em",
    },
    light:
      "#ffffff #33373c #5e646c #dce0e5 #f1f2f4 #f4e2df #f6f7f8 #a43628 #f3cfc7 #283b4b #a23120 #7d3b31 #f5ebe8 #554346 #f5ca79",
    dark: "#2b2c2e #d6dce4 #b3bdc9 #4a5057 #35393e #3a4858 #252628 #87c6fa #3d526a #e5edf6 #9bcdf8 #cad8e7 #222427 #c6d5e4 #6b4824",
    extra:
      ".mint-editor .cm-mint-h1,\n.mint-document h1 {\n  text-align: center;\n}\n\n.mint-editor .cm-mint-h2,\n.mint-document h2 {\n  border-bottom: 2px solid var(--mint-heading-fg);\n  padding-bottom: 0.15rem;\n}\n\n.mint-editor .cm-mint-blockquote,\n.mint-document blockquote {\n  border-left-color: var(--mint-accent);\n  background-color: var(--drake-quote-bg);\n}\n\n.mint-document table th,\n.mint-document table tbody tr:nth-child(even),\n.mint-editor .cm-mint-table th,\n.mint-editor .cm-mint-table tbody tr:nth-child(even) {\n  background-color: var(--mint-hover);\n}",
  },
  {
    id: "builtin/dusk",
    label: "Dusk",
    type: {
      "font-editor": '"Trebuchet MS", var(--mint-font-ui)',
      "font-heading": "var(--mint-font-ui)",
      "heading-weight": "700",
      "heading-1-size": "2.2em",
    },
    light:
      "#f9f5fa #37283e #644e6b #dfd2e1 #f0e8f2 #ecdef0 #f0e9f3 #754787 #e8d5ef #442b4e #704080 #54365d #f0e7f2 #634d6d #f1c47d",
    dark: "#201b27 #ede4f2 #bfafca #47394f #2c2536 #3e2f4c #1b1621 #d3abed #4e3961 #f3e9fb #d9b5f4 #e5cdef #2b2334 #ccb6d6 #604424",
    extra: ".cm-mint-heading-1,\n.mint-document h1 {\n  letter-spacing: -0.025em;\n}",
  },
  {
    id: "builtin/gitbook",
    label: "GitBook",
    type: {
      "font-editor": "Inter, var(--mint-font-ui)",
      "heading-weight": "680",
      "heading-1-size": "2.25em",
    },
    light:
      "#ffffff #303d4b #56677b #ced9e4 #eff4f8 #ddeafa #f7f9fc #2455ae var(--mint-selected) #202c3a #275eb8 #304d72 #eff3f8 var(--mint-muted) -",
    dark: "#19212b #e0e6ed #a8b7ca #364356 #283647 #32435e #151c25 #96bdff - #f2f6fb #9fc4ff #c5d6ed #222e3d - -",
    extra:
      ".mint-editor .cm-mint-h2,\n.mint-document h2 {\n  border-bottom: 1px solid var(--mint-border);\n}",
  },
  {
    id: "builtin/gothic",
    label: "Gothic",
    type: {
      "font-editor":
        '"TeX Gyre Adventor", "Century Gothic", "Avenir Next", "Trebuchet MS", var(--mint-font-ui)',
      "heading-weight": "400",
      "heading-1-size": "2.65em",
      "heading-2-size": "1.9em",
    },
    light:
      "#fcfcfc #262323 #655c5c #ddd3d3 #f2eeee #efdddd #f5f2f2 #990000 #f0d5d5 #191515 var(--mint-accent) #4f3333 #f2ecec #615656 #edc375",
    dark: "#211d1e #ede6e6 #c0b0b1 #4e3f41 #30282a #483032 #1a1718 #f1a2a4 #603c42 #f8efef - #edcbce #322629 #cbb7b9 #63461e",
    extra:
      ".mint-editor :is(.cm-mint-h1, .cm-mint-h2),\n.mint-document :is(h1, h2) {\n  letter-spacing: 0.04em;\n  text-align: center;\n  text-transform: uppercase;\n}",
  },
  {
    id: "builtin/ladder",
    label: "Ladder",
    type: {
      "font-editor": '"LXGW WenKai", "Kaiti SC", KaiTi, Georgia, "Noto Serif CJK SC", serif',
      "font-size": "16px",
      "line-height": "1.8",
      "heading-weight": "700",
      "heading-1-size": "2.3em",
      "heading-2-size": "1.6em",
    },
    light:
      "#ffffff #334155 #53647a #d5e1ed #edf5fa #daedf9 #f4f8fc #12658d #cdeaf8 #16253a var(--mint-accent) #26485a #edf5fa #465e72 #f3cb7a",
    dark: "#1e293b #dde5ef #acbed1 #43536b #2a394e #294b64 #172234 #8dd5f9 #2d526b #f0f7ff - #c5e5f4 #29394d #b3ccdc #64512b",
    extra:
      ".mint-editor .cm-mint-blockquote,\n.mint-document blockquote {\n  border-left-color: var(--mint-accent);\n  font-style: italic;\n}",
  },
  {
    id: "builtin/lapis",
    label: "Lapis",
    type: {
      "font-editor": 'Cantarell, "Segoe UI", var(--mint-font-ui)',
      "font-code": '"JetBrains Mono", ui-monospace, Consolas, monospace',
      "heading-weight": "700",
      "heading-1-size": "2.15em",
    },
    light:
      "#ffffff #40464f #596577 #d3dfed #edf3fb #dce9f7 #f2f6fb #3f659d #d3e4fa #284c7e var(--mint-accent) #345882 #eaf2fc #50647f #ecc47c",
    dark: "#1e222a #e0e5ec #a9b4c6 #3b4659 #293244 #344661 #181c24 #a0bfdc #364d70 #c9ddf5 - #bed7f1 #2a3649 #aabdd4 #62471f",
    extra:
      ".mint-editor .cm-mint-h2,\n.mint-document h2 {\n  background-color: var(--mint-code-bg);\n  border-radius: 0.2em;\n  padding-inline-start: 0.35em;\n}",
  },
  {
    id: "builtin/latex",
    label: "LaTeX",
    type: {
      "font-editor":
        '"New Computer Modern", "Latin Modern Roman", "CMU Serif", "Cambria", "Songti SC", "Noto Serif CJK SC", SimSun, serif',
      "font-code": '"Latin Modern Mono", "CMU Typewriter Text", "Courier New", monospace',
      "heading-weight": "700",
      "heading-1-size": "1.7em",
      "heading-2-size": "1.35em",
      "heading-3-size": "1.16em",
      "heading-4-size": "1.08em",
      "heading-5-size": "1em",
      "heading-6-size": "0.95em",
    },
    light:
      "#fcfbf7 #2a261f #625c51 #ded8cc #f1ede4 #ece5d9 #f4f1e9 #554c42 #e7dece #221e19 #403574 #3f382e #f1ede5 #50483d #ecd288",
    dark: "#252321 #ede8df #beb5a8 #4b463f #34302a #403931 #211f1c #d5c7b3 #4b4338 #f5eee2 #c6b9f0 #e7dbcb #312c26 #d0c4b4 #624b23",
    extra:
      ".mint-editor .cm-line:not(.cm-mint-heading, .cm-mint-blockquote, .cm-mint-codeblock),\n.mint-document p {\n  text-align: justify;\n}\n\n.mint-editor .cm-mint-h1,\n.mint-document h1 {\n  text-align: center;\n}\n\n.mint-editor .cm-mint-heading-1,\n.mint-document h1 {\n  font-weight: 400;\n}\n\n.mint-document table :is(th, td),\n.mint-editor .cm-mint-table :is(th, td) {\n  border: 0;\n}\n\n.mint-document table th,\n.mint-editor .cm-mint-table th {\n  background: transparent;\n  border-top: 2px solid var(--mint-muted);\n  border-bottom: 1px solid var(--mint-muted);\n}\n\n.mint-document table tbody tr:last-child td,\n.mint-editor .cm-mint-table tbody tr:last-child td {\n  border-bottom: 2px solid var(--mint-muted);\n}",
  },
  {
    id: "builtin/mdmdt",
    label: "Mdmdt",
    type: {
      "font-editor": "var(--mint-font-ui)",
      "heading-weight": "700",
      "heading-1-size": "2em",
    },
    light:
      "#fafafc #25252a #5e606a #d8d9e3 #ededf2 #e2e8f8 #f3f3f7 #365dbe #dbe5fd #22222b var(--mint-accent) #404c78 #eff0f5 #4f5566 #f4ca87",
    dark: "#1b1b1f #e1e1e8 #a8aab6 #3b3d49 #262832 #303c5d #17171c #9cb5fa #364971 #f0f1f6 - #c9d3f5 #282b37 #bbc2d4 #64471e",
    extra:
      ".mint-editor .cm-mint-blockquote,\n.mint-document blockquote {\n  background-color: var(--mint-code-bg);\n  border-left-color: var(--mint-accent);\n}",
  },
  {
    id: "builtin/newsprint",
    label: "Newsprint",
    type: {
      "font-editor": '"PT Serif", "Times New Roman", "Songti SC", SimSun, serif',
      "heading-weight": "700",
      "heading-1-size": "1.9em",
      "heading-2-size": "1.4em",
      "heading-3-size": "1.2em",
    },
    light:
      "#f3f2ee #271e1b #615b54 #cec9bf #eae7df #e0e3dc #edeae2 #065588 #d5e0e1 #211717 var(--mint-accent) #413934 #e7e4dc #5d5750 #e6c277",
    dark: "#252423 #eae5db #c0b7a9 #524e47 #33312d #383c39 #1f1e1d #a5cce5 #3c4c51 #f6efe2 - #e6ded0 #302e2b #c6bcac #654c26",
    extra:
      ".mint-editor .cm-mint-h1,\n.mint-document h1 {\n  border-bottom: 1px solid var(--mint-muted);\n  padding-bottom: 0.25em;\n}\n\n.mint-editor .cm-mint-blockquote,\n.mint-document blockquote {\n  font-style: italic;\n}",
  },
  {
    id: "builtin/night",
    label: "Night",
    type: {
      "font-editor": '"Helvetica Neue", Arial, var(--mint-font-ui)',
      "font-heading": '"Lucida Grande", Corbel, var(--mint-font-ui)',
      "heading-weight": "400",
      "heading-1-size": "2.5em",
      "heading-2-size": "1.63em",
    },
    light:
      "#edf2f6 #263441 #46596b #c5d0db #e1e9f1 #d3e1ef #e3eaf1 #3a618a #c9dbed #202d39 #345a83 #314960 #dfe8f0 #495b6d #edc781",
    dark: "#363b40 #cbd2d9 #b8c1cb #565f68 #414951 #394e66 #2e3033 #9dc8f1 #38506c #eceff1 #a6cdf4 #e0e8f0 #2c3238 #b8c1cb #6a4d26",
    extra:
      ".cm-mint-heading-1,\n.cm-mint-heading-2,\n.mint-document :is(h1, h2) {\n  letter-spacing: -0.03em;\n}",
  },
  {
    id: "builtin/notion",
    label: "Notion",
    type: {
      "font-editor": '-apple-system, BlinkMacSystemFont, "Segoe UI", var(--mint-font-ui)',
      "heading-weight": "750",
      "heading-1-size": "2.45em",
    },
    light:
      "#ffffff #37352f #646158 #deddd9 #f2f1ee #e8e6e1 #f7f7f5 #504d46 var(--mint-selected) #302f2b #524e46 #a83e49 #f3f1ed var(--mint-muted) -",
    dark: "#202020 #e3e2dd #b0aea8 #40403d #30302e #403f3c #262625 #d3cfc7 - #f5f4ef #c6c4bd #f6999c #343230 - -",
    extra: ".mint-editor .cm-mint-h1,\n.mint-document h1 {\n  letter-spacing: -0.035em;\n}",
  },
  {
    id: "builtin/pie",
    label: "Pie",
    type: {
      "font-editor": '"Source Sans 3", "Source Sans Pro", var(--mint-font-ui)',
      "heading-weight": "700",
      "heading-1-size": "2.15em",
      "heading-2-size": "1.65em",
    },
    light:
      "#fffdfc #29272b #6e5658 #e6d6d7 #faf0ef #f9dfdc #f8f3f2 #af3035 #facfc9 #352831 #a12732 #83323f #fbefef #664449 #f7be76",
    dark: "#282b40 #eceaf3 #bdb8cf #47465e #35364c #483949 #222437 #ff9994 #5d4251 #f5edf6 #ffa7a2 #f2c5d4 #383449 #e6cbd4 #654524",
    extra:
      '.mint-editor .cm-mint-h1,\n.mint-document h1 {\n  text-align: center;\n}\n\n.mint-editor .cm-mint-h1::after,\n.mint-document h1::after {\n  content: "";\n  display: block;\n  width: 5rem;\n  margin: 0.2rem auto 0;\n  border-bottom: 2px dashed var(--mint-accent);\n}\n\n.mint-editor .cm-mint-h2,\n.mint-document h2 {\n  border-left: 0.25rem solid var(--mint-accent);\n  padding-left: 0.5rem;\n}\n\n.mint-editor .cm-mint-blockquote,\n.mint-document blockquote {\n  border-left-color: var(--mint-accent);\n  background-color: var(--pie-quote-bg);\n}\n\n.mint-document pre:not(.mint-mermaid-error),\n.mint-editor .cm-mint-codeblock {\n  --mint-code-bg: var(--pie-fence-bg);\n  --mint-code-fg: var(--pie-fence-fg);\n  --mint-accent: var(--pie-fence-keyword);\n  --mint-link: var(--pie-fence-string);\n  --mint-muted: var(--pie-fence-muted);\n  --mint-marker: var(--mint-muted);\n  --mint-heading-fg: var(--pie-fence-name);\n  color: var(--mint-code-fg);\n}\n\n.mint-document pre:not(.mint-mermaid-error) {\n  background-color: var(--mint-code-bg);\n}\n\n.mint-document pre .cm-mint-code-number,\n.mint-editor .cm-mint-codeblock .cm-mint-code-number {\n  color: var(--pie-fence-number);\n}',
  },
  {
    id: "builtin/pixyll",
    label: "Pixyll",
    type: {
      "font-editor": 'Merriweather, "PT Serif", Georgia, "Songti SC", SimSun, serif',
      "font-heading": 'Lato, "Helvetica Neue", var(--mint-font-ui)',
      "heading-weight": "800",
      "heading-1-size": "3em",
      "heading-2-size": "2.1em",
      "heading-3-size": "1.45em",
    },
    light:
      "#ffffff #303036 #605d68 #ddd9e3 #f3f1f6 #eeebf4 #f7f6f9 #54496e #e8e0f3 #16131a #463f5c #4c425b #f2eef6 #56515e #efc87b",
    dark: "#222126 #efedf1 #bdb8c6 #484352 #302c36 #3d3549 #1c1b20 #cbb7e6 #4c3e5e #faf8fc #d5c4ec #e2d6ef #302a38 #c7becf #624623",
    extra:
      ".mint-editor .cm-mint-blockquote,\n.mint-document blockquote {\n  border-left-color: var(--mint-muted);\n  font-style: italic;\n}",
  },
  {
    id: "builtin/purple",
    label: "Purple",
    type: {
      "font-editor": '"Open Sans", var(--mint-font-ui)',
      "font-heading": '"EB Garamond", Georgia, "Songti SC", "Noto Serif CJK SC", SimSun, serif',
      "heading-weight": "500",
      "heading-1-size": "2.35em",
      "heading-2-size": "1.7em",
    },
    light:
      "#fefcff #342d3c #665a73 #e0d7eb #f1ebf8 #e9ddf6 #f7f3fb #70539e #e7d9f6 #66488f #0b716b #5d418b #f2eafa #655772 #f1c980",
    dark: "#221c2b #ede6f5 #beafcb #4d3d62 #30253e #423054 #1d1826 #ceaff3 #503768 #dcc5f7 #8cddd2 #e1c9fb #342543 #cabbd7 #65472a",
    extra:
      ".mint-editor .cm-mint-h1,\n.mint-document h1 {\n  text-align: center;\n}\n\n.mint-editor .cm-mint-h2,\n.mint-document h2 {\n  border-left: 0.25rem solid var(--mint-accent);\n  border-bottom: 1px solid var(--mint-border);\n  padding-left: 0.5rem;\n}",
  },
  {
    id: "builtin/sage",
    label: "Sage",
    type: {
      "font-editor": "var(--mint-font-ui)",
      "font-heading":
        '"Palatino Linotype", Palatino, "Songti SC", "Noto Serif CJK SC", SimSun, serif',
      "heading-weight": "700",
      "heading-1-size": "2.25em",
      "heading-2-size": "1.6em",
    },
    light:
      "#f6f8ef #29382b #52634e #d0dbca #e9efe1 #dce8d6 #edf2e6 #356749 #d6e7cd #233c2a #2e6245 #344d37 #e7eee1 #4b614b #eacb7b",
    dark: "#19231d #e2eddf #aabda9 #374b3e #253329 #2e4436 #151e19 #a2d4a6 #36533f #e5f5e2 #a8dcaf #c5e5c9 #233229 #b4cab4 #54431e",
    extra:
      ".mint-editor .cm-mint-blockquote,\n.mint-document blockquote {\n  border-left-color: var(--mint-accent);\n}",
  },
  {
    id: "builtin/ursine",
    label: "Ursine",
    type: {
      "font-editor": '"Avenir Next", Lato, var(--mint-font-ui)',
      "font-heading": '"Roboto Slab", Rockwell, Georgia, "Noto Serif CJK SC", serif',
      "heading-weight": "700",
      "heading-1-size": "2.25em",
      "heading-2-size": "1.6em",
    },
    light:
      "#fbfbfb #333136 #67616a #ddd6db #f0ecef #f4dce2 #f3f0f2 #ad344e #f8cbd5 #28252a var(--mint-accent) #793348 #f4edf0 #6a5961 #f1c37f",
    dark: "#1e2022 #e2e2e6 #a6a9b3 #41454d #292d34 #303f54 #191a1d #7dc7f2 #2b4e73 #f1f0f3 - #e1ceeb #2b2b3a #b2b7c4 #61451e",
    extra:
      ".mint-editor .cm-mint-blockquote,\n.mint-document blockquote {\n  border-left-color: var(--mint-accent);\n  font-style: italic;\n}",
  },
  {
    id: "builtin/vue",
    label: "Vue",
    type: {
      "font-editor": 'Ubuntu, "Source Sans 3", var(--mint-font-ui)',
      "heading-weight": "700",
      "heading-1-size": "2.2em",
      "heading-2-size": "1.7em",
    },
    light:
      "#ffffff #293b4b #586779 #d5dfdf #edf4f1 #ddf1e6 #f6f8f8 #18724c #cceadd #203448 #13704d #195f46 #edf3f1 #36584b #f4ce80",
    dark: "#1d2022 #dbe1e3 #a6b5b7 #3c4949 #263330 #234939 #191d1f #6cdbab #2d5242 #e9f2f4 #7ce0b5 #b6e5d2 #263531 #b3cbc1 #654821",
    extra:
      ".mint-editor .cm-mint-h2,\n.mint-document h2 {\n  border-bottom: 1px solid var(--mint-border);\n  padding-bottom: 0.25rem;\n}\n\n.mint-editor .cm-mint-blockquote,\n.mint-document blockquote {\n  border-left-color: var(--mint-accent);\n  background-color: var(--vue-quote-bg);\n}",
  },
  {
    id: "builtin/whitey",
    label: "Whitey",
    type: {
      "font-editor":
        'Vollkorn, "Palatino Linotype", Palatino, "Book Antiqua", "Songti SC", SimSun, serif',
      "heading-weight": "400",
      "heading-1-size": "3em",
      "heading-2-size": "1.85em",
      "heading-3-size": "1.4em",
    },
    light:
      "#fefefe #333333 #5d6266 #dedede #f2f3f4 #e8eff3 #f6f6f6 #236e98 #dceaf4 #292929 var(--mint-accent) #42474b #f1f2f3 #5b6064 #f2c781",
    dark: "#242426 #e7e7e8 #b6b9bc #4c4d51 #303135 #34414a #1e1e20 #9cc8e5 #3c505d #f5f5f6 - #dce2e7 #2e2f33 #bcc1c5 #634820",
    extra:
      '.mint-editor :is(.cm-mint-h1, .cm-mint-h2, .cm-mint-h3),\n.mint-document :is(h1, h2, h3) {\n  text-align: center;\n}\n\n.mint-editor .cm-mint-h2::after,\n.mint-document h2::after {\n  display: block;\n  width: min(100px, 100%);\n  margin: 0.2em auto 0;\n  border-bottom: 1px solid var(--mint-muted);\n  content: "";\n}\n\n.cm-mint-heading-3,\n.mint-document h3 {\n  font-style: italic;\n}',
  },
];

export const builtinThemes: readonly BuiltinTheme[] = specs.map(buildTheme);

export const defaultTheme: BuiltinTheme = builtinThemes[0] as BuiltinTheme;
const latexTheme: BuiltinTheme = builtinThemes.find(
  (t) => t.id === "builtin/latex",
) as BuiltinTheme;

export function findBuiltinTheme(id: string): BuiltinTheme | undefined {
  if (id === "builtin/github") return defaultTheme;
  // Settings saved before the LaTeX theme was renamed still select the same stylesheet.
  if (id === "builtin/typora-latex") return latexTheme;
  return builtinThemes.find((theme) => theme.id === id);
}
