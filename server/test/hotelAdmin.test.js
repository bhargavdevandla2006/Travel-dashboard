const assert = require("node:assert/strict");
const { test } = require("node:test");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = "test-jwt-secret-for-hotel-admin-middleware";
const auth = require("../middleware/auth");
const createHotelAdminMiddleware = require("../middleware/hotelAdmin");

function createToken(id) {
    return jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: "1m" });
}

async function invoke({ id = 3, token = createToken(id), configuredEmails, user }) {
    const req = { cookies: token ? { token } : {} };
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
    let databaseCalls = 0;
    let middlewarePromise = Promise.resolve();
    const requireHotelAdmin = createHotelAdminMiddleware({
        get: async (sql, params) => {
            databaseCalls += 1;
            assert.equal(sql, "SELECT email FROM users WHERE id = ?");
            assert.deepEqual(params, [id]);
            return user;
        },
        getAdminEmails: () => configuredEmails,
    });

    auth(req, res, () => {
        middlewarePromise = requireHotelAdmin(req, res, () => {
            nextCalled = true;
        });
    });
    await middlewarePromise;

    return { res, nextCalled, databaseCalls };
}

test("hotel admin middleware authorizes an allowlisted authenticated account", async () => {
    const result = await invoke({
        configuredEmails: "bhargavdevandla@gmail.com",
        user: { email: "bhargavdevandla@gmail.com" },
    });

    assert.equal(result.nextCalled, true);
    assert.equal(result.res.statusCode, 200);
    assert.equal(result.databaseCalls, 1);
});

test("hotel admin middleware rejects an authenticated non-admin account", async () => {
    const result = await invoke({
        configuredEmails: "bhargavdevandla@gmail.com",
        user: { email: "other@example.test" },
    });

    assert.equal(result.nextCalled, false);
    assert.equal(result.res.statusCode, 403);
    assert.equal(result.databaseCalls, 1);
});

test("hotel admin endpoint authentication rejects unauthenticated requests first", async () => {
    const result = await invoke({
        token: null,
        configuredEmails: "bhargavdevandla@gmail.com",
        user: { email: "bhargavdevandla@gmail.com" },
    });

    assert.equal(result.nextCalled, false);
    assert.equal(result.res.statusCode, 401);
    assert.equal(result.databaseCalls, 0);
});

test("hotel admin middleware reports missing administrator configuration", async () => {
    const result = await invoke({
        configuredEmails: " ,  ",
        user: { email: "bhargavdevandla@gmail.com" },
    });

    assert.equal(result.nextCalled, false);
    assert.equal(result.res.statusCode, 503);
    assert.equal(result.databaseCalls, 0);
});

test("hotel admin middleware matches emails case-insensitively and ignores surrounding whitespace", async () => {
    const result = await invoke({
        configuredEmails: "  BHARGAVDEVANDLA@GMAIL.COM ",
        user: { email: "  BhargavDevandla@gmail.com  " },
    });

    assert.equal(result.nextCalled, true);
    assert.equal(result.res.statusCode, 200);
    assert.equal(result.databaseCalls, 1);
});
