'use strict';
const helper = require('kommonitor-keycloak-helper');
const axios = require('axios');
// The pinned helper otherwise formats raw Axios errors before our error boundary.
require('kommonitor-keycloak-helper/utils/logger').silent = true;
const contexts = new WeakMap();

function fail(message) { throw new Error(message); }
function ids(values) {
  if (!Array.isArray(values) || values.some(x => typeof x !== 'string' || !x.trim())
      || new Set(values).size !== values.length) fail('Invalid scheduler ID binding');
  return values.slice();
}
function dates(values) {
  return ids(values).map(value => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value))
        || new Date(value).toISOString().slice(0, 10) !== value) fail('Invalid scheduler date binding');
    return value;
  });
}
function allowedJobs() {
  let input;
  try { input = JSON.parse(process.env.PS_ALLOWED_JOBS); }
  catch (_) { fail('Explicit scheduler job binding required'); }
  if (!Array.isArray(input) || !input.length) fail('Explicit scheduler job binding required');
  const seen = new Set();
  return input.map(item => {
    if (!item || typeof item !== 'object') fail('Invalid scheduler job binding');
    const scriptId = ids([item.scriptId])[0];
    const targetIndicatorId = ids([item.targetIndicatorId])[0];
    if (seen.has(scriptId)) fail('Duplicate scheduler script binding');
    seen.add(scriptId);
    const targetDates = dates(item.targetDates);
    const overwriteDates = dates(item.overwriteDates);
    if (!targetDates.length || overwriteDates.some(x => !targetDates.includes(x))) fail('Invalid scheduler date binding');
    return Object.freeze({ scriptId, targetIndicatorId,
      baseIndicatorIds: Object.freeze(ids(item.baseIndicatorIds)),
      georesourceIds: Object.freeze(ids(item.georesourceIds)),
      targetDates: Object.freeze(targetDates), overwriteDates: Object.freeze(overwriteDates) });
  });
}
function binding() {
  const subject = process.env.PS_TECHNICAL_SUBJECT;
  const subjects = (process.env.PE_TECHNICAL_SUBJECTS || '').split(',').map(x => x.trim()).filter(Boolean);
  const role = process.env.KOMMONITOR_ADMIN_ROLENAME;
  if (process.env.KEYCLOAK_ENABLED !== 'true' || !subject || subject !== subject.trim()
      || !subjects.includes(subject) || !role || !role.trim()) fail('Technical service binding required');
  return { subject, role };
}
function validate(info, expected) {
  if (!info || info.active !== true || info.sub !== expected.subject || !Number.isFinite(info.exp)
      || info.exp * 1000 <= Date.now() || !Array.isArray(info.realm_access?.roles)
      || !info.realm_access.roles.includes(expected.role)) fail('Technical service authentication rejected');
  return info;
}
async function open() {
  const expected = binding();
  const jobs = allowedJobs();
  helper.initKeycloakHelper(process.env.KEYCLOAK_AUTH_SERVER_URL, process.env.KEYCLOAK_REALM,
    process.env.KEYCLOAK_RESOURCE, process.env.KEYCLOAK_CLIENT_SECRET,
    process.env.KEYCLOAK_ADMIN_RIGHTS_USER_NAME, process.env.KEYCLOAK_ADMIN_RIGHTS_USER_PASSWORD,
    expected.role);
  // The pinned helper uses the shared Axios instance without its own timeout options.
  axios.defaults.timeout = 15000;
  axios.defaults.maxRedirects = 0;
  try {
    const config = await helper.requestAccessToken();
    const header = config?.headers?.Authorization;
    if (typeof header !== 'string' || !/^Bearer [^\s]+$/.test(header)) fail('Technical token required');
    const token = header.slice(7);
    const info = validate(await helper.introspectToken(token), expected);
    const context = Object.freeze({ sub: info.sub, expiresAt: info.exp * 1000, jobs: Object.freeze(jobs) });
    contexts.set(context, { token, expected });
    return context;
  } catch (_) { fail('Technical service authentication failed'); }
}
function config(context) {
  if (!context || !contexts.has(context) || context.expiresAt <= Date.now()) fail('Execution context unavailable');
  return { headers: { Authorization: 'Bearer ' + contexts.get(context).token }, timeout: 15000, maxRedirects: 0 };
}
async function verify(context) {
  config(context);
  const secret = contexts.get(context);
  try {
    const info = validate(await helper.introspectToken(secret.token), secret.expected);
    if (info.exp * 1000 !== context.expiresAt) fail('Execution identity changed');
  } catch (_) { fail('Execution context revalidation failed'); }
  config(context);
}
function close(context) { contexts.delete(context); }
// Return only fixed text and a numeric HTTP status, never request/error objects.
function failureSummary(error) {
  const status = error?.response?.status;
  return 'Scheduler run failed' + (Number.isInteger(status) && status >= 400 && status <= 599 ? ' (HTTP ' + status + ')' : '');
}
module.exports = { open, config, verify, close, failureSummary };
