# FHSD weather impact and revision audit

Call `impact(db,state,nowMs)` with an open history database and the same state used by the dashboard. It performs read-only queries and no network requests. Run `node --test impact/index.test.mjs` for the isolated fixtures.

## Transport checkpoints

The timeline uses district-local time. At 8 PM the previous day and midnight, the snow window is the prior four hours. Later checkpoints show cumulative snow forecast since midnight. These estimates prorate multi-hour grid amounts. They are not measured snow depth. At each checkpoint, `low` is the lowest available point temperature for the hour, `snow` is the maximum accumulation among points, and `peak` identifies the site with the highest existing exposure score. These three extremes can occur at different sites. The risk category requires all four locations and uses the existing cutoffs of 25 and 65. A past checkpoint requires a weather snapshot taken on or before that checkpoint within 30 minutes. Failed and missing inputs are never filled with later observations.

A possible refreeze flag requires forecast rain, drizzle, sleet, snow, showers or ice pellets above freezing followed within four hours by forecast air temperature at or below freezing. This includes low-chance forecast wording. It cannot establish water on the pavement, ice, actual surface temperature, treatment, or passability. Loss of earlier hours from the NWS feed reduces detection. Zone flags examine the prior evening through 8 AM. The road context associates Route D, MO 94 and Route DD with New Melle, Defiance and Weldon Spring respectively for regional comparison. Actual route assignments and plow activity remain unverified. A clear report is never interpreted as evidence of treatment. No available surface-temperature sensor is assumed.

## Terrain

Elevations are rounded interpolations at the exact input coordinates from [USGS EPQS](https://www.usgs.gov/faqs/how-accurate-are-elevations-generated-elevation-point-query-service-national-map), retrieved December 14, 2026. They do not represent entire road profiles. Locations and source rasters are linked below. Recheck the data if locations change. St. Charles is an external comparator.

| Point | Feet | USGS 3DEP raster |
|---|---:|---|
| St. Charles | 571 | [119597](https://epqs.nationalmap.gov/v1/json?x=-90.4974&y=38.7881&units=Feet&wkid=4326&includeDate=true) |
| New Melle | 767 | [20267](https://epqs.nationalmap.gov/v1/json?x=-90.8799&y=38.7103&units=Feet&wkid=4326&includeDate=true) |
| Defiance | 521 | [49255](https://epqs.nationalmap.gov/v1/json?x=-90.7812&y=38.6303&units=Feet&wkid=4326&includeDate=true) |
| Weldon Spring | 538 | [39380](https://epqs.nationalmap.gov/v1/json?x=-90.6893&y=38.7134&units=Feet&wkid=4326&includeDate=true) |

## Revision accounting

History is limited to the current district and target date. Headline deltas are percentage points and reset at model version changes. Model revisions are differences in mean snow inches across the same four points, midnight through 9 AM. The 6, 12 and 24 hour baselines use the latest collection at or before each cutoff, within the preceding hour. These are collection times, not assumed numerical model initialization times. Baseline stamps are included. Missing baselines stay null. On a recorded outcome, later guidance and forecasts are excluded. An outcome with unknown timing suppresses revision comparisons.

## Monte Carlo sensitivity

The sample includes NWS and at least two fresh complete numerical forecasts from the guidance adapter. Each of 10,000 deterministic draws picks two distinct forecasts uniformly and linearly interpolates their temperature lows and snowfall with one random weight shared across the four locations. NWS phase flags and rural classifications remain fixed. The existing exposure, geographic blend and three scenario assumptions yield a score per draw. The bands count low, elevated and high exposure draws. Snow quantiles refer to the four-point mean.

These percentiles summarize an assumed interpolation scheme. The inputs are correlated deterministic forecasts, not a calibrated probability distribution. The draws cannot represent outcomes outside the supplied weather range. Increasing the number of draws does not increase independent evidence. The seed keeps equivalent inputs reproducible. This audit never modifies the headline score, official decisions or training records.
