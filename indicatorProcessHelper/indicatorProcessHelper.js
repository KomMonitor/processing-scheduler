const dataManagementHelper = require("../dataManagementHelper/dataManagementHelper");
const processingEngineHelper = require("../processingEngineHelper/processingEngineHelper");

var TRIGGER_PAST_VALUES;
var NUMBER_OF_DAYS_FOR_PAST_TRIGGERING;

const executionContext = require('../executionContext/executionContext');
let checking = false;

const triggerIndicatorComputationForMissingTimestamps = async function(overwrite, days) {
    if (checking) return { skipped: 'overlap' };
    checking = true;
    let context;
    try {
        if (typeof overwrite !== 'boolean' || !Number.isSafeInteger(Number(days)) || Number(days) < 0) {
            throw new Error('Invalid overwrite configuration');
        }
        TRIGGER_PAST_VALUES = overwrite;
        NUMBER_OF_DAYS_FOR_PAST_TRIGGERING = Number(days);
        context = await executionContext.open();
        const scripts = await dataManagementHelper.fetchAllScriptsMetadata(context);
        const indicators = await dataManagementHelper.fetchAllIndicatorsMetadata(context);
        const georesources = await dataManagementHelper.fetchAllGeoresourcesMetadata(context);
        // Validate every commissioned job before triggering any of them. Never broaden a failed read.
        const jobs = context.jobs.map(job => {
            const matches = scripts.filter(script => script?.scriptId === job.scriptId);
            if (matches.length !== 1) throw new Error('Bound script unavailable');
            const script = matches[0];
            if (script.indicatorId !== job.targetIndicatorId
                || !sameIds(script.requiredIndicatorIds, job.baseIndicatorIds)
                || !sameIds(script.requiredGeoresourceIds, job.georesourceIds)) {
                throw new Error('Script resource binding changed');
            }
            const target = dataManagementHelper.getScriptTargetIndicatorMetadata(script, indicators);
            const bases = dataManagementHelper.getScriptBaseIndicatorMetadataArray(script, indicators);
            const geos = dataManagementHelper.getScriptGeoresourceMetadataArray(script, georesources);
            const candidates = identifyMissingTimestampsForTargetIndicator(target, bases, geos);
            const targetDates = [...new Set(candidates)].filter(date => job.targetDates.includes(date)
                && (!(target.applicableDates || []).includes(date) || job.overwriteDates.includes(date)));
            return { script, targetDates };
        });
        // Retain the existing independent-first ordering within the explicit job binding.
        const targets = new Set(jobs.map(job => job.script.indicatorId));
        jobs.sort((a, b) => Number(a.script.requiredIndicatorIds.some(id => targets.has(id)))
            - Number(b.script.requiredIndicatorIds.some(id => targets.has(id))));
        let triggered = 0;
        for (const job of jobs) if (job.targetDates.length) {
            await processingEngineHelper.triggerDefaultComputationForTimestamps(job.script, job.targetDates, context);
            triggered++;
        }
        return { triggered };
    } finally {
        if (context) executionContext.close(context);
        checking = false;
    }
};

function sameIds(actual, expected) {
    return Array.isArray(actual) && actual.length === expected.length
        && new Set(actual).size === actual.length && actual.every(id => expected.includes(id));
}

function identifyMissingTimestampsForTargetIndicator(targetIndicatorMetadata, baseIndicatorsMetadataArray, georesourcesMetadataArray){
    var missingTimestampsArray = [];

    // inspect updateInterval and available timestamps of targetIndicator

    // compare availableTimestamps of targetIndicator to availableTimestamps of baseIndicators and availableTimePeriods of georesources
    // to find missing timestamps that can be computed on the basis of baseInicators and georesources

    // for baseIndicators the exact same timestamp must be present

    // for georesources there must be a 

    // as STOP goal simply use current date in order to prevent infinite loop for all future timestamps

    var existingTargetIndicatorTimestamps = targetIndicatorMetadata.applicableDates;

    // if any base indicator is present then we do not have to inspect georesource time periods
    if(baseIndicatorsMetadataArray != null && baseIndicatorsMetadataArray != undefined && baseIndicatorsMetadataArray.length > 0){
        missingTimestampsArray = findMissingTargetTimestamps_fromBaseIndicators(targetIndicatorMetadata, existingTargetIndicatorTimestamps, baseIndicatorsMetadataArray);
    }    
    else{
        missingTimestampsArray = findMissingTargetTimestamps_fromGeoresources(targetIndicatorMetadata, existingTargetIndicatorTimestamps, georesourcesMetadataArray);
    } 

    return missingTimestampsArray;
    
}

