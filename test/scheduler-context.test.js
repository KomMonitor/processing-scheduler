'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const source = process.env.SCHEDULER_SOURCE_ROOT || path.resolve(__dirname, '..');

test('one fresh technical grant binds all three metadata reads and the PE trigger', async () => {
  let grants = 0;
  let expiry;
  const requests = [];
  const script = { scriptId: 'script-allowed', indicatorId: 'target-allowed',
    requiredIndicatorIds: ['source-allowed'], requiredGeoresourceIds: ['geo-allowed'], variableProcessParameters: [] };
  const server = http.createServer(async (req, res) => {
    for await (const chunk of req) { /* Consume only this isolated fixture request. */ }
    res.setHeader('content-type', 'application/json');
    if (req.url === '/realms/fixture/protocol/openid-connect/token') {
      grants++;
      expiry = Math.floor(Date.now() / 1000) + 120;
      return res.end(JSON.stringify({ access_token: 'fixture-token-' + grants }));
    }
    if (req.url.endsWith('/introspect')) return res.end(JSON.stringify({ active: true,
      sub: 'technical-fixture', exp: expiry,
      realm_access: { roles: ['fixture-service-role'] } }));
    requests.push({ url: req.url, authorization: req.headers.authorization });
    const data = req.url === '/process-scripts' ? [script] : req.url === '/indicators' ? [
      { indicatorId: 'target-allowed', applicableDates: ['2026-11-18'], metadata: { updateInterval: 'DAILY' } },
      { indicatorId: 'source-allowed', applicableDates: ['2026-11-18', '2026-11-19'] }
    ] : req.url === '/georesources' ? [{ georesourceId: 'geo-allowed' }] : {};
    res.end(JSON.stringify(data));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port;
  Object.assign(process.env, { KEYCLOAK_ENABLED: 'true', KEYCLOAK_AUTH_SERVER_URL: url + '/',
    KEYCLOAK_REALM: 'fixture', KEYCLOAK_RESOURCE: 'fixture-client', KOMMONITOR_ADMIN_ROLENAME: 'fixture-service-role',
    KEYCLOAK_ADMIN_RIGHTS_USER_NAME: 'fixture-user', KEYCLOAK_ADMIN_RIGHTS_USER_PASSWORD: 'fixture-only',
    PS_TECHNICAL_SUBJECT: 'technical-fixture', PE_TECHNICAL_SUBJECTS: 'technical-fixture',
    KOMMONITOR_DATA_MANAGEMENT_URL: url, KOMMONITOR_DATA_MANAGEMENT_URL_GET: url,
    KOMMONITOR_PROCESSING_ENGINE_URL: url, USE_LATEST_POSSIBLE_BASE_INDICATOR_DATE_INSTEAD_OF_COMMON_DATE: 'false',
    PS_ALLOWED_JOBS: JSON.stringify([{ scriptId: script.scriptId, targetIndicatorId: script.indicatorId,
      baseIndicatorIds: script.requiredIndicatorIds, georesourceIds: script.requiredGeoresourceIds,
      targetDates: ['2026-11-19'], overwriteDates: [] }]) });
  try {
    const scheduler = require(path.join(source, 'indicatorProcessHelper/indicatorProcessHelper'));
    await scheduler.triggerIndicatorComputationForMissingTimestamps(false, 0);
    assert.deepEqual(requests.map(x => x.url), ['/process-scripts', '/indicators', '/georesources',
      '/script-engine/defaultIndicatorComputation']);
    assert.equal(grants, 1, 'a run must obtain exactly one fresh technical grant');
    assert.equal(new Set(requests.map(x => x.authorization)).size, 1, 'all outgoing requests must use the same verified principal');
  } finally { await new Promise(resolve => server.close(resolve)); }
});
