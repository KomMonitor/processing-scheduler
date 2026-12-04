'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const crypto = require('node:crypto');

test('scheduler HTTP trigger is authenticated as technical by the integrated PE context component', async t => {
  const component = process.env.PS_PE_CONTEXT_SOURCE;
  assert.ok(component, 'supply the pinned PE ExecutionContextService snapshot for this separate component check');
  const expected = process.env.PS_PE_CONTEXT_SHA256;
  assert.ok(expected, 'bind the source digest outside the test');
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(component)).digest('hex'), expected);
  const pe = require(component);
  const scheduler = require('../index');
  const script = { scriptId: 'bound-script', indicatorId: 'bound-target', requiredIndicatorIds: ['bound-source'],
    requiredGeoresourceIds: [], variableProcessParameters: [], executionType: 'interactive', userId: 'claimed-user' };
  const state = { grants: 0, introspections: 0, reads: [], triggers: 0 };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    res.setHeader('content-type', 'application/json');
    try {
      if (req.url.endsWith('/token')) {
        state.grants++; state.exp = Math.floor(Date.now() / 1000) + 120;
        return res.end(JSON.stringify({ access_token: 'component-fixture-token' }));
      }
      if (req.url.endsWith('/introspect')) {
        state.introspections++;
        return res.end(JSON.stringify({ active: true, sub: 'bound-technical-principal', exp: state.exp,
          realm_access: { roles: ['bound-service-role'] } }));
      }
      assert.equal(req.headers.authorization, 'Bearer component-fixture-token');
      if (req.method === 'POST') {
        assert.equal(req.url, '/script-engine/defaultIndicatorComputation');
        const principal = await pe.authenticate(req.headers.authorization);
        assert.equal(principal.sub, process.env.PS_TECHNICAL_SUBJECT);
        assert.equal(principal.executionType, 'technical');
        assert.equal(pe.config(principal).headers.Authorization, req.headers.authorization);
        const input = JSON.parse(body);
        assert.equal(input.userId, undefined); assert.equal(input.executionType, undefined);
        assert.equal(input.token, undefined); assert.deepEqual(input.targetDates, ['2026-11-19']);
        assert.equal(input.targetIndicatorId, 'bound-target');
        state.triggers++; return res.end('{}');
      }
      state.reads.push(req.url);
      const data = req.url === '/process-scripts' ? [script] : req.url === '/indicators' ? [
        { indicatorId: 'bound-source', applicableDates: ['2026-11-19'] },
        { indicatorId: 'bound-target', applicableDates: [], metadata: { updateInterval: 'DAILY' } }
      ] : [];
      res.end(JSON.stringify(data));
    } catch (_) { res.statusCode = 403; res.end('{}'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const url = 'http://127.0.0.1:' + server.address().port;
  Object.assign(process.env, { KEYCLOAK_ENABLED: 'true', KEYCLOAK_AUTH_SERVER_URL: url + '/',
    KEYCLOAK_REALM: 'fixture', KEYCLOAK_RESOURCE: 'fixture-client', KEYCLOAK_CLIENT_SECRET: 'fixture-only',
    KEYCLOAK_ADMIN_RIGHTS_USER_NAME: 'fixture-user', KEYCLOAK_ADMIN_RIGHTS_USER_PASSWORD: 'fixture-only',
    KOMMONITOR_ADMIN_ROLENAME: 'bound-service-role', PS_TECHNICAL_SUBJECT: 'bound-technical-principal',
    PE_TECHNICAL_SUBJECTS: 'bound-technical-principal', KOMMONITOR_DATA_MANAGEMENT_URL: url,
    KOMMONITOR_PROCESSING_ENGINE_URL: url,
    PS_ALLOWED_JOBS: JSON.stringify([{ scriptId: script.scriptId, targetIndicatorId: script.indicatorId,
      baseIndicatorIds: script.requiredIndicatorIds, georesourceIds: [], targetDates: ['2026-11-19'], overwriteDates: [] }]) });
  const engineHelper = require('node:module').createRequire(component)('kommonitor-keycloak-helper');
  engineHelper.initKeycloakHelper(process.env.KEYCLOAK_AUTH_SERVER_URL, process.env.KEYCLOAK_REALM,
    process.env.KEYCLOAK_RESOURCE, process.env.KEYCLOAK_CLIENT_SECRET,
    process.env.KEYCLOAK_ADMIN_RIGHTS_USER_NAME, process.env.KEYCLOAK_ADMIN_RIGHTS_USER_PASSWORD,
    process.env.KOMMONITOR_ADMIN_ROLENAME);
  await scheduler.runOnce();
  assert.deepEqual(state.reads, ['/process-scripts', '/indicators', '/georesources']);
  assert.equal(state.grants, 1); assert.equal(state.introspections, 3); assert.equal(state.triggers, 1);
});
