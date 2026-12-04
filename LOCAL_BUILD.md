# Scheduler build and configuration

```sh
docker build --target verification -t processing-scheduler-test .
docker build --target runtime -t processing-scheduler .
```

## Configure the technical account before a live test

The operator must configure the actual technical principal and limit its permissions to the intended organizations, resources, spatial units and write targets. A global administrator account is unsuitable. The existing names of the user and service-role variables do not change this requirement.

- Set `KEYCLOAK_ENABLED=true`. The existing password grant uses `KEYCLOAK_AUTH_SERVER_URL`, `KEYCLOAK_REALM` and `KEYCLOAK_RESOURCE`. The pinned helper requires a trailing slash in the auth server URL.
- Supply `KEYCLOAK_ADMIN_RIGHTS_USER_NAME`, `KEYCLOAK_ADMIN_RIGHTS_USER_PASSWORD` and, if needed, `KEYCLOAK_CLIENT_SECRET` only at runtime through the existing secure environment. Keep their values out of documentation, images, job bodies and logs. The scheduler does not load a `.env` file.
- `KOMMONITOR_ADMIN_ROLENAME` identifies the existing role explicitly authorized to use the service. The operator must verify that the role and selected account together enforce the intended permission limits.
- `PS_TECHNICAL_SUBJECT` must exactly match the introspected `sub` of the authorized technical account. Include this `sub` in `PE_TECHNICAL_SUBJECTS` on both the scheduler and the processing engine. Setting the scheduler variable alone does not configure the engine.
- Point `KOMMONITOR_DATA_MANAGEMENT_URL` and `KOMMONITOR_PROCESSING_ENGINE_URL` to the documented shared services. All three metadata requests use the same bearer token as the trigger. They never fall back to anonymous or broader access.
- `PS_ALLOWED_JOBS` is an explicit JSON list of authorized jobs. Each entry binds `scriptId`, `targetIndicatorId`, `baseIndicatorIds`, `georesourceIds`, `targetDates` and `overwriteDates`. Supply source lists explicitly, even when empty. They must match the currently visible script metadata. Dates use `YYYY-MM-DD` and `overwriteDates` must be a subset of `targetDates`.
- `TRIGGER_COMPUTATION_OF_PAST_TIMESTAMPS_OVERWRITING_EXISTING_VALUES` explicitly enables overwriting globally. `NUMBER_OF_DAYS_FOR_OVERWRITING_EXISTING_VALUES` is a nonnegative integer. The scheduler processes existing target dates only within this window and only if also authorized in `overwriteDates`. It still derives missing dates from dates shared by the sources or from the georesource's time range, and limits them to `targetDates`.
- `SETTING_AGGREGATE_SPATIAL_UNITS` and the existing encryption variables retain their meanings. `DISABLE_LOGS=true` suppresses the fixed startup message. Errors are reported only as fixed summaries.

This example of `PS_ALLOWED_JOBS` uses fictitious IDs. Replace every ID and date with the values for the live test.

```json
[
  {
    "scriptId": "OPERATOR_SCRIPT_ID",
    "targetIndicatorId": "OPERATOR_TARGET_ID",
    "baseIndicatorIds": ["OPERATOR_SOURCE_ID"],
    "georesourceIds": [],
    "targetDates": ["2026-11-19"],
    "overwriteDates": []
  }
]
```

The run stops for a missing binding, incorrect principal, missing service role, invalid introspection, expired token or missing metadata. The scheduler introspects the same token again before each trigger. Script fields and request body flags cannot establish identity. The helper's logger stays silent because of how it formats Axios errors. The synchronous decryption helper runs only while synchronous error output is suppressed. A decryption error fails the metadata check.

## Single runs and cron

The module exports `runOnce` and `start`. Calling `require('./index')` does not start cron. For an authorized single run, call `runOnce` and await its promise. Running `node index.js` starts exactly one cron task in the process. `CRON_PATTERN_FOR_SCHEDULING` must be valid. Calling `start` again in the same process returns the same task. Events that arrive during a check are skipped. The asynchronous error handler catches failures without logging Axios objects.

Overlap protection applies within one process. The operator must run exactly one scheduler instance. The check ends once the processing engine accepts the job. The scheduler provides no distributed lock or deduplication across later cron events and external queue states.
