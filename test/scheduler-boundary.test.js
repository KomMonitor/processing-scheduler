'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawnSync } = require('node:child_process');
const scheduler = require('../index');
const processor = require('../indicatorProcessHelper/indicatorProcessHelper');
const contextService = require('../executionContext/executionContext');

async function fixture(t) {
  const script = { scriptId: 'script-allowed', indicatorId: 'target-allowed',
    requiredIndicatorIds: ['source-allowed'], requiredGeoresourceIds: ['geo-allowed'],
    variableProcessParameters: [{ name: 'factor', dataType: 'number', defaultValue: 2 }] };
  const job = { scriptId: script.scriptId, targetIndicatorId: script.indicatorId,
    baseIndicatorIds: [...script.requiredIndicatorIds], georesourceIds: [...script.requiredGeoresourceIds],
    targetDates: ['2026-11-19'], overwriteDates: [] };
  const state = { grants: 0, introspections: 0, requests: [], posts: [], script, job,
    indicators: [
      { indicatorId: 'target-allowed', applicableDates: ['2026-11-18'], metadata: { updateInterval: 'DAILY' } },
      { indicatorId: 'source-allowed', applicableDates: ['2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20'] }
    ], georesources: [{ georesourceId: 'geo-allowed', availablePeriodsOfValidity: [
      { startDate: '2026-11-17', endDate: '2026-11-20' } ] }] };
  const info = () => ({ active: true, sub: 'technical-fixture', exp: state.exp,
    realm_access: { roles: ['fixture-service-role'] } });
  const server = http.createServer(async (req, res) => {
    try {
      let body = '';
      for await (const chunk of req) body += chunk;
      res.setHeader('content-type', 'application/json');
      if (req.url.endsWith('/token')) {
        state.grants++;
        state.exp = Math.floor(Date.now() / 1000) + 120;
        assert.equal(new URLSearchParams(body).get('grant_type'), 'password');
        if (state.tokenFailure) { res.statusCode = 500; return res.end('{}'); }
        return res.end(JSON.stringify({ access_token: 'isolated-fixture-' + state.grants }));
      }
      if (req.url.endsWith('/introspect')) {
        state.introspections++;
        if (state.introspectionFailure) { res.statusCode = 500; return res.end('{}'); }
        const data = state.info ? state.info(info(), state.introspections) : info();
        return res.end(JSON.stringify(data));
      }
      state.requests.push({ url: req.url, authorization: req.headers.authorization });
      if (req.method === 'POST') {
        state.posts.push(JSON.parse(body));
        res.statusCode = state.peStatus || 200;
        return res.end('{}');
      }
      if (state.hold && req.url === '/process-scripts') await state.hold;
      if (state.beforeRead) await state.beforeRead(req.url);
      if (req.url === state.failRead) {
        res.statusCode = state.readStatus || 403;
        if (res.statusCode === 302) res.setHeader('location', '/forbidden-fallback');
        return res.end('{}');
      }
      let data = req.url === '/process-scripts' ? [script, ...(state.extraScripts || [])]
        : req.url === '/indicators' ? state.indicators : req.url === '/georesources' ? state.georesources : [];
      if (state.omit === req.url) data = [];
      if (state.invalidRead === req.url) data = { invalid: true };
      if (state.encryptedRead === req.url) data = { encryptedData: 'invalid-ciphertext' };
      if (state.encrypt) {
        const crypto = require('crypto-js');
        const iv = crypto.enc.Hex.parse('000102030405060708090a0b0c0d0e0f');
        const encrypted = crypto.AES.encrypt(JSON.stringify(data), crypto.SHA256('fixture-only'), { iv });
        data = { encryptedData: iv.clone().concat(encrypted.ciphertext).toString(crypto.enc.Base64) };
      }
      res.end(JSON.stringify(data));
    } catch (_) { res.statusCode = 500; res.end('{}'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port;
  Object.assign(process.env, { KEYCLOAK_ENABLED: 'true', KEYCLOAK_AUTH_SERVER_URL: url + '/',
    KEYCLOAK_REALM: 'fixture', KEYCLOAK_RESOURCE: 'fixture-client', KEYCLOAK_CLIENT_SECRET: 'fixture-only',
    KEYCLOAK_ADMIN_RIGHTS_USER_NAME: 'fixture-user', KEYCLOAK_ADMIN_RIGHTS_USER_PASSWORD: 'fixture-only',
    KOMMONITOR_ADMIN_ROLENAME: 'fixture-service-role', PS_TECHNICAL_SUBJECT: 'technical-fixture',
    PE_TECHNICAL_SUBJECTS: 'technical-fixture', KOMMONITOR_DATA_MANAGEMENT_URL: url,
    KOMMONITOR_DATA_MANAGEMENT_URL_GET: url + '/forbidden-fallback', KOMMONITOR_PROCESSING_ENGINE_URL: url,
    TRIGGER_COMPUTATION_OF_PAST_TIMESTAMPS_OVERWRITING_EXISTING_VALUES: 'false',
    NUMBER_OF_DAYS_FOR_OVERWRITING_EXISTING_VALUES: '0', SETTING_AGGREGATE_SPATIAL_UNITS: 'false',
    USE_LATEST_POSSIBLE_BASE_INDICATOR_DATE_INSTEAD_OF_COMMON_DATE: 'false', ENCRYPTION_ENABLED: '' });
  state.bind = () => { process.env.PS_ALLOWED_JOBS = JSON.stringify([job]); };
  state.bind();
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  return state;
}

test('module import creates no cron process or private file read', () => {
  const child = spawnSync(process.execPath, ['-e', `
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const original = fs.readFileSync;
    fs.readFileSync = function(file, ...args) {
      if (String(file).endsWith('.env')) throw new Error('Forbidden private configuration read');
      return original.call(this, file, ...args);
    };
    require('./index');
    assert.equal(require.cache[require.resolve('node-cron')], undefined);
  `], { cwd: require('node:path').resolve(__dirname, '..'), timeout: 3000, encoding: 'utf8' });
  assert.equal(child.status, 0, 'import must exit cleanly without configuration or scheduled work');
});

for (const [name, env] of Object.entries({ missingSubject: { PS_TECHNICAL_SUBJECT: '' },
  missingPeBinding: { PE_TECHNICAL_SUBJECTS: '' }, wrongPeBinding: { PE_TECHNICAL_SUBJECTS: 'someone-else' },
  missingRole: { KOMMONITOR_ADMIN_ROLENAME: '' }, disabledAuthentication: { KEYCLOAK_ENABLED: 'false' } })) {
  test('configuration rejects ' + name + ' before any request', async t => {
    const state = await fixture(t);
    Object.assign(process.env, env);
    await assert.rejects(scheduler.runOnce());
    assert.equal(state.grants, 0);
    assert.equal(state.requests.length, 0);
  });
}

for (const [name, change] of Object.entries({ inactive: x => ({ ...x, active: false }),
  unboundSubject: x => ({ ...x, sub: 'foreign-principal' }), missingSubject: x => ({ ...x, sub: null }),
  expired: x => ({ ...x, exp: Math.floor(Date.now() / 1000) - 1 }), missingExpiry: x => ({ ...x, exp: null }),
  missingRole: x => ({ ...x, realm_access: { roles: ['other-role'] } }) })) {
  test('active introspection rejects ' + name, async t => {
    const state = await fixture(t); state.info = change;
    await assert.rejects(scheduler.runOnce());
    assert.equal(state.introspections, 1);
    assert.equal(state.requests.length, 0);
  });
}

for (const resource of ['/process-scripts', '/indicators', '/georesources']) {
  for (const mode of ['forbidden', 'unavailable', 'redirect', 'invalid']) {
    test(resource + ' ' + mode + ' stops the run without a fallback or trigger', async t => {
      const state = await fixture(t);
      if (mode === 'invalid') state.invalidRead = resource;
      else { state.failRead = resource; state.readStatus = { forbidden: 403, unavailable: 503, redirect: 302 }[mode]; }
      await assert.rejects(scheduler.runOnce());
      assert.equal(state.posts.length, 0);
      assert.ok(state.requests.every(x => ['/process-scripts', '/indicators', '/georesources'].includes(x.url)));
      assert.equal(state.grants, 1);
    });
  }
}

for (const resource of ['/process-scripts', '/indicators', '/georesources']) {
  test('withdrawn ' + resource + ' denies this run and a later valid run works', async t => {
    const state = await fixture(t);
    await scheduler.runOnce();
    state.omit = resource;
    await assert.rejects(scheduler.runOnce());
    assert.equal(state.posts.length, 1);
    state.omit = null;
    await scheduler.runOnce();
    assert.equal(state.posts.length, 2);
    assert.equal(state.grants, 3, 'each run must obtain a fresh grant');
  });
}

for (const withdrawn of ['source-allowed', 'target-allowed']) {
  test('individual ' + withdrawn + ' withdrawal stops the trigger', async t => {
    const state = await fixture(t);
    state.indicators = state.indicators.filter(x => x.indicatorId !== withdrawn);
    await assert.rejects(scheduler.runOnce());
    assert.equal(state.posts.length, 0);
  });
}

test('changed script target or source cannot escape the local binding', async t => {
  const state = await fixture(t);
  for (const field of ['indicatorId', 'requiredIndicatorIds', 'requiredGeoresourceIds']) {
    const original = state.script[field];
    state.script[field] = Array.isArray(original) ? ['unapproved-id'] : 'unapproved-id';
    await assert.rejects(scheduler.runOnce());
    state.script[field] = original;
  }
  assert.equal(state.posts.length, 0);
});

test('only explicitly bound scripts, targets, dates and body fields leave the scheduler', async t => {
  const state = await fixture(t);
  state.extraScripts = [{ ...state.script, scriptId: 'not-approved', indicatorId: 'foreign-target' }];
  Object.assign(state.script, { executionType: 'interactive', userId: 'foreign-principal', token: 'untrusted-script-field' });
  await scheduler.runOnce();
  assert.deepEqual(state.posts, [{ georesourceIds: ['geo-allowed'], scriptId: 'script-allowed',
    targetDates: ['2026-11-19'], targetIndicatorId: 'target-allowed', baseIndicatorIds: ['source-allowed'],
    defaultProcessProperties: [{ name: 'factor', dataType: 'number', value: 2 }], useAggregationForHigherSpatialUnits: false }]);
  assert.equal(state.requests.length, 4);
  assert.equal(new Set(state.requests.map(x => x.authorization)).size, 1);
});

test('invalid or absent explicit job configuration denies before authentication', async t => {
  const state = await fixture(t);
  for (const jobs of ['invalid-json', '[]', JSON.stringify([{ ...state.job, scriptId: null }]),
    JSON.stringify([{ ...state.job, targetDates: ['2026-02-30'] }]),
    JSON.stringify([{ ...state.job, overwriteDates: ['2026-11-18'] }]),
    JSON.stringify([state.job, state.job])]) {
    process.env.PS_ALLOWED_JOBS = jobs;
    await assert.rejects(scheduler.runOnce());
  }
  assert.equal(state.grants, 0);
  state.bind(); await scheduler.runOnce(); assert.equal(state.posts.length, 1);
});

test('missing configured script or duplicate visible script fails closed', async t => {
  const state = await fixture(t);
  state.job.scriptId = 'unknown-script'; state.bind();
  await assert.rejects(scheduler.runOnce());
  state.job.scriptId = state.script.scriptId; state.bind(); state.extraScripts = [state.script];
  await assert.rejects(scheduler.runOnce());
  assert.equal(state.posts.length, 0);
});

test('all configured jobs are checked before the first trigger', async t => {
  const state = await fixture(t);
  process.env.PS_ALLOWED_JOBS = JSON.stringify([state.job, { ...state.job, scriptId: 'withdrawn-script' }]);
  await assert.rejects(scheduler.runOnce());
  assert.equal(state.posts.length, 0);
});

test('only common missing base timestamps are computed', async t => {
  const state = await fixture(t);
  state.script.requiredIndicatorIds.push('second-source');
  state.job.baseIndicatorIds.push('second-source'); state.job.targetDates.push('2026-11-20'); state.bind();
  state.indicators.push({ indicatorId: 'second-source', applicableDates: ['2026-11-19'] });
  await scheduler.runOnce();
  assert.deepEqual(state.posts.map(x => x.targetDates), [['2026-11-19']]);
});

test('georesource-only computation retains the configured target interval', async t => {
  const state = await fixture(t);
  state.script.requiredIndicatorIds = []; state.job.baseIndicatorIds = [];
  state.job.targetDates = ['2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20']; state.bind();
  await scheduler.runOnce();
  assert.deepEqual(state.posts.map(x => x.targetDates), [['2026-11-17', '2026-11-19', '2026-11-20']]);
});

test('overwrite requires global enablement, the lookback and explicit overwrite dates', async t => {
  const state = await fixture(t);
  state.indicators[0].applicableDates = ['2026-11-17', '2026-11-18', '2026-11-19'];
  state.job.targetDates = ['2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20'];
  state.job.overwriteDates = ['2026-11-17', '2026-11-19']; state.bind();
  await processor.triggerIndicatorComputationForMissingTimestamps(false, 2);
  await processor.triggerIndicatorComputationForMissingTimestamps(true, 1);
  assert.deepEqual(state.posts.map(x => x.targetDates), [['2026-11-20'], ['2026-11-19', '2026-11-20']]);
});

test('invalid overwrite option never obtains a token', async t => {
  const state = await fixture(t);
  for (const days of [-1, 'NaN', 0.5]) await assert.rejects(processor.triggerIndicatorComputationForMissingTimestamps(true, days));
  process.env.TRIGGER_COMPUTATION_OF_PAST_TIMESTAMPS_OVERWRITING_EXISTING_VALUES = 'truthy';
  await assert.rejects(scheduler.runOnce()); assert.equal(state.grants, 0);
});

test('expiry during metadata reads stops before the PE trigger', { timeout: 5000 }, async t => {
  const state = await fixture(t);
  const exp = Math.floor(Date.now() / 1000) + 1;
  state.info = info => ({ ...info, exp });
  state.beforeRead = async url => {
    if (url === '/georesources') await new Promise(resolve => setTimeout(resolve, Math.max(1, exp * 1000 - Date.now() + 20)));
  };
  await assert.rejects(scheduler.runOnce());
  assert.equal(state.posts.length, 0);
  state.beforeRead = null; state.info = null;
  await scheduler.runOnce(); assert.equal(state.posts.length, 1);
});

test('active identity and service role are revalidated before triggering', async t => {
  const state = await fixture(t);
  for (const change of [x => ({ ...x, active: false }), x => ({ ...x, sub: 'changed' }),
    x => ({ ...x, realm_access: { roles: [] } })]) {
    const start = state.introspections;
    state.info = (info, count) => count === start + 1 ? info : change(info);
    await assert.rejects(scheduler.runOnce());
  }
  assert.equal(state.posts.length, 0);
  state.info = null; await scheduler.runOnce(); assert.equal(state.posts.length, 1);
});

test('overlapping checks are skipped and a fresh subsequent run succeeds', async t => {
  const state = await fixture(t);
  let release; state.hold = new Promise(resolve => { release = resolve; });
  const first = scheduler.runOnce();
  assert.deepEqual(await scheduler.runOnce(), { skipped: 'overlap' });
  release(); await first;
  await scheduler.runOnce();
  assert.equal(state.posts.length, 2); assert.equal(state.grants, 2);
});

test('cron is created once, handles async rejection and skips overlapping events', async t => {
  const state = await fixture(t);
  const cron = require('node-cron'); const original = cron.schedule;
  let callback; let schedules = 0;
  const task = { stop() {} };
  cron.schedule = (pattern, work) => { callback = work; schedules++; return task; };
  const originalError = console.error; const errors = [];
  console.error = message => errors.push(message);
  t.after(() => { cron.schedule = original; console.error = originalError; });
  process.env.CRON_PATTERN_FOR_SCHEDULING = '* * * * *';
  assert.equal(scheduler.start(), task); assert.equal(scheduler.start(), task); assert.equal(schedules, 1);
  let release; state.hold = new Promise(resolve => { release = resolve; });
  callback(); callback(); release();
  for (let i = 0; i < 100 && state.posts.length < 1; i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(state.posts.length, 1); assert.equal(state.grants, 1);
  // Wait for the response/finally boundary, then exercise an asynchronous rejection.
  for (let i = 0; i < 100; i++) {
    const next = await scheduler.runOnce();
    if (!next.skipped) break;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  process.env.PS_TECHNICAL_SUBJECT = '';
  callback(); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(errors, ['Scheduler run failed']);
});

test('authentication and PE failures expose no raw Axios objects, and release the run', async t => {
  const state = await fixture(t);
  const originalError = console.error; const errors = [];
  console.error = (...args) => errors.push(args);
  t.after(() => { console.error = originalError; });
  for (const mode of ['tokenFailure', 'introspectionFailure', 'peStatus']) {
    state[mode] = mode === 'peStatus' ? 503 : true;
    await assert.rejects(scheduler.runOnce(), error => {
      assert.equal(error.config, undefined); assert.equal(error.request, undefined);
      assert.equal(contextService.failureSummary(error), 'Scheduler run failed'); return true;
    });
    state[mode] = false;
  }
  assert.deepEqual(errors, []);
  await scheduler.runOnce(); assert.equal(state.grants, 4);
});

test('malformed encrypted metadata fails closed without raw decrypt errors', async t => {
  const state = await fixture(t); state.encryptedRead = '/indicators';
  process.env.ENCRYPTION_ENABLED = 'true';
  const originalError = console.error; const errors = [];
  console.error = (...args) => errors.push(args);
  t.after(() => { console.error = originalError; });
  await assert.rejects(scheduler.runOnce()); assert.equal(state.posts.length, 0); assert.deepEqual(errors, []);
});

test('valid encrypted metadata retains the same bounded computation path', async t => {
  const state = await fixture(t); state.encrypt = true;
  Object.assign(process.env, { ENCRYPTION_ENABLED: 'true', ENCRYPTION_PASSWORD: 'fixture-only', ENCRYPTION_IV_LENGTH_BYTE: '16' });
  await scheduler.runOnce();
  assert.equal(state.posts.length, 1); assert.equal(state.grants, 1);
  assert.deepEqual(state.posts[0].targetDates, ['2026-11-19']);
});

test('closed and forged execution contexts cannot be reused', async t => {
  await fixture(t);
  assert.throws(() => contextService.config({ sub: 'technical-fixture', expiresAt: Date.now() + 60000 }));
  const context = await contextService.open();
  assert.equal(Object.hasOwn(context, 'token'), false);
  assert.equal(JSON.stringify(context).includes('isolated-fixture-'), false);
  contextService.close(context); assert.throws(() => contextService.config(context));
});
