const assert = require("node:assert/strict");
const { test } = require("node:test");
const createTrustedOriginMiddleware = require("../middleware/trustedOrigin");

const trustedOrigin = createTrustedOriginMiddleware(["https://travel.example.test"]);

function invoke(origin) {
  const req = {
    get(name) {
      return name.toLowerCase() === "origin" ? origin : undefined;
    },
  };
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
  let nextCalled = false;
  trustedOrigin(req, res, () => {
    nextCalled = true;
  });
  return { res, nextCalled };
}

test("trusted-origin middleware accepts configured and non-browser origins", () => {
  assert.equal(invoke("https://travel.example.test").nextCalled, true);
  assert.equal(invoke(undefined).nextCalled, true);
});

test("trusted-origin middleware rejects cross-site browser origins", () => {
  const result = invoke("https://attacker.example.test");
  assert.equal(result.nextCalled, false);
  assert.equal(result.res.statusCode, 403);
});