function findMissingTargetTimestamps_fromBaseIndicators(targetIndicatorMetadata, existingTargetIndicatorTimestamps, baseIndicatorsMetadataArray){
    var missingTimestampsArray = [];

    // CAN BE ARBITRARY|DAILY|WEEKLY|MONTHLY|HALF_YEARLY|YEARLY
    var updateInterval = targetIndicatorMetadata.metadata.updateInterval;

    // can be null/undefined or empty - otherwise sorted array of "YYYY-MM-DD"
    var existingTargetIndicatorTimestamps = targetIndicatorMetadata.applicableDates;

    // for base indicators only the exact dates and update interval are relevant
    if(existingTargetIndicatorTimestamps != undefined && existingTargetIndicatorTimestamps != null && existingTargetIndicatorTimestamps.length > 0){
        // take first timestamp and find any past and future date according to updateInterval

        missingTimestampsArray = appendMissingBaseIndicatorTimestamps(missingTimestampsArray, existingTargetIndicatorTimestamps, baseIndicatorsMetadataArray, updateInterval);
        
    }
    else{
        missingTimestampsArray = appendMissingBaseIndicatorTimestamps(missingTimestampsArray, missingTimestampsArray, baseIndicatorsMetadataArray, updateInterval);
    }

    return missingTimestampsArray;
    
}

function findMissingTargetTimestamps_fromGeoresources(targetIndicatorMetadata, existingTargetIndicatorTimestamps, georesourcesMetadataArray){
    var missingTimestampsArray = [];

    // CAN BE ARBITRARY|DAILY|WEEKLY|MONTHLY|HALF_YEARLY|YEARLY
    var updateInterval = targetIndicatorMetadata.metadata.updateInterval;

    // can be null/undefined or empty - otherwise array of "YYYY-MM-DD"
    var existingTargetIndicatorTimestamps = targetIndicatorMetadata.applicableDates;

    // for georesources we must align the updateInterval of targetIndicator and the availablePeriodsOfValidity for georesources
    if(existingTargetIndicatorTimestamps != undefined && existingTargetIndicatorTimestamps != null && existingTargetIndicatorTimestamps.length > 0){
        // take first timestamp and find any past and future date according to updateInterval

        missingTimestampsArray = appendMissingGeoresourceTimestamps(missingTimestampsArray, existingTargetIndicatorTimestamps, georesourcesMetadataArray, updateInterval);
        
    }
    else{
        missingTimestampsArray = appendMissingGeoresourceTimestamps(missingTimestampsArray, missingTimestampsArray, georesourcesMetadataArray, updateInterval);
    }

    return missingTimestampsArray;
}

function findEarliestCommonDate(baseIndicatorsMetadataArray){
    var earliestCommonDate;
    for (const baseIndicatorMetadata of baseIndicatorsMetadataArray) {
        if(baseIndicatorMetadata.applicableDates && baseIndicatorMetadata.applicableDates.length > 0){
            if (! earliestCommonDate){
                // the first value is the earliest as it comes sorted from Management API
                earliestCommonDate = baseIndicatorMetadata.applicableDates[0];
            }
            else{
                if((new Date(earliestCommonDate) < new Date(baseIndicatorMetadata.applicableDates[0]))){
                    earliestCommonDate = baseIndicatorMetadata.applicableDates[0];
                }
            }
        }
    }

    return earliestCommonDate;
}

