const assert = require("node:assert/strict");
const { test } = require("node:test");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = "test-jwt-secret-for-auth-middleware";
const auth = require("../middleware/auth");

function invokeAuth(cookieToken) {
  const req = { cookies: cookieToken ? { token: cookieToken } : {} };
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
  auth(req, res, () => {
    nextCalled = true;
  });
  return { req, res, nextCalled };
}

test("authentication rejects missing and invalid JWT cookies", () => {
  const missing = invokeAuth();
  assert.equal(missing.res.statusCode, 401);
  assert.equal(missing.nextCalled, false);

  const invalid = invokeAuth("not-a-valid-token");
  assert.equal(invalid.res.statusCode, 401);
  assert.equal(invalid.nextCalled, false);
});

test("authentication exposes only a correctly signed user identity", () => {
  const token = jwt.sign({ id: 17 }, process.env.JWT_SECRET, { expiresIn: "1m" });
  const result = invokeAuth(token);
  assert.equal(result.nextCalled, true);
  assert.equal(result.req.user.id, 17);
});
