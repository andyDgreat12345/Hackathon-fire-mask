# Retrieved public source feeds

Acquired from actual public HTTPS responses on November 23, 2026 (Los Angeles), November 24 in China. No simulated numerical values were inserted. Artifacts are in this directory; application source was not edited.

## Working fixed URLs

| ID | URL | Data type / scope |
| --- | --- | --- |
| station | https://weather.121.com.cn/data_cache/szWeather/szOssmo.js | Official Shenzhen Futian national basic weather station observation |
| warnings | https://weather.121.com.cn/data_cache/szWeather/alarm/szAlarm.js | Official active Shenzhen and Shenshan warnings, plus historical notice text |
| forecast | https://weather.121.com.cn/data_cache/szWeather/fenquyubao/MESISarea_ft.js | Official Futian district hourly forecast |
| eonet | https://eonet.gsfc.nasa.gov/api/v3/events?category=wildfires&status=open&days=30&bbox=111.5,24.5,116.5,21.5&limit=25 | NASA curated regional open wildfire-event context, 30-day window |

The official portal https://weather.sz.gov.cn/v2/ labels the station **深圳福田国家基本气象站**. Its `js/index2-pc.js?v=1.8` requests the three weather data files through `szqbl.getJSON`. `/g/js/szqbl.min.js?v=2.1.0` resolves relative data names to `https://weather.121.com.cn/data_cache/`. The dedicated official warnings page uses the same warning endpoint. These are ordinary unauthenticated files used by the public government website, not a private 119 interface.

The station snapshot has observation time **2026-11-24 13:00 China**: 22.2 °C, relative humidity 66%, rain in prior 24 hours 4.5 mm, wind direction 345°. Raw `wf=4.2`; the official homepage converts this using m/s Beaufort thresholds, so the provided parser records the unit inference explicitly. Do not invent station coordinates or present this station as the exact weather at every building. `v=30` is not wind speed and is not used.

The forecast snapshot has 22 hourly points for **福田区**, published **2026-11-24 10:11:25 China**, valid from November 24 noon to November 25 09:00. These are forecasts, not measurements. Retain the source's `wspeed` raw until its unit contract is established. Its field `r` is not documented rainfall in mm here and must not be used as such.

## Active warning handling

At retrieval, `subAlarm=[]` and `sshzqAlarm=[]`: **zero current Shenzhen / Shenshan warnings in this source**. `alarmInfo` is the cancellation of the orange forest-fire warning on **November 13 at 23:00 China**. Do **not** show it as a current orange warning. `alarmDate` is the historical notice time, while the `@cdate` comment is generation time of the cache file. Preserve both. `xgAlarm` currently contains a Hong Kong strong monsoon signal; it is excluded from Shenzhen counts.

Current warnings should come solely from the active arrays. The snapshot parser preserves the last notice under `last_shenzhen_notice`, with an explicit interpretation. A stale cache cannot establish that no warnings are active now.

NASA EONET returned an empty `events` array in the chosen Guangdong-region box. Its empty set is not proof of no fires. Do not merge those events into building/indoor incidents or make a 119 coverage claim.

## Parser and provenance artifacts

- `PUBLIC-FEEDS.json`: normalized snapshots, source authority and exact URLs, fetched time, source times, SHA-256 and byte count for each raw response.
- `public-feed-parsers.mjs`: pure parser functions: `parseStation`, `parseWarnings`, `parseFutianForecast`, `parseEonet`, `chinaTime`, `freshness`, and the fixed `FEED_URLS` map.
- `test-public-feed-parsers.mjs`: 17 assertions passed against actual captures, including no active warnings, timestamp conversion, invalid numeric inputs and no code execution.
- `station.js`, `alarm.js`, `forecast.js`, `eonet.json` and respective headers preserve the upstream bytes for provenance.
- `homepage.html`, `homepage-data.js`, `szqbl.js`, `warnings.html`, `warnings.js` preserve source discovery evidence.

Weather files are `try{ var NAME = {JSON};}catch(e){}` wrappers, with known variable names. **Never evaluate them.** The parser only accepts the expected envelope and uses `JSON.parse`, enforcing maximum size, required fields, district, numeric ranges and timestamps. Extra executable code is rejected. The official JavaScript itself uses eval; Firemask must not copy that behavior.

China timestamps lack an offset in the payload. Convert them explicitly as UTC+08:00. Display source time and retrieval time separately. Suggested conservative freshness policy: station observation age no more than 30 minutes; warning cache generation no more than 30 minutes; forecasts no more than 6 hours since issue, with each point's validity time shown. These are Firemask display policies, not government-certified service levels. If time is missing, malformed or in the future beyond a small clock-skew allowance, withhold current status. A previously successful snapshot may be shown as **saved/stale**, never called live.

Use fixed allowlisted URLs, timeout and response-byte limits, and redirects disabled. A website may change this file format; parser failures should mark the source unavailable, not produce zeros. Check source headers/cache generation because an HTTP 200 can contain stale values. Refresh modestly (e.g. 5-minute polling), not on every animation frame.

## Failed / unavailable paths and limits

Open-Meteo requests timed out on this Mac both directly and through the existing proxy. No fabricated fallback weather was substituted; the government weather feeds above solve the immediate data need. The Shenzhen open-data portal offers meteorological datasets, but authenticated API access/keys have not been established. No 119 dispatch contract, real agency alarm stream, or government certification was obtained. Public government data and scientific datasets are legitimate source inputs; that does not make Firemask officially endorsed, emergency-certified, or accurate at the apartment level.