function findLatestCommonDate(baseIndicatorsMetadataArray){
    var latestCommonDate;
    var USE_LATEST_POSSIBLE_BASE_INDICATOR_DATE_INSTEAD_OF_COMMON_DATE = JSON.parse(process.env.USE_LATEST_POSSIBLE_BASE_INDICATOR_DATE_INSTEAD_OF_COMMON_DATE);
    for (const baseIndicatorMetadata of baseIndicatorsMetadataArray) {
        if(baseIndicatorMetadata.applicableDates && baseIndicatorMetadata.applicableDates.length > 0){
            if (! latestCommonDate){
                // the last value is the latest as it comes sorted from Management API
                latestCommonDate = baseIndicatorMetadata.applicableDates[baseIndicatorMetadata.applicableDates.length - 1];
            }
            else{
                if(USE_LATEST_POSSIBLE_BASE_INDICATOR_DATE_INSTEAD_OF_COMMON_DATE){
                    if((new Date(latestCommonDate) < new Date(baseIndicatorMetadata.applicableDates[baseIndicatorMetadata.applicableDates.length - 1]))){
                        latestCommonDate = baseIndicatorMetadata.applicableDates[baseIndicatorMetadata.applicableDates.length - 1];
                    }
                }
                else{
                    if((new Date(latestCommonDate) > new Date(baseIndicatorMetadata.applicableDates[baseIndicatorMetadata.applicableDates.length - 1]))){
                        latestCommonDate = baseIndicatorMetadata.applicableDates[baseIndicatorMetadata.applicableDates.length - 1];
                    }
                }                
            }
        }
    }

    return latestCommonDate;
}

function anyBaseIndicatorHasNoApplicableDates(baseIndicatorsMetadataArray){
    for (const indicatorMetadata of baseIndicatorsMetadataArray) {
        if (! indicatorMetadata.applicableDates || indicatorMetadata.applicableDates.length == 0){
            return true;
        }
    }

    return false;
}

function appendMissingBaseIndicatorTimestamps(missingTimestampsArray, existingTargetIndicatorTimestamps, baseIndicatorsMetadataArray, updateInterval){

    if(anyBaseIndicatorHasNoApplicableDates(baseIndicatorsMetadataArray)){
        return [];
    }

    // var earliestCommonDate = findEarliestCommonDate(baseIndicatorsMetadataArray);
    // var latestCommonDate = findLatestCommonDate(baseIndicatorsMetadataArray);

    var overwritingBeginDate = getOverwritingBeginDate(existingTargetIndicatorTimestamps);

    // if(! earliestCommonDate || earliestCommonDate == null || !latestCommonDate || latestCommonDate == null){
    //     return [];
    // }

    // if (!existingTargetIndicatorTimestamps.includes(earliestCommonDate) || (TRIGGER_PAST_VALUES && new Date(earliestCommonDate) >= overwritingBeginDate)){
    //     missingTimestampsArray.push(earliestCommonDate);
    // }

    // var nextCandidateTimestamp = getNextFutureTimestampCandidate(earliestCommonDate, updateInterval);

    //  while((new Date(nextCandidateTimestamp) <= (new Date(latestCommonDate)))){
    //     if (!existingTargetIndicatorTimestamps.includes(nextCandidateTimestamp) || (TRIGGER_PAST_VALUES && (new Date(nextCandidateTimestamp) >= overwritingBeginDate ) )){
    //       missingTimestampsArray.push(nextCandidateTimestamp);
    //     }
                   
    //     nextCandidateTimestamp = getNextFutureTimestampCandidate(nextCandidateTimestamp, updateInterval);
    //  } 

    // iterate over all base Indicators and add all dates available
    let possibleDatesMap = new Map();
    for (const baseIndicatorMetadata of baseIndicatorsMetadataArray) {
        if(baseIndicatorMetadata.applicableDates && baseIndicatorMetadata.applicableDates.length > 0){            

            for (const dateCandidate of baseIndicatorMetadata.applicableDates) {
                if (!existingTargetIndicatorTimestamps.includes(dateCandidate) || (TRIGGER_PAST_VALUES && (new Date(dateCandidate) >= overwritingBeginDate ) )){
                    possibleDatesMap.set(dateCandidate, dateCandidate);
                }
                
            }
        }
    }

    missingTimestampsArray = Array.from(possibleDatesMap.keys());


    // filter out any timestamps that are not actually present in all participating indicator datatsets
    // because they cannot be computed anyway as their dates cannot be compared
    missingTimestampsArray = filterForCommonDates(missingTimestampsArray, baseIndicatorsMetadataArray);


    return missingTimestampsArray;
}

