import { expect, it } from "vitest";
import { HostRequestError } from "@serial-workbench/host-client";
import { createTranslator } from "@/i18n/translate";
import { en } from "@/i18n/en";
import { pluginErrorText } from "./plugin-error";

const t = createTranslator(en);

it.each([
  ["INVALID_ARGUMENT", "signatureEncoding", "plugins.market.badSignature"],
  ["INTEGRITY_FAILED", "catalogValidity", "plugins.market.invalidTime"],
  ["INTEGRITY_FAILED", "catalogRollback", "plugins.market.rollback"],
  ["INTEGRITY_FAILED", "archiveMismatch", "plugins.market.wrongPackage"],
  ["INTEGRITY_FAILED", "packageMismatch", "plugins.market.wrongPackage"],
  ["INTEGRITY_FAILED", "other", "plugins.market.verificationFailed"],
  ["HOST_BUSY", "catalogSignature", "plugins.market.installError"],
] as const)("maps %s / %s only within the market", (code, reason, key) => {
  const error = {
    code,
    message: "private diagnostic",
    retryable: false,
    details: { component: "marketplace", reason },
  };
  expect(
    pluginErrorText(
      new HostRequestError(error),
      "plugins.market.installError",
      t,
    ),
  ).toBe(en[key]);
  expect(pluginErrorText(error, "plugins.installError", t)).toBe(
    en["plugins.installError"],
  );
});

it("does not attribute a stripped or unrelated error to a bad signature", () => {
  for (const details of [
    undefined,
    { component: "other", reason: "catalogSignature" },
  ]) {
    expect(
      pluginErrorText(
        { code: "INTEGRITY_FAILED", details },
        "plugins.market.searchError",
        t,
      ),
    ).toBe(en["plugins.market.verificationFailed"]);
  }
});
