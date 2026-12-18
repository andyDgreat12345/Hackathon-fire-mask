import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseDataEnvelope,parseStation,parseWarnings,parseFutianForecast,parseEonet,chinaTime,freshness} from '../../lib/operations/public-feed-parsers.mjs';
const station=readFileSync(new URL('./fixtures/station.js',import.meta.url),'utf8'),alarm=readFileSync(new URL('./fixtures/alarm.js',import.meta.url),'utf8'),forecast=readFileSync(new URL('./fixtures/forecast.js',import.meta.url),'utf8'),eonet=readFileSync(new URL('./fixtures/eonet.json',import.meta.url),'utf8');
assert.equal(parseStation(station).temperature_c,22.2);assert.equal(parseStation(station).relative_humidity_percent,66);
assert.equal(parseWarnings(alarm).active_shenzhen.length,0);assert.equal(parseWarnings(alarm).active_shenshan.length,0);assert.ok(parseWarnings(alarm).last_shenzhen_notice.text.includes('解除'));
assert.equal(parseFutianForecast(forecast).district,'福田区');assert.equal(parseFutianForecast(forecast).hours.length,22);assert.equal(parseEonet(eonet).events.length,0);
assert.equal(chinaTime('2026-11-24 13:00'),'2026-11-24T05:00:00.000Z');
assert.throws(()=>chinaTime('2026-11-31 00:00'));assert.throws(()=>chinaTime('2026-11-24 25:00'));
assert.throws(()=>parseDataEnvelope('try{var SZ121_szOssmo = {"date":"2026-11-24 13:00"};globalThis.pwned=true;}catch(e){}','SZ121_szOssmo'));
assert.equal(globalThis.pwned,undefined);assert.throws(()=>parseStation(station.replace('"u":66','"u":null')));assert.throws(()=>parseWarnings(alarm.replace('"subAlarm":[]','"subAlarm":null')));
assert.equal(freshness('2026-11-24T05:00:00Z',Date.parse('2026-11-24T05:40:00Z')),'stale');assert.equal(freshness('2026-11-24T05:20:00Z',Date.parse('2026-11-24T05:00:00Z')),'future');
console.log('17 feed parser, timestamp, no-active-warning, forecast/station distinction and no-eval assertions passed.');

assert.throws(()=>parseWarnings(alarm.replace(/\/\*@cdate:[^*]+\*\//g,'')),/missing_warning_source_timestamp/);
