import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { validateActionSpec } from "../../../packages/contracts/src/generated/validators.mjs";
import manifest from "../../../packages/plugin-sdk/examples/reference-framing/manifest.json";
import {
  framingAction,
  framingActionsFor,
  useFramingScanner,
} from "./framing-action";

function scanner() {
  const reference: unknown = manifest.contributes.parsers[0];
  if (!validateActionSpec(reference)) throw new Error("Invalid SDK scanner");
  return reference;
}
const reference = scanner();
const sdk = { ...reference, actionId: "lab.demo.frames.scan" };

it("limits custom frame scans to the SDK input, output, target and read permission", () => {
  expect(
    framingActionsFor([
      { ...sdk, actionId: "other.parser" },
      { ...sdk, inputSchema: {} },
      { ...sdk, outputSchema: {} },
      { ...sdk, kind: "query" },
      { ...sdk, targetKinds: ["host"] },
      { ...sdk, permissions: ["content.read", "session.write"] },
      sdk,
      reference,
    ]),
  ).toEqual([sdk.actionId, framingAction]);
});

it("requires explicit custom selection and forgets it after removal or a new reader", () => {
  const { result, rerender } = renderHook(
    ({ catalog, owner }) => useFramingScanner(catalog, owner),
    { initialProps: { catalog: [sdk], owner: "a" } },
  );
  expect(result.current.id).toBe("");
  act(() => result.current.select(sdk.actionId));
  expect(result.current.id).toBe(sdk.actionId);
  rerender({ catalog: [reference], owner: "a" });
  expect(result.current.id).toBe("");
  rerender({ catalog: [reference, sdk], owner: "a" });
  expect(result.current.id).toBe("");
  act(() => result.current.select(sdk.actionId));
  rerender({ catalog: [sdk, reference], owner: "b" });
  expect(result.current.id).toBe(framingAction);
});
