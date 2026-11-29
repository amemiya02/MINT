// @vitest-environment jsdom
// The LaTeX export keeps a draft's structure: tables, links and the author's own heading numbers.
import { defaultDialect } from "@mint/markdown";
import { describe, expect, it } from "vitest";
import { encodeLatex } from "../src/plugins/latex.ts";

function latex(text: string) {
  return encodeLatex({ title: "Draft", text, dialect: defaultDialect, language: "en" });
}

describe("encodeLatex", () => {
  it("renders a table as a tabular with its header ruled off", () => {
    const source = latex(
      "| Name | Share_% |\n|---|--:|\n| A & B | **50%** |\n| [1] Smith | |\n| x |\n",
    );
    expect(source).toContain(
      [
        "\\begin{center}",
        "\\begin{tabular}{lr}",
        "\\hline",
        "Name & Share\\_\\% \\\\",
        "\\hline",
        "A \\& B & \\textbf{50\\%} \\\\",
        "{}[1] Smith &  \\\\",
        "x &  \\\\",
        "\\hline",
        "\\end{tabular}",
        "\\end{center}",
      ].join("\n"),
    );
  });

  it("keeps a line break inside a table cell from ending the row", () => {
    expect(latex("| A |\n|---|\n| one<br>two |\n")).toContain("one two \\\\");
  });

  it("links with \\href and loads hyperref only when the draft has a link", () => {
    const source = latex(
      "See [the *data*](https://example.com/a_b?x=1&y=2#part~3) and [notes](notes/a.md).\n",
    );
    expect(source).toContain(
      "\\href{https://example.com/a_b?x=1\\&y=2\\#part\\~3}{the \\emph{data}} and notes.",
    );
    expect(source).toContain("\\usepackage[hidelinks,bookmarks=false]{hyperref}");
    expect(latex("No links here.\n")).not.toContain("hyperref");
  });

  it("percent-encodes URL characters TeX would misread", () => {
    expect(latex("<a href='https://example.com/{a}\\b c'>x</a>\n")).toContain(
      "\\href{https://example.com/\\%7Ba\\%7D\\%5Cb\\%20c}{x}",
    );
  });

  it.each([
    ["# 1. 研究背景", "\\section*{1. 研究背景}"],
    ["## 1.2 Scope", "\\subsection*{1.2 Scope}"],
    ["## 3 Results", "\\subsection*{3 Results}"],
    ["### 一、引言", "\\subsubsection*{一、引言}"],
    ["## （二）方法", "\\subsection*{（二）方法}"],
    ["# 第三章 讨论", "\\section*{第三章 讨论}"],
    ["# IV. Discussion", "\\section*{IV. Discussion}"],
    ["# Results", "\\section{Results}"],
    ["# 2026 年度报告", "\\section{2026 年度报告}"],
    ["# 3D printing", "\\section{3D printing}"],
  ])("numbers %j only when the author has not", (heading, expected) => {
    expect(latex(`${heading}\n`)).toContain(expected);
  });

  it("keeps a list item that opens with a bracket out of \\item's optional label", () => {
    expect(latex("- [1] Smith, 2024\n")).toContain("\\item {}[1] Smith, 2024");
  });
});
