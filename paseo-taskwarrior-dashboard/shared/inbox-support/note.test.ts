import test from "node:test";
import assert from "node:assert/strict";
import { isEmptyNote } from "./note.ts";

test("whitespace title+body is empty", () => {
  assert.equal(isEmptyNote("  ", " \n "), true);
});

test("body text is not empty", () => {
  assert.equal(isEmptyNote(null, "x"), false);
});

test("title text is not empty", () => {
  assert.equal(isEmptyNote("t", ""), false);
});
