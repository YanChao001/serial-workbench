import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group";

describe("ToggleGroup", () => {
  afterEach(cleanup);

  it("重复按键和组字不切换选项，保留独立激活和方向键", () => {
    const keys: string[] = [];
    render(
      <ToggleGroup
        type="single"
        aria-label="Mode"
        defaultValue="one"
        onKeyDownCapture={(event) => keys.push(event.key)}
      >
        <ToggleGroupItem value="one">Text</ToggleGroupItem>
        <ToggleGroupItem value="two">HEX</ToggleGroupItem>
      </ToggleGroup>,
    );
    const hex = screen.getByRole("radio", { name: "HEX" });
    hex.focus();
    for (const key of ["Enter", " "]) {
      for (const flags of [
        { repeat: true },
        { isComposing: true },
        { keyCode: 229 },
      ]) {
        expect(fireEvent.keyDown(hex, { key, ...flags })).toBe(false);
      }
      expect(fireEvent.keyDown(hex, { key })).toBe(true);
    }
    fireEvent.keyDown(hex, { key: "ArrowLeft", repeat: true });
    expect(keys).toEqual(["Enter", " ", "ArrowLeft"]);
    expect(hex).not.toBeChecked();
    fireEvent.click(hex);
    expect(hex).toBeChecked();
  });

  it("垂直组按上下方向键移动焦点", async () => {
    render(
      <ToggleGroup type="single" orientation="vertical" aria-label="Layout">
        <ToggleGroupItem value="one">One</ToggleGroupItem>
        <ToggleGroupItem value="two">Two</ToggleGroupItem>
      </ToggleGroup>,
    );
    const first = screen.getByRole("radio", { name: "One" });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    await waitFor(() =>
      expect(screen.getByRole("radio", { name: "Two" })).toHaveFocus(),
    );
  });
});
