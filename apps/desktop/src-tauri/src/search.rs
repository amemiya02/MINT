//! Global search: find text in every document of a folder, skipping the files
//! `.gitignore` ignores (see [`crate::walk`]). Matching runs line by line with
//! ripgrep's `grep` crates; results are reported one file at a time so the
//! shell can show them while the search is still running.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Mutex;

use grep_matcher::{LineTerminator, Matcher};
use grep_regex::{RegexMatcher, RegexMatcherBuilder};
use grep_searcher::sinks::UTF8;
use grep_searcher::{BinaryDetection, Searcher, SearcherBuilder};
use ignore::WalkState;
use serde::{Deserialize, Serialize};

use crate::walk;

/// What to search for.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchQuery {
    pub pattern: String,
    #[serde(default)]
    pub case_sensitive: bool,
    /// Only matches that are whole words (not preceded or followed by a word character).
    #[serde(default)]
    pub whole_word: bool,
    /// `pattern` is a regular expression (Rust `regex` syntax); otherwise it is literal text.
    #[serde(default)]
    pub regexp: bool,
}

/// The matching lines of one document.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileMatches {
    pub path: PathBuf,
    pub name_matches: bool,
    pub lines: Vec<LineMatch>,
}

/// One line with at least one match.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LineMatch {
    /// 1-based line number.
    pub line: u64,
    /// The line without its line ending (a leading byte order mark on line 1 is kept),
    /// or the part around the first match if the line is very long, such as one with
    /// an embedded image.
    pub text: String,
    /// Where such a part starts in the line, as a UTF-16 offset.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub offset: Option<u32>,
    /// Where the matches are in `text`, as `[start, end)` UTF-16 offsets (what the editor uses).
    pub ranges: Vec<[u32; 2]>,
}

/// How a search ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchSummary {
    /// The search stopped after [`MAX_LINES`] matching lines.
    pub truncated: bool,
}

/// A search stops after this many matching lines; refining the query finds the rest.
pub const MAX_LINES: usize = 10_000;

/// Lines of more bytes than this, which no paragraph reaches, are cut to
/// [`BEFORE`] bytes before the first match and [`AFTER`] bytes from its start.
const LONG_LINE: usize = 12_000;
const BEFORE: usize = 200;
const AFTER: usize = 800;

/// A compiled query, ready to run over folders.
#[derive(Clone)]
pub struct Search {
    matcher: RegexMatcher,
}

impl Search {
    /// Compile `query`. Fails with a readable message when the regular expression is invalid.
    pub fn new(query: &SearchQuery) -> Result<Self, String> {
        let matcher = RegexMatcherBuilder::new()
            .case_insensitive(!query.case_sensitive)
            .word(query.whole_word)
            .fixed_strings(!query.regexp)
            .crlf(true)
            .build(&query.pattern)
            .map_err(|e| e.to_string())?;
        Ok(Self { matcher })
    }

