// Folder plugins read front matter the way writers type it, in either UI language.
import { describe, expect, it } from "vitest";
import { createTranslator } from "../src/i18n/index.ts";
import { sortedBy, tagsOf } from "../src/plugins/folder-properties.ts";
import { columnOf, kanbanColumns, withStatus } from "../src/plugins/kanban-status.ts";
import { timingSignal } from "../src/plugins/timing-diagrams.ts";

describe("tagsOf", () => {
  it.each([
    [
      ["research", " Tokyo ", "research"],
      ["research", "Tokyo"],
    ],
    [
      [2026, "综述"],
      ["2026", "综述"],
    ],
    ["检索, 评测", ["检索", "评测"]],
    ["检索，评测，", ["检索", "评测"]],
    ["single", ["single"]],
    [7, ["7"]],
    [[true, null, { a: 1 }, Number.NaN, ""], []],
    [undefined, []],
  ])("reads %j as %j", (value, tags) => {
    expect(tagsOf(value)).toEqual(tags);
  });
});

describe("sortedBy", () => {
  const rows = [
    { name: "a", value: "Draft 10" },
    { name: "b", value: undefined },
    { name: "c", value: "draft 9" },
    { name: "d", value: "" },
    { name: "e", value: "Draft 10" },
    { name: "f", value: 3 },
    { name: "g", value: 20 },
  ];
  const names = (descending: boolean) =>
    sortedBy(rows, (row) => row.value, descending).map((row) => row.name);

  it("orders text naturally, keeps ties in place and empty values last", () => {
    expect(names(false)).toEqual(["f", "g", "c", "a", "e", "b", "d"]);
  });

  it("reverses only the values that are there", () => {
    expect(names(true)).toEqual(["a", "e", "c", "g", "f", "b", "d"]);
  });

  it("compares numbers by value", () => {
    expect(sortedBy([10, 9, 100], (n) => n, false)).toEqual([9, 10, 100]);
  });
});

describe("kanbanColumns", () => {
  const zh = createTranslator("zh-CN");
  const en = createTranslator("en");

  it("gathers a status into its default column whatever the UI language", () => {
    const columns = kanbanColumns(["Done", "已完成", "进行中", "In review", ""], zh);
    expect(columns.map((c) => c.label)).toEqual([
      "待办",
      "进行中",
      "已完成",
      "In review",
      "无状态",
    ]);
    for (const status of ["Done", "done", " DONE ", "已完成"])
      expect(columnOf(columns, status)?.label).toBe("已完成");
    expect(columnOf(columns, "in progress")?.label).toBe("进行中");
    expect(columnOf(columns, "In review")?.label).toBe("In review");
    expect(columnOf(columns, "")?.status).toBe("");
  });

  it("moves a card in with the spelling the folder already uses", () => {
    const columns = kanbanColumns(["Done", "Done", "已完成", "进行中"], zh);
    expect(columns.map((c) => c.status)).toEqual(["待办", "进行中", "Done"]);
    expect(kanbanColumns(["已完成"], en).map((c) => c.status)).toEqual([
      "To do",
      "In progress",
      "已完成",
    ]);
  });

  it("writes the current language's label in a folder without one", () => {
    expect(kanbanColumns([], en).map((c) => c.status)).toEqual(["To do", "In progress", "Done"]);
    expect(kanbanColumns(["draft"], zh).map((c) => c.status)).toEqual([
      "待办",
      "进行中",
      "已完成",
      "draft",
    ]);
  });

  it("keeps the folder's spelling through a status edit", () => {
    const status = kanbanColumns(["Done"], zh)[2]?.status ?? "";
    expect(withStatus("---\nstatus: 进行中\n---\n", status)).toBe("---\nstatus: Done\n---\n");
  });
});

describe("timingSignal", () => {
  it.each([
    ["CLK: 0101", { name: "CLK", bits: "0101" }],
    ["CLK：0101", { name: "CLK", bits: "0101" }],
    [" 时钟 ： 0011 ", { name: "时钟", bits: "0011" }],
    ["CLK 0101", null],
    ["CLK: 01a1", null],
    [": 0101", null],
  ])("reads %j", (line, signal) => {
    expect(timingSignal(line)).toEqual(signal);
  });
});
