require('dotenv').config();

var keycloakHelperService = require("kommonitor-keycloak-helper");
keycloakHelperService.initKeycloakHelper(process.env.KEYCLOAK_AUTH_SERVER_URL, process.env.KEYCLOAK_REALM, process.env.KEYCLOAK_RESOURCE, process.env.KEYCLOAK_CLIENT_SECRET, process.env.KEYCLOAK_ADMIN_RIGHTS_USER_NAME, process.env.KEYCLOAK_ADMIN_RIGHTS_USER_PASSWORD, process.env.KOMMONITOR_ADMIN_ROLENAME);


if(JSON.parse(process.env.DISABLE_LOGS)){
    console.log = function(){};
}

/*
* initialise keycloak dependant URLs to management endpoints
*/
process.env.KOMMONITOR_DATA_MANAGEMENT_URL_CRUD = process.env.KOMMONITOR_DATA_MANAGEMENT_URL;
process.env.KOMMONITOR_DATA_MANAGEMENT_URL_GET = process.env.KOMMONITOR_DATA_MANAGEMENT_URL;
// if keycloak is not enabled we must use the public endpoints of management component for GET requests.
if (! JSON.parse(process.env.KEYCLOAK_ENABLED)){
  process.env.KOMMONITOR_DATA_MANAGEMENT_URL_GET = process.env.KOMMONITOR_DATA_MANAGEMENT_URL + "/public";
}

var cronPattern = process.env.CRON_PATTERN_FOR_SCHEDULING;

// import cron from "node-cron";
const cron = require("node-cron");
const indicatorProcessHelper = require("./indicatorProcessHelper/indicatorProcessHelper");

const TRIGGER_COMPUTATION_OF_PAST_TIMESTAMPS_OVERWRITING_EXISTING_VALUES = JSON.parse(process.env.TRIGGER_COMPUTATION_OF_PAST_TIMESTAMPS_OVERWRITING_EXISTING_VALUES);
let NUMBER_OF_DAYS_FOR_OVERWRITING_EXISTING_VALUES = process.env.NUMBER_OF_DAYS_FOR_OVERWRITING_EXISTING_VALUES;
if (NUMBER_OF_DAYS_FOR_OVERWRITING_EXISTING_VALUES == undefined || NUMBER_OF_DAYS_FOR_OVERWRITING_EXISTING_VALUES == null || Number.isNaN(NUMBER_OF_DAYS_FOR_OVERWRITING_EXISTING_VALUES)){
    NUMBER_OF_DAYS_FOR_OVERWRITING_EXISTING_VALUES = 0;
}


var runInProgress = false;
var scheduledTask;

// log a fixed summary only, as request errors carry request headers including the access token
function failureSummary(error){
    var status = error && error.response ? error.response.status : undefined;
    if (Number.isInteger(status) && status >= 400 && status <= 599){
        return "Scheduler run failed (HTTP " + status + ")";
    }
    return "Scheduler run failed";
}

// performs a single check; a check that starts while another one is still running is skipped
async function runOnce(){
    if (runInProgress){
        return { skipped: "overlap" };
    }

    runInProgress = true;
    try {
        await indicatorProcessHelper.triggerIndicatorComputationForMissingTimestamps(TRIGGER_COMPUTATION_OF_PAST_TIMESTAMPS_OVERWRITING_EXISTING_VALUES, NUMBER_OF_DAYS_FOR_OVERWRITING_EXISTING_VALUES);
    } finally {
        runInProgress = false;
    }
}

function start(){
    if (scheduledTask){
        return scheduledTask;
    }

    console.log("Initialize with cron schedule '" + cronPattern + "'");

    // run every day at 00:30 hours
    scheduledTask = cron.schedule(cronPattern, () => {
        console.log("Begin check to find schedulable indicator processes");

        runOnce().catch(error => {
            console.error(failureSummary(error));
        });
    });

    return scheduledTask;
}

exports.runOnce = runOnce;
exports.start = start;

if (require.main === module) {
    start();
}