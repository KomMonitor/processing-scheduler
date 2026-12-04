const axios = require("axios");
const executionContext = require('../executionContext/executionContext');


// aquire connection details to KomMonitor data management api instance from environment variables
// construct fixed starting URL to make requests against running KomMonitor data management api

function buildPostBody(scriptMetadata, targetTimestamps){
    /*
        TEMPLATE

        {
            "georesourceIds": [
                "georesourceIds",
                "georesourceIds"
            ],
            "scriptId": "scriptId",
            "targetDates": ["2000-01-23", "2000-01-24"],
            "targetIndicatorId": "targetIndicatorId",
            "baseIndicatorIds": [
                "baseIndicatorIds",
                "baseIndicatorIds"
            ],
            "defaultProcessProperties": [
                {
                "dataType": "string",
                "name": "name",
                "value": "value"
                },
                {
                "dataType": "string",
                "name": "name",
                "value": "value"
                }
            ],
            "useAggregationForHigherSpatialUnits": true
        }
    */

    var postBody = {
        "georesourceIds": scriptMetadata.requiredGeoresourceIds,
        "scriptId": scriptMetadata.scriptId,
        "targetDates": targetTimestamps,
        "targetIndicatorId": scriptMetadata.indicatorId,
        "baseIndicatorIds": scriptMetadata.requiredIndicatorIds,
        "defaultProcessProperties": [
        ],
        "useAggregationForHigherSpatialUnits": process.env.SETTING_AGGREGATE_SPATIAL_UNITS ? JSON.parse(process.env.SETTING_AGGREGATE_SPATIAL_UNITS) : false
      }

      for (const parameter of scriptMetadata.variableProcessParameters) {
          postBody.defaultProcessProperties.push({
            "dataType": parameter.dataType,
            "name": parameter.name,
            "value": parameter.defaultValue
          });
      }

      return postBody;
}

async function triggerDefaultComputationForTimestamps(scriptMetadata, targetTimestamps, context){
    // send request to KomMonitor processing engine

    var postBody = buildPostBody(scriptMetadata, targetTimestamps);

    await executionContext.verify(context);
    try {
        await axios.post(process.env.KOMMONITOR_PROCESSING_ENGINE_URL + '/script-engine/defaultIndicatorComputation',
            postBody, executionContext.config(context));
    } catch (_) { throw new Error('Processing trigger failed'); }
}

exports.triggerDefaultComputationForTimestamps = triggerDefaultComputationForTimestamps;
