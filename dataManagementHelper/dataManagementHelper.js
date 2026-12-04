const axios = require("axios");

const encryptionHelper = require("./EncryptionHelperService");
const executionContext = require('../executionContext/executionContext');

const propertyName_targetIndicator = "indicatorId";
const propertyName_indicatorId = "indicatorId";
const propertyName_baseIndicators = "requiredIndicatorIds";
const propertyName_georesources = "requiredGeoresourceIds";
const propertyName_georesourceId = "georesourceId";

// aquire connection details to KomMonitor data management api instance from environment variables
// construct fixed starting URL to make requests against running KomMonitor data management api
async function fetchMetadata(resource, context) {
    try {
        const response = await axios.get(process.env.KOMMONITOR_DATA_MANAGEMENT_URL + '/' + resource,
            executionContext.config(context));
        // Do not enter the legacy decrypt helper's raw-error logging path on malformed data.
        // A decryption error is silenced there and the non-array response fails closed here.
        let decoded;
        const originalError = console.error;
        try {
            console.error = () => {};
            decoded = encryptionHelper.decryptAPIResponseIfRequired(response).data;
        } finally { console.error = originalError; }
        if (!Array.isArray(decoded)) throw new Error('Invalid metadata response');
        return decoded;
    } catch (_) { throw new Error('Required metadata unavailable'); }
}
async function fetchAllScriptsMetadata(context) { return fetchMetadata('process-scripts', context); }
async function fetchAllIndicatorsMetadata(context) { return fetchMetadata('indicators', context); }
async function fetchAllGeoresourcesMetadata(context) { return fetchMetadata('georesources', context); }

function getIndicatorMetadata(indicatorId, allIndicatorsMetadataArray){
    if (allIndicatorsMetadataArray.filter(item => item?.indicatorId === indicatorId).length !== 1) {
        throw new Error('Bound indicator unavailable');
    }
    for (const indicatorMetadata of allIndicatorsMetadataArray) {
        if(indicatorMetadata[propertyName_indicatorId] === indicatorId){
            return indicatorMetadata;
        }
    }

    throw Error("No metadata entry found for indicator with id '" + indicatorId + "'");
}

function getGeoresourceMetadata(georesourceId, allGeoresourcesMetadataArray){
    if (allGeoresourcesMetadataArray.filter(item => item?.georesourceId === georesourceId).length !== 1) {
        throw new Error('Bound georesource unavailable');
    }
    for (const georesourceMetadata of allGeoresourcesMetadataArray) {
        if(georesourceMetadata[propertyName_georesourceId] === georesourceId){
            return georesourceMetadata;
        }
    }

    throw Error("No metadata entry found for georesource with id '" + georesourceId + "'");
}

function getScriptTargetIndicatorMetadata(scriptMetadata, allIndicatorsMetadata){
    var targetIndicatorId = scriptMetadata[propertyName_targetIndicator];

    return getIndicatorMetadata(targetIndicatorId, allIndicatorsMetadata);
}

function getScriptBaseIndicatorMetadataArray(scriptMetadata, allIndicatorsMetadata){
    var baseIndicatorIds = scriptMetadata[propertyName_baseIndicators];
    var baseIndicatorsMetadataArray = [];

    for (const baseIndicatorId of baseIndicatorIds) {
        baseIndicatorsMetadataArray.push(getIndicatorMetadata(baseIndicatorId, allIndicatorsMetadata));
    }

    return baseIndicatorsMetadataArray;
}

function getScriptGeoresourceMetadataArray(scriptMetadata, allGeoresourcesMetadata){
    var georesourceIds = scriptMetadata[propertyName_georesources];
    var georesourcesMetadataArray = [];

    for (const georesourceId of georesourceIds) {
        georesourcesMetadataArray.push(getGeoresourceMetadata(georesourceId, allGeoresourcesMetadata));
    }

    return georesourcesMetadataArray;
}

exports.fetchAllScriptsMetadata = fetchAllScriptsMetadata;
exports.fetchAllIndicatorsMetadata = fetchAllIndicatorsMetadata;
exports.fetchAllGeoresourcesMetadata = fetchAllGeoresourcesMetadata;

exports.getScriptTargetIndicatorMetadata = getScriptTargetIndicatorMetadata;
exports.getScriptBaseIndicatorMetadataArray = getScriptBaseIndicatorMetadataArray;
exports.getScriptGeoresourceMetadataArray = getScriptGeoresourceMetadataArray;
