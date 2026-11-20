'use strict';
const indicatorProcessHelper = require('./indicatorProcessHelper/indicatorProcessHelper');
const executionContext = require('./executionContext/executionContext');
let scheduled;

async function runOnce() {
    const overwrite = process.env.TRIGGER_COMPUTATION_OF_PAST_TIMESTAMPS_OVERWRITING_EXISTING_VALUES || 'false';
    if (overwrite !== 'true' && overwrite !== 'false') throw new Error('Invalid overwrite configuration');
    const days = Number(process.env.NUMBER_OF_DAYS_FOR_OVERWRITING_EXISTING_VALUES || 0);
    return indicatorProcessHelper.triggerIndicatorComputationForMissingTimestamps(overwrite === 'true', days);
}

function start() {
    if (scheduled) return scheduled;
    const cron = require('node-cron');
    const pattern = process.env.CRON_PATTERN_FOR_SCHEDULING;
    if (!cron.validate(pattern)) throw new Error('Invalid cron configuration');
    scheduled = cron.schedule(pattern, () => {
        if (process.env.DISABLE_LOGS !== 'true') console.log('Scheduler check started');
        void runOnce().catch(error => console.error(executionContext.failureSummary(error)));
    });
    return scheduled;
}

if (require.main === module) {
    try { start(); }
    catch (error) {
        console.error(executionContext.failureSummary(error));
        process.exitCode = 1;
    }
}
module.exports = { runOnce, start };