// filter out any timestamps that are not actually present in all participating indicator datatsets
// because they cannot be computed anyway as their dates cannot be compared
function filterForCommonDates(missingTimestampsArray, baseIndicatorsMetadataArray){
  let filteredTimestamps = missingTimestampsArray.filter(function(missingTimestampCandidate){
    for (const baseIndicatorsMetadata of baseIndicatorsMetadataArray) {
            if(! baseIndicatorsMetadata.applicableDates.includes(missingTimestampCandidate)){
                return false;
            }   
        }  
       return true;  
  });
    
    return filteredTimestamps;
}

function getOverwritingBeginDate(existingTargetIndicatorTimestamps) {
    var overwritingBeginDate;
    if (existingTargetIndicatorTimestamps && existingTargetIndicatorTimestamps.length > 0) {
        overwritingBeginDate = new Date(existingTargetIndicatorTimestamps[existingTargetIndicatorTimestamps.length - 1]);
    }
    else {
        overwritingBeginDate = new Date();
    }
    overwritingBeginDate.setDate(overwritingBeginDate.getDate() - NUMBER_OF_DAYS_FOR_PAST_TRIGGERING);
    return overwritingBeginDate;
}

function appendMissingGeoresourceTimestamps(missingTimestampsArray, existingTargetIndicatorTimestamps, georesourcesMetadataArray, updateInterval){

    var overwritingBeginDate = getOverwritingBeginDate(existingTargetIndicatorTimestamps);

    for (const georesourceMetadata of georesourcesMetadataArray) {

        // sorted array of 
        /*
            {
                "startDate": "2018-03-01",
                "endDate": "2018-03-06" // may be null
            }
        */
        var georesource_timePeriods = georesourceMetadata.availablePeriodsOfValidity;

        var earliestGeoresourceStartDate = getEarliestGeoresourceStartDate(georesource_timePeriods);
        // may be null to indicate that there is no actual end date, but the feature is valid forever
        var latestGeoresourceEndDate = getLatestGeoresourceEndDate(georesource_timePeriods);

            if (!existingTargetIndicatorTimestamps.includes(earliestGeoresourceStartDate) || (TRIGGER_PAST_VALUES && new Date(earliestGeoresourceStartDate) >= overwritingBeginDate)){
                missingTimestampsArray.push(earliestGeoresourceStartDate);
            }
            
            if (latestGeoresourceEndDate != null){
                // compute timestamps based on updateInterval until latestEndDate is reached
                var nextCandidateTimestamp = getNextFutureTimestampCandidate(earliestGeoresourceStartDate, updateInterval);

                while((new Date(nextCandidateTimestamp) <= (new Date(latestGeoresourceEndDate)))){
                    if (!existingTargetIndicatorTimestamps.includes(nextCandidateTimestamp) || (TRIGGER_PAST_VALUES && new Date(nextCandidateTimestamp) >= overwritingBeginDate) ){
                        missingTimestampsArray.push(nextCandidateTimestamp);
                    }
                    
                    nextCandidateTimestamp = getNextFutureTimestampCandidate(nextCandidateTimestamp, updateInterval);
                }
                
            }
            else{
                // compute timestamps based on updateInterval until current day is reached
                var nextCandidateTimestamp = getNextFutureTimestampCandidate(earliestGeoresourceStartDate, updateInterval);

                var today = new Date(Date.now());

                while((new Date(nextCandidateTimestamp) <= today)){
                    if (!existingTargetIndicatorTimestamps.includes(nextCandidateTimestamp) || (TRIGGER_PAST_VALUES && new Date(nextCandidateTimestamp) >= overwritingBeginDate)){
                        missingTimestampsArray.push(nextCandidateTimestamp);
                    }

                    nextCandidateTimestamp = getNextFutureTimestampCandidate(nextCandidateTimestamp, updateInterval);
                }

            }
    }

    return missingTimestampsArray;
}

