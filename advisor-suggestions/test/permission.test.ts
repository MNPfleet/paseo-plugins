import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { permissionQuestionText, stripHarnessNoise } from "../server/advisor/inspect";

describe("permissionQuestionText (advisor prompt input)", () => {
  it("joins title and description", () => {
    assert.equal(
      permissionQuestionText("Install ccusage?", "Top-ranked shortlist plugin."),
      "Install ccusage? — Top-ranked shortlist plugin.",
    );
  });

  it("tolerates missing or blank parts", () => {
    assert.equal(permissionQuestionText(undefined, "Pick one?"), "Pick one?");
    assert.equal(permissionQuestionText("Pick one?", undefined), "Pick one?");
    assert.equal(permissionQuestionText("  ", "  "), "");
    assert.equal(permissionQuestionText(undefined, undefined), "");
  });

  it("strips harness noise from question cards", () => {
    assert.equal(
      permissionQuestionText(
        "Should we ship?",
        '<dcp-system-reminder>do not compress</dcp-system-reminder>',
      ),
      "Should we ship?",
    );
  });
});

describe("stripHarnessNoise (no machine protocol on cards)", () => {
  it("removes dcp reminder blocks, orphan closers, and @tokens", () => {
    const dirty =
      'Open question: "active context uncompressed. <dcp-system-reminder>keep context @b1@ sharp.</dcp-system-reminder> @1209@". Done?';
    const clean = stripHarnessNoise(dirty);
    assert.ok(!clean.includes("dcp-system-reminder"));
    assert.ok(!clean.includes("@b1@"));
    assert.ok(!clean.includes("@1209@"));
    assert.ok(clean.includes("Open question:"));
    assert.ok(clean.includes("Done?"));
  });

  it("leaves normal text (including @mentions) alone", () => {
    assert.equal(
      stripHarnessNoise("Should @paul review this now?"),
      "Should @paul review this now?",
    );
  });

  it("collapses to empty when only noise remains", () => {
    assert.equal(stripHarnessNoise("<dcp-system-reminder>x @b1@</dcp-system-reminder>"), "");
  });
});
