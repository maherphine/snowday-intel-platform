# District decisions and announcement timing

This is a synchronous, read-only research module. Run `node --test decision/index.test.mjs` from the project root. The exported `decision(rows, state, nowMs)` never changes a public prediction or writes an outcome. A null value means insufficient evidence, an unsupported forecast, or a gate failure. It does not mean 0%.

## Evidence and time

The input combines the current archive's replay rows enriched with the verified district outcome and the regional review rows. Days and cutoffs use Central time. Times must include an offset or Z. Only past school dates enter the model. No date after the local day or on the current local day can contribute. Rows with a future confirmation date are excluded. Eligibility assumes the importer has already checked the schedule, weather cause, provider, first disclosure, publication delay, and provenance. When replaying a historical decision, provide an archive snapshot available at that date.

Each district contributes one event per date. Reversals, retractions, flagged corrections, contradictory labels and inconsistent announcement times do not become training evidence. A later confirmation timestamp cannot substitute for a missing first public disclosure. The raw comparison counts can include verified historical dates with no known disclosure time. These dates never enter timing or probability estimation. Unknown or unreported days never become negatives. Weather AMI and full weather closures count as positive. Open, delayed and early-release days count as continued in-person instruction for this binary target.

Only the core group of neighbors is pooled. The broader regional archive is for context. A regional report without a district-specific forecast can support timing if its first disclosure was verified, but cannot be assigned FHSD weather. Comparisons show matched-day counts and predictions at the same reference risk, not a district ranking.

## Hierarchical model

The matching cohort uses the latest elapsed replay horizon from 3 PM through 4:30 AM. Separate live-v2 and reconstructed NDFD cohorts prevent duplicate cases. Prefer live-v2 when it passes the sample gate. Every forecast must have been issued and available by the selected cutoff, strictly before disclosure. Cases with an announcement already made at the current relative clock time are out of the risk set.

A logistic model starts from frozen v2 weather log odds, adding a regional intercept, a district deviation and a tenure deviation nested within district. Each effect uses a finite prior at −2, −1, 0, 1, 2 standard units with weights proportional to exp(−z²/2). Scales are 0.50, 0.40 and 0.25 log odds respectively. These explicit assumptions favor modest changes. A calendar date has combined likelihood weight one across all reporting districts, which partially discounts shared weather. Each finite grid is summed in log space, integrating sibling groups. This is a weighted Bayesian model with fixed prior scales. The 90% equal-tail posterior interval reflects these assumptions and the selected cases only. See the [Stan discussion of hierarchical logistic regression](https://mc-stan.org/docs/2_27/stan-users-guide/hierarchical-logistic-regression.html) for the general partial-pooling principle.

District-only sets the tenure deviation to zero in the fitted hierarchy. The displayed tenure effect is the percentage-point difference from that value. District history survives a handoff. Unknown or insufficiently represented leadership terms start with no added adjustment. The tenure table in leadership.mjs is authoritative. Staffing, forecast error, AMI policy, route changes and weather trends can coincide with leadership transitions. This model cannot identify personal decision-making or establish causation.

## Announcement windows

The model conditions on no known prior announcement. Four Central windows cover 3–9 PM the prior day, 9 PM–midnight, midnight–5 AM and 5–9 AM. Only the remaining part of a window counts. The event is the first verified announcement. A later announcement after 9 AM is right-censored at 9. Missing disclosure time is unknown and excluded rather than treated as censored.

Each interval fits a closure hazard, then an alternate announcement hazard conditional on no closure. These have baseline probabilities 0.125 and 0.20 before regional and district effects. Timing omits the tenure effect to conserve sparse data. Survival is multiplied by the probability of neither event. An interval's weather closure probability equals survival through earlier intervals times the closure hazard. Earlier intervals cannot be counted again. Hazard is for any first decision. Window probabilities do not sum to 100% because delayed or open announcements and censoring consume the remainder. This is a historical timing distribution, separate from the weather-conditioned probability. Never multiply the two estimates.

## Release limits

Each district sample requires 20 cases, at least five per class, two winters and disruptions across four weeks. Tenure changes need 12 matched cases with at least three per class. Timing stops when fewer than five district observations remain at risk. These are computational safeguards, not proof of calibration. Live predictions require a current v2.0 or v2.1 forecast. A recorded decision freezes this research output. Conflicting or incomplete reporting can still hide decisions.

Public archives preferentially preserve closures. Even many verified positives cannot establish a true base rate without representative open days, and missing times can further bias timing. Multiple dates in one storm are dependent. Use blinded out-of-winter comparisons and representative, source-verified negatives before considering any operational change. No automatic promotion is provided.
