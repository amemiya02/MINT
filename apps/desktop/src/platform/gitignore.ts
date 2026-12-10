/**
 * A small `.gitignore` matcher for the in-memory platform, so it lists folder
 * files the way the Rust backend (the `ignore` crate) does. It covers the
 * common syntax: `#` comments, `!` negation, a trailing `/` for directories,
 * a leading or inner `/` to anchor a pattern to its `.gitignore`, and the
 * `*`, `?` and `**` wildcards.
 */

export interface IgnoreFile {
  /** Directory of the `.gitignore`, relative to the folder (`""` for the folder itself). */
  readonly dir: string;
  readonly text: string;
}

interface Rule {
  readonly dir: string;
  readonly negate: boolean;
  readonly directoryOnly: boolean;
  readonly regex: RegExp;
}

export interface IgnoreRules {
  /** Whether a file, given relative to the folder with `/` separators, is ignored. */
  isIgnored(relativePath: string): boolean;
}

export function createIgnoreRules(files: readonly IgnoreFile[]): IgnoreRules {
  // Shallower files first, so rules of deeper ones take precedence (the last match wins).
  const ordered = [...files].sort((a, b) => depth(a.dir) - depth(b.dir));
  const rules = ordered.flatMap((file) => parse(file));

  function matches(path: string, isDirectory: boolean): boolean {
    let ignored = false;
    for (const rule of rules) {
      if (rule.dir !== "" && !path.startsWith(`${rule.dir}/`)) continue;
      if (rule.directoryOnly && !isDirectory) continue;
      const relative = rule.dir === "" ? path : path.slice(rule.dir.length + 1);
      if (rule.regex.test(relative)) ignored = !rule.negate;
    }
    return ignored;
  }

  return {
    isIgnored(relativePath) {
      const segments = relativePath.split("/");
      // Nothing inside an ignored directory can be re-included.
      for (let i = 1; i < segments.length; i++) {
        if (matches(segments.slice(0, i).join("/"), true)) return true;
      }
      return matches(relativePath, false);
    },
  };
}

function depth(dir: string): number {
  return dir === "" ? 0 : dir.split("/").length;
}

function trimTrailingSpaces(raw: string): string {
  let end = raw.length;
  while (end > 0 && (raw.charCodeAt(end - 1) === 32 || raw.charCodeAt(end - 1) === 9)) {
    // A space preceded by an odd number of backslashes is escaped and kept.
    let slashes = 0;
    while (end - 1 - slashes > 0 && raw.charCodeAt(end - 2 - slashes) === 92) slashes++;
    if ((slashes & 1) === 1) break;
    end--;
  }
  return raw.slice(0, end);
}

function parse({ dir, text }: IgnoreFile): Rule[] {
  const rules: Rule[] = [];
  for (const raw of text.split(/\r?\n/)) {
    let pattern = trimTrailingSpaces(raw);
    if (pattern === "" || pattern.startsWith("#")) continue;
    const negate = pattern.startsWith("!");
    if (negate) pattern = pattern.slice(1);
    const directoryOnly = pattern.endsWith("/");
    if (directoryOnly) pattern = pattern.slice(0, -1);
    const anchored = pattern.includes("/");
    if (pattern.startsWith("/")) pattern = pattern.slice(1);
    if (pattern === "") continue;
    const body = globToRegex(pattern);
    rules.push({
      dir,
      negate,
      directoryOnly,
      regex: new RegExp(anchored ? `^${body}$` : `^(?:.*/)?${body}$`),
    });
  }
  return rules;
}

function globToRegex(glob: string): string {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob.charAt(i);
    if (c === "*" && glob.charAt(i + 1) === "*") {
      const slash = glob.charAt(i + 2) === "/";
      out += slash ? "(?:.*/)?" : ".*";
      i += slash ? 2 : 1;
    } else if (c === "*") {
      out += "[^/]*";
    } else if (c === "?") {
      out += "[^/]";
    } else if (c === "[") {
      const close = findClosingBracket(glob, i + 1);
      if (close > i + 1) {
        let content = glob.slice(i + 1, close);
        const negated = content.startsWith("!") || content.startsWith("^");
        if (negated) content = content.slice(1);
        // Never allow character classes to match `/`.
        out += negated
          ? `(?!/)[${"^"}${content.replaceAll("/", "")}]`
          : `[${content.replaceAll("/", "")}]`;
        i = close;
      } else {
        out += escapeChar(c);
      }
    } else if (c === "\\" && i + 1 < glob.length) {
      i++;
      out += escapeChar(glob.charAt(i));
    } else {
      out += escapeChar(c);
    }
  }
  return out;
}

function findClosingBracket(glob: string, from: number): number {
  let i = from;
  if (glob.charAt(i) === "!" || glob.charAt(i) === "^") i++;
  if (glob.charAt(i) === "]") i++;
  for (; i < glob.length; i++) {
    if (glob.charAt(i) === "\\") i++;
    else if (glob.charAt(i) === "]") return i;
  }
  return -1;
}

function escapeChar(c: string): string {
  return c.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}