function getEarliestGeoresourceStartDate(georesource_timePeriods){
    var earliestStartDate;
    for (const timePeriod of georesource_timePeriods) {
        if(! earliestStartDate){
            earliestStartDate = new Date(timePeriod.startDate);
        }
        else{
            var startDateCandidate = new Date (timePeriod.startDate);
            if(startDateCandidate < earliestStartDate){
                earliestStartDate = startDateCandidate;
            } 
        }
    }

    return formatDateAsString(earliestStartDate);
}

function getLatestGeoresourceEndDate(georesource_timePeriods){
    var latestEndDate;

    // if there are multiple end date entries then identify the latest
    // if there is any endDate == null/undefined then return null/undefined

    for (const timePeriod of georesource_timePeriods) {

        if(timePeriod.endDate == null || timePeriod.endDate == undefined){
            return null;
        }

        if(! latestEndDate){
            if(timePeriod.endDate){
                latestEndDate = new Date(timePeriod.endDate);
            }
            
        }
        else{
            if(timePeriod.endDate){
                var endDateCandidate = new Date (timePeriod.endDate);
            if(endDateCandidate > latestEndDate){
                latestEndDate = endDateCandidate;
            } 
            }            
        }

        if (latestEndDate === null){
            break;
        }
    }

    if (latestEndDate != null){
        latestEndDate = formatDateAsString(latestEndDate);
    }

    return latestEndDate;
}

// function isValidDate(candidateTimestamp){
//     try {
//         var date = Date.parse(candidateTimestamp);
//         var now = Date.now();

//         // for now simply check if candidate is not in the future of current execution
//         if(date > now){
//             return false;
//         }
//         return true;
//     } catch (error) {
//         console.error("candidateTimestamp value cannot be parsed as Date. Value was: '" + candidateTimestamp + "'");
//         return false;
//     }    
// }

function getNextFutureTimestampCandidate(referenceTimestamp, updateInterval){
    // var date = Date.parse(referenceTimestamp);
    var date = new Date(referenceTimestamp);

    switch (updateInterval) {
        case "DAILY":
            date.setDate(date.getDate() + 1);
            break;
        case "WEEKLY":
            date.setDate(date.getDate() + 7);
            break;   
        case "MONTHLY":
            date.setMonth(date.getMonth() + 1);
            break;  
        case "QUARTERLY":
            date.setMonth(date.getMonth() + 3);
            break;     
        case "HALF_YEARLY":
            date.setMonth(date.getMonth() + 6);
        break;
        case "YEARLY":
            date.setFullYear(date.getFullYear() + 1);
            break;   
        case "ARBITRARY":
            throw Error("Update interval is set to arbitrary. It is impossible to determine the next indicatorTimestamp");  
    
        default:
            throw Error("Update interval is set to arbitrary. It is impossible to determine the next indicatorTimestamp");
    }

    return  formatDateAsString(date);
}

function formatDateAsString(date){
    var dateString = "";
    dateString += date.getFullYear() + "-";

    var month = date.getMonth() + 1;
    if(month < 10){
        month = "0" + month;
    }

    var day = date.getDate();
    if(day < 10){
        day = "0" + day;
    }

    dateString += month + "-" + day;

    return dateString;
}

exports.triggerIndicatorComputationForMissingTimestamps = triggerIndicatorComputationForMissingTimestamps;