    /// Search every file under `root` (see [`walk::builder`]) with one of
    /// `extensions` (any file when empty), several at a time. `on_file` receives
    /// each file that has matches as soon as it is searched, in no particular
    /// order. Setting `cancelled` stops the search, and nothing is reported after
    /// that. Unreadable files and files that are not UTF-8 text are skipped.
    pub fn run(
        &self,
        root: &Path,
        extensions: &[String],
        cancelled: &AtomicBool,
        on_file: impl FnMut(FileMatches) + Send,
    ) -> SearchSummary {
        let on_file = Mutex::new(on_file);
        let left = AtomicUsize::new(MAX_LINES);
        let truncated = AtomicBool::new(false);
        walk::builder(root).build_parallel().run(|| {
            // Threads that share a matcher wait for each other.
            let search = self.clone();
            let mut searcher = SearcherBuilder::new()
                .line_number(true)
                .line_terminator(LineTerminator::crlf())
                // Keep a BOM in line 1 so offsets agree with the editor's text.
                .bom_sniffing(false)
                .binary_detection(BinaryDetection::quit(b'\0'))
                .build();
            let (on_file, left, truncated) = (&on_file, &left, &truncated);
            Box::new(move |entry| {
                if cancelled.load(Ordering::Relaxed) {
                    return WalkState::Quit;
                }
                let Some(path) = walk::file(entry, extensions) else {
                    return WalkState::Continue;
                };
                let name_matches = path
                    .file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| search.matches_label(name));
                // Keep finding file names even after reaching the matching-line limit.
                let mut lines = Vec::new();
                if !truncated.load(Ordering::Relaxed) {
                    let limit = left.load(Ordering::Relaxed);
                    let more;
                    (lines, more) = search.search_file(&mut searcher, &path, limit, cancelled);
                    // Other threads may have found some meanwhile.
                    let limit = left
                        .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |left| {
                            Some(left.saturating_sub(lines.len()))
                        })
                        .unwrap_or_default();
                    if more || lines.len() > limit {
                        truncated.store(true, Ordering::Relaxed);
                        lines.truncate(limit);
                    }
                }
                if name_matches || !lines.is_empty() {
                    let mut on_file = crate::lock(on_file);
                    if cancelled.load(Ordering::Relaxed) {
                        return WalkState::Quit;
                    }
                    on_file(FileMatches {
                        path,
                        name_matches,
                        lines,
                    });
                }
                WalkState::Continue
            })
        });
        SearchSummary {
            truncated: truncated.into_inner(),
        }
    }

    fn search_file(
        &self,
        searcher: &mut Searcher,
        path: &Path,
        limit: usize,
        cancelled: &AtomicBool,
    ) -> (Vec<LineMatch>, bool) {
        let mut lines = Vec::new();
        let mut more = false;
        let sink = UTF8(|line, text| {
            if let Some(found) = self.line_match(line, text.trim_end_matches(['\n', '\r'])) {
                if lines.len() >= limit {
                    more = true;
                    return Ok(false);
                }
                lines.push(found);
            }
            Ok(!cancelled.load(Ordering::Relaxed))
        });
        if searcher.search_path(&self.matcher, path, sink).is_err() {
            // Not UTF-8 or unreadable: a document MINT cannot open anyway.
            return (Vec::new(), false);
        }
        (lines, more)
    }

    /// File names and rendered headings follow the same rules as line hits.
    pub fn matches_label(&self, text: &str) -> bool {
        let mut found = false;
        let _ = self.matcher.find_iter(text.as_bytes(), |m| {
            found = !m.is_empty();
            !found
        });
        found
    }

    /// What to report of a line, or `None` if every match in it is empty.
    fn line_match(&self, line: u64, text: &str) -> Option<LineMatch> {
        let mut matches = Vec::new();
        let _ = self.matcher.find_iter(text.as_bytes(), |m| {
            if !m.is_empty() {
                matches.push(m);
            }
            true
        });
        let first = matches.first()?.start();
        let (from, to) = if text.len() > LONG_LINE {
            (
                char_boundary(text, first.saturating_sub(BEFORE)),
                char_boundary(text, first + AFTER),
            )
        } else {
            (0, text.len())
        };
        let mut ranges = Vec::new();
        let (mut byte, mut utf16) = (from, 0);
        for found in matches.iter().take_while(|found| found.start() < to) {
            let end = found.end().min(to);
            let start = utf16 + utf16_len(&text[byte..found.start()]);
            utf16 = start + utf16_len(&text[found.start()..end]);
            byte = end;
            ranges.push([start, utf16]);
        }
        Some(LineMatch {
            line,
            text: text[from..to].to_owned(),
            offset: (to - from < text.len()).then(|| utf16_len(&text[..from])),
            ranges,
        })
    }
}

/// The start of the character at `index`, or the end of `text`.
fn char_boundary(text: &str, index: usize) -> usize {
    (0..=index.min(text.len()))
        .rev()
        .find(|index| text.is_char_boundary(*index))
        .unwrap_or_default()
}

