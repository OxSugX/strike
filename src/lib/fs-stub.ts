// Browser stub for Node's `fs`.
// @anchor-lang/core references `fs` in a code path that only runs when the
// ANCHOR_WALLET env var is set (server-side keypair loading). That path never
// runs in the browser, so stubbing it is safe — but if it is ever hit, fail
// loudly instead of silently returning garbage.
export function readFileSync(): never {
  throw new Error("fs.readFileSync is not available in the browser");
}

const fsStub = { readFileSync };
export default fsStub;
