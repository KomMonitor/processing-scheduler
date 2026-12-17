const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const accessToken = "fixture-access-token";

function fixtureEnvironment(url) {
    return {
        KEYCLOAK_ENABLED: "true",
        KEYCLOAK_AUTH_SERVER_URL: url + "/",
        KEYCLOAK_REALM: "fixture",
        KEYCLOAK_RESOURCE: "fixture-client",
        KEYCLOAK_ADMIN_RIGHTS_USER_NAME: "fixture-user",
        KEYCLOAK_ADMIN_RIGHTS_USER_PASSWORD: "fixture-password",
        KOMMONITOR_ADMIN_ROLENAME: "fixture-role",
        KOMMONITOR_DATA_MANAGEMENT_URL: url,
        KOMMONITOR_PROCESSING_ENGINE_URL: url,
        CRON_PATTERN_FOR_SCHEDULING: "* * * * * *",
        DISABLE_LOGS: "false",
        TRIGGER_COMPUTATION_OF_PAST_TIMESTAMPS_OVERWRITING_EXISTING_VALUES: "false",
        NUMBER_OF_DAYS_FOR_OVERWRITING_EXISTING_VALUES: "0",
        USE_LATEST_POSSIBLE_BASE_INDICATOR_DATE_INSTEAD_OF_COMMON_DATE: "false",
    };
}

async function startServer(state) {
    const server = http.createServer(async (req, res) => {
        req.resume();
        res.setHeader("content-type", "application/json");
        if (req.url === "/realms/fixture/protocol/openid-connect/token") {
            return res.end(JSON.stringify({ access_token: accessToken }));
        }
        state.requests.push(req.url);
        if (state.hold) {
            await state.hold;
        }
        if (state.fail) {
            res.statusCode = 500;
            return res.end(JSON.stringify({ message: "fixture failure" }));
        }
        res.end(JSON.stringify([]));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    return { server, url: "http://127.0.0.1:" + server.address().port };
}

function sleep(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitFor(condition, timeout) {
    const end = Date.now() + timeout;
    while (!condition() && Date.now() < end) {
        await sleep(20);
    }
}

test("requiring the module schedules no cron task", () => {
    const child = spawnSync(
        process.execPath,
        [
            "-e",
            `
            const cron = require("node-cron");
            let scheduled = 0;
            cron.schedule = () => {
                scheduled++;
                return { stop() {} };
            };
            const scheduler = require("./index");
            if (scheduled !== 0) {
                process.exit(2);
            }
            if (typeof scheduler.runOnce !== "function" || typeof scheduler.start !== "function") {
                process.exit(3);
            }
            `,
        ],
        {
            cwd: root,
            env: Object.assign({}, process.env, fixtureEnvironment("http://127.0.0.1:9")),
            timeout: 5000,
            encoding: "utf8",
        },
    );
    assert.equal(child.status, 0, "require must not schedule work and must expose runOnce and start");
});

test("a failed scheduled run logs a fixed summary without request details and keeps the scheduler running",
    { timeout: 15000 }, async (t) => {
        const state = { requests: [], fail: true };
        const { server, url } = await startServer(state);
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), "scheduler-start-"));
        const child = spawn(process.execPath, [path.join(root, "index.js")], {
            cwd: directory,
            env: Object.assign({}, process.env, fixtureEnvironment(url)),
        });
        let output = "";
        child.stdout.on("data", (data) => {
            output += data;
        });
        child.stderr.on("data", (data) => {
            output += data;
        });
        const exited = new Promise((resolve) => child.on("exit", resolve));
        t.after(async () => {
            child.kill();
            await exited;
            await new Promise((resolve) => server.close(resolve));
            fs.rmSync(directory, { recursive: true, force: true });
        });
        await waitFor(() => state.requests.length > 0, 8000);
        assert.ok(state.requests.length > 0, "the scheduled run must reach the data management fixture");
        await waitFor(() => child.exitCode !== null || output.includes("Scheduler run failed"), 3000);
        await sleep(300);
        assert.ok(!output.includes(accessToken), "the log must not contain the access token");
        assert.ok(!/authorization/i.test(output), "the log must not contain request headers");
        assert.equal(child.exitCode, null, "a failed run must not terminate the scheduler");
        assert.match(output, /Scheduler run failed \(HTTP 500\)/);
    });

test.describe("runOnce and start", () => {
    const state = { requests: [] };
    const schedules = [];
    let server;
    let scheduler;
    let cron;
    let originalSchedule;

    test.before(async () => {
        const started = await startServer(state);
        server = started.server;
        Object.assign(process.env, fixtureEnvironment(started.url));
        cron = require("node-cron");
        originalSchedule = cron.schedule;
        cron.schedule = (pattern, work) => {
            const task = { pattern, work, stop() {} };
            schedules.push(task);
            return task;
        };
        scheduler = require("../index");
    });

    test.after(async () => {
        cron.schedule = originalSchedule;
        await new Promise((resolve) => server.close(resolve));
    });

    test.beforeEach(() => {
        state.requests.length = 0;
        state.fail = false;
        state.hold = undefined;
    });

    test("overlapping runs are skipped and a later run proceeds", async () => {
        let release;
        state.hold = new Promise((resolve) => {
            release = resolve;
        });
        const first = scheduler.runOnce();
        assert.deepEqual(await scheduler.runOnce(), { skipped: "overlap" });
        release();
        await first;
        state.hold = undefined;
        await scheduler.runOnce();
        assert.equal(state.requests.filter((url) => url === "/process-scripts").length, 2);
    });

    test("a failed run rejects and releases the overlap lock", async () => {
        state.fail = true;
        await assert.rejects(scheduler.runOnce());
        state.fail = false;
        assert.equal(await scheduler.runOnce(), undefined);
    });

    test("start schedules one task and reports failures with a fixed summary", async (t) => {
        const errors = [];
        const originalError = console.error;
        console.error = (...args) => errors.push(args);
        t.after(() => {
            console.error = originalError;
        });
        const task = scheduler.start();
        assert.equal(scheduler.start(), task);
        assert.equal(schedules.length, 1);
        assert.equal(task.pattern, "* * * * * *");
        state.fail = true;
        task.work();
        await waitFor(() => errors.length > 0, 3000);
        await sleep(50);
        assert.deepEqual(errors, [["Scheduler run failed (HTTP 500)"]]);
    });
});