fn utf16_len(text: &str) -> u32 {
    if text.is_ascii() {
        text.len() as u32
    } else {
        text.encode_utf16().count() as u32
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn write(root: &Path, relative: &str, text: &str) {
        let path = root.join(relative);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn query(pattern: &str) -> SearchQuery {
        SearchQuery {
            pattern: pattern.to_string(),
            case_sensitive: false,
            whole_word: false,
            regexp: false,
        }
    }

    /// Run a search over markdown documents; returns `(relative path, line, ranges)` per matching line.
    fn search(root: &Path, query: &SearchQuery) -> Vec<(String, u64, Vec<[u32; 2]>)> {
        let mut out = Vec::new();
        let extensions = vec!["md".to_string()];
        Search::new(query)
            .unwrap()
            .run(root, &extensions, &AtomicBool::new(false), |file| {
                let name = file
                    .path
                    .strip_prefix(root)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/");
                for l in file.lines {
                    out.push((name.clone(), l.line, l.ranges));
                }
            });
        out.sort();
        out
    }

    #[test]
    fn finds_text_in_every_document_with_line_numbers_and_ranges() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "b.md", "nothing\nthe Cat and the cat\n");
        write(dir.path(), "a/deep.md", "cat\n");
        write(dir.path(), "photo.png", "cat");

        assert_eq!(
            search(dir.path(), &query("cat")),
            vec![
                ("a/deep.md".to_string(), 1, vec![[0, 3]]),
                ("b.md".to_string(), 2, vec![[4, 7], [16, 19]]),
            ]
        );
    }

    #[test]
    fn skips_files_ignored_by_gitignore_and_hidden_files() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), ".gitignore", "build/\n");
        write(dir.path(), "build/out.md", "needle\n");
        write(dir.path(), ".hidden/x.md", "needle\n");
        write(dir.path(), "kept.md", "needle\n");

        let files: Vec<String> = search(dir.path(), &query("needle"))
            .into_iter()
            .map(|(f, _, _)| f)
            .collect();
        assert_eq!(files, vec!["kept.md"]);
    }

    #[test]
    fn case_sensitive_whole_word_and_regexp() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "a.md", "Cat concat cat\n");

        let case = SearchQuery {
            case_sensitive: true,
            ..query("cat")
        };
        assert_eq!(search(dir.path(), &case)[0].2, vec![[7, 10], [11, 14]]);

        let word = SearchQuery {
            whole_word: true,
            ..query("cat")
        };
        assert_eq!(search(dir.path(), &word)[0].2, vec![[0, 3], [11, 14]]);

        let regexp = SearchQuery {
            regexp: true,
            ..query("c[a-z]{2}c")
        };
        assert_eq!(search(dir.path(), &regexp)[0].2, vec![[4, 8]]);
    }

    #[test]
    fn literal_text_is_not_a_regular_expression() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "a.md", "a.b axb (x)\n");
        assert_eq!(search(dir.path(), &query("a.b"))[0].2, vec![[0, 3]]);
        assert_eq!(search(dir.path(), &query("(x)"))[0].2, vec![[8, 11]]);
    }

    #[test]
    fn an_invalid_regular_expression_is_an_error() {
        let invalid = SearchQuery {
            regexp: true,
            ..query("(")
        };
        assert!(Search::new(&invalid).is_err());
    }

    #[test]
    fn ranges_are_utf16_offsets_and_keep_a_bom_and_drop_line_endings() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "a.md", "\u{feff}😀 中文 x\r\nx\r\n");

        let mut lines = Vec::new();
        Search::new(&query("x"))
            .unwrap()
            .run(dir.path(), &[], &AtomicBool::new(false), |f| {
                lines.extend(f.lines)
            });
        assert_eq!(
            lines,
            vec![
                LineMatch {
                    line: 1,
                    text: "\u{feff}😀 中文 x".to_string(),
                    offset: None,
                    // BOM (1) + emoji (2) + space + 2 CJK + space = 7
                    ranges: vec![[7, 8]],
                },
                LineMatch {
                    line: 2,
                    text: "x".to_string(),
                    offset: None,
                    ranges: vec![[0, 1]],
                },
            ]
        );
    }

    #[test]
    fn stops_when_cancelled() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "a.md", "x\n");
        write(dir.path(), "b.md", "x\n");
        let cancelled = AtomicBool::new(false);
        let mut files = 0;
        Search::new(&query("x"))
            .unwrap()
            .run(dir.path(), &[], &cancelled, |_| {
                files += 1;
                cancelled.store(true, Ordering::Relaxed);
            });
        assert_eq!(files, 1);
    }

    #[test]
    fn a_cancelled_search_does_not_look_at_any_file() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "x.md", "x\n");

        Search::new(&query("x"))
            .unwrap()
            .run(dir.path(), &[], &AtomicBool::new(true), |file| {
                panic!("{file:?}")
            });
    }

    #[test]
    fn stops_after_the_line_limit() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "a.md", &"x\n".repeat(MAX_LINES - 1));
        write(dir.path(), "b.md", "x\nx\nx\n");
        write(dir.path(), "c.md", "x\n");
        let mut lines = 0;
        let summary =
            Search::new(&query("x"))
                .unwrap()
                .run(dir.path(), &[], &AtomicBool::new(false), |f| {
                    lines += f.lines.len()
                });
        assert_eq!(lines, MAX_LINES);
        assert!(summary.truncated);
    }

    #[test]
    fn exact_line_limit_is_not_truncated() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "a.md", &"x\n".repeat(MAX_LINES));
        write(dir.path(), "b.md", "nothing\n");
        let mut lines = 0;
        let summary =
            Search::new(&query("x"))
                .unwrap()
                .run(dir.path(), &[], &AtomicBool::new(false), |f| {
                    lines += f.lines.len()
                });
        assert_eq!(lines, MAX_LINES);
        assert!(!summary.truncated);
    }

    #[test]
    fn crlf_end_anchor_matches_before_carriage_return() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "a.md", "hello\r\nworld\n");
        let regexp = SearchQuery {
            regexp: true,
            ..query("hello$")
        };
        let hits = search(dir.path(), &regexp);
        assert_eq!(hits, vec![("a.md".to_string(), 1, vec![[0, 5]])]);
    }

    #[test]
    fn a_huge_line_is_reported_as_the_text_around_its_match() {
        let dir = tempfile::tempdir().unwrap();
        let image = "中".repeat(100_000);
        write(dir.path(), "a.md", &format!("{image} needle {image}\n"));

        let mut lines = Vec::new();
        Search::new(&query("needle"))
            .unwrap()
            .run(dir.path(), &[], &AtomicBool::new(false), |f| {
                lines.extend(f.lines)
            });

        let [line] = &lines[..] else {
            panic!("{}", lines.len())
        };
        let [[start, end]] = line.ranges[..] else {
            panic!("{:?}", line.ranges)
        };
        let text: Vec<u16> = line.text.encode_utf16().collect();
        assert!(text.len() < 1_000, "{} characters sent", text.len());
        assert_eq!(
            String::from_utf16(&text[start as usize..end as usize]).unwrap(),
            "needle"
        );
        // The image, a space, then the match.
        assert_eq!(line.offset.unwrap() + start, 100_001);
    }
}
