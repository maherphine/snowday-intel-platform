# From a forecast to a school decision

```mermaid
flowchart LR
  A[NWS forecasts] --> B[Time and coverage checks]
  B --> C[Exposure by location]
  C --> D[Scenario weights]
  D --> E[Challenge and publication review]
  F[MoDOT reports] --> G[Road context and stress tests]
  G --> E
  H[District notices] --> I[Decision and date matching]
  I --> E
  E --> J[Local dashboard]
  E --> K[TV snapshot]
  I --> L[(SQLite history)]
  E --> L
  L --> M[Replay and evaluation]
```

## The baseline

[model.mjs](model.mjs) uses morning snow, freezing precipitation, temperature, winter wording and a rural modifier. Snow contributes up to 75 exposure points with a discount above freezing. Ice adds 55 points. The rural adjustment adds eight when snow or ice is present. The score caps at 100. Combining 60% of the district mean with 40% of the maximum retains a localized hazard signal.

For exposure fraction x, limited and widespread disruption get weights proportional to (1 − x)² and x². Localized disruption gets the remaining weight. [engine.mjs](engine.mjs) validates the total and blends fixed 2%, 35% and 90% assumptions. These are design choices. Historical validation has yet to establish calibration.

[publication.mjs](publication.mjs) separates official and reported decisions, baseline review and experimental alternatives. The [road recovery model](road-recovery.mjs) estimates residual hazards. Air temperature and state routes cannot establish pavement temperature, treatment or safety at a bus stop. The simulator omits these additional stages.

## Incident review

An evening snowfall could end before the morning scoring window, leaving a low baseline despite uncleared roads. Sparse closure feeds made it harder to tell whether a decision had already occurred. The two problems need separate checks.

1. Compare the prior evening plus morning trial with the morning baseline. Retain both forecasts with their issue times. A gap warrants review even if the morning looks clear.
2. Preserve report age independently from the last successful poll. A fresh download can carry old road data. Surface a feed outage separately from a successful empty check.
3. Keep the official action visible for its effective day and assess the next eligible date independently. Distinguish remote learning, full closure, delay and open outcomes.

## How to evaluate a change

Freeze each forecast before the first announcement. Group by storm and hold out later winters to avoid scoring adjacent observations from one storm as independent successes. Compare a seasonal baseline with the existing and candidate models on identical dates. Report sample sizes, Brier score, reliability by probability band, missed closures and false alarms. Keep inferred open days separate and repeat without them. Retrospective weather can explain errors but cannot replace forecasts available at decision time.

## Data boundaries

Public source links and derived facts support reproducibility. The district boundary uses Census geography. NWS and MoDOT data are retrieved at runtime. External publishers retain rights to their content. Review provider terms before collecting or redistributing records. The regional report and notice arrays start empty. A fresh checkout cannot reproduce an operator’s accumulated history.
