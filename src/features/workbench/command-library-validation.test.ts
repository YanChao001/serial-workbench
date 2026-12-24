import { expect, it } from "vitest";
import type { CommandDraft } from "@serial-workbench/contracts";
import { commandFieldErrors } from "./command-library-validation";

const group = { id: "g", name: "组".repeat(64) };
const command: CommandDraft = {
  summary: {
    id: "c",
    groupId: group.id,
    name: group.name,
    note: "😀".repeat(256),
  },
  body: "中".repeat(21845) + "x",
  mode: "text",
  encoding: "utf-16le",
};

it("uses the same UTF-8 boundary for group and command names", () => {
  expect(commandFieldErrors(group).name).toBeUndefined();
  expect(commandFieldErrors({ ...group, name: group.name + "x" }).name).toBe(
    "limit",
  );
  expect(commandFieldErrors(command)).toEqual({
    name: undefined,
    body: false,
    note: false,
  });
});

it.each(["", "  ", "\tname", "a\u0085b", "a\u007fb"])(
  "rejects blank and control names as the storage layer does",
  (name) => {
    expect(commandFieldErrors({ ...group, name }).name).toBe("invalid");
    expect(
      commandFieldErrors({ ...command, summary: { ...command.summary, name } })
        .name,
    ).toBe("invalid");
  },
);

it("validates persisted fields independently of transmission encoding", () => {
  expect(
    commandFieldErrors({
      ...command,
      summary: {
        ...command.summary,
        name: group.name + "a",
        note: command.summary.note + "a",
      },
      body: command.body + "a",
    }),
  ).toEqual({ name: "limit", note: true, body: true });
});
