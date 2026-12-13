import assert from "node:assert/strict";
import { ArfError } from "../../server/errors";

/** Assert that a promise rejects with a specific stable plugin error code. */
export async function expectArfError(promise: Promise<unknown>, code: string): Promise<void> {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof ArfError, `expected ArfError, got ${String(error)}`);
    assert.equal(error.code, code);
    return true;
  });
}

/** Assert that a synchronous call throws a specific stable plugin error code. */
export function expectArfErrorSync(fn: () => unknown, code: string): void {
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof ArfError, `expected ArfError, got ${String(error)}`);
    assert.equal(error.code, code);
    return true;
  });
}
