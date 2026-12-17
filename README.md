# SnowDay Intel

[![CI](https://github.com/maherphine/snowday-intel-platform/actions/workflows/ci.yml/badge.svg)](https://github.com/maherphine/snowday-intel-platform/actions/workflows/ci.yml)
![Node 24](https://img.shields.io/badge/Node.js-24-347764)
![Measured line coverage](https://img.shields.io/badge/v1.0_line_coverage-78.47%25-22678b)

**How much can a rural bus route change a school closure estimate?** SnowDay Intel combines weather forecasts, state road observations and district notices in a local dashboard and an Android TV client.

[Try the storm simulator](https://maherphine.github.io/snowday-intel-platform/) · [20-second tour](https://github.com/maherphine/snowday-intel-platform/releases/download/v1.0.0/tour.mp4) · [Phone view](media/mobile.png) · [Engineering notes](DESIGN.md)

![Winter storm scenario with a fictional district](media/simulator.png)

Select **Winter storm**, then toggle **Include rural exposure**. The illustrative estimate moves from 69% to 61%. The simulator runs the same single-location exposure and weighting functions used by the server. It uses fictional inputs and skips live ingestion, district aggregation and publication review.

## What runs locally

- **Weather and roads** combine hourly NWS forecasts, radar, MoDOT corridors and modeled surface risk. Reports retain observation times. A missing road report leaves conditions unknown.
- **District watch** separates an official decision from the estimate for the next school day. A silent feed cannot establish that schools are open.
- **Forecast evaluation** records evidence and outcomes in SQLite, compares alternate forecast windows and tracks model performance. The estimate is experimental and has no established accuracy guarantee.
- **TV display** rotates weather, transport and school-day views. See the [Android TV build guide](tv/README.md).

![TV weather renderer with synthetic hourly conditions](media/tv.png)

## Run

Use Node.js 24 with npm. The demo and core tests use built-in modules. No API credentials or package installation are needed.

```sh
npm test
npm run coverage
npm run demo
```

Open http://127.0.0.1:8080/. The demo makes no feed requests. Run `npm run build:demo` after changing the scoring functions or artwork. GitHub Pages serves only the static files in `docs/`.

Alternatively, run the simulator with Docker.

```sh
docker build -t snowday-demo .
docker run --rm -p 127.0.0.1:8080:8080 snowday-demo
```

For the operational app, configure a contact user agent following [.env.example](.env.example) in your shell and run `npm start`. Open http://127.0.0.1:8091/ or append `?tv` for the TV view. This starts network polling and writes local data. Set `NO_FETCH=1` to disable polling. Keep the service local. Review [security precautions](SECURITY.md) before enabling integrations.

## Scope and evidence

Francis Howell in Missouri is the reference district. This independent project has no district affiliation. District-specific sources, boundaries, school calendars and time-zone assumptions need review before adapting the project. Always check official school and travel notices.

The public edition includes source code and selected public facts. It excludes operational databases, private messages, deployment settings, signed apps and bulk news archives. Historical GRIB decoding requires Python, ecCodes and separate weather files. The coverage badge records the initial Node 24 test run over loaded files. It excludes Android builds and offline Python validation.

AI coding assistants supported implementation, testing and documentation. The core scoring path is deterministic. Optional language model analysis is separate.

[Architecture, methodology and incident review](DESIGN.md) · [Feedback](CONTRIBUTING.md) · [All rights reserved](LICENSE)
