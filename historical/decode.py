"""Offline NDFD extraction only. See graphical.weather.gov/docs/grib_design.html."""
import sys
import json
from pathlib import Path
from datetime import datetime, timedelta, timezone
sys.path.insert(0, str(Path(__file__).parent / ".deps"))
import eccodes as ec

spec = {
    (0, 0, 0): ("temp", "K"),
    (0, 1, 29): ("snow", "m"),
    (0, 1, 227): ("iceaccum", "kg/m2"),
}
known = {}


def sample(g, grid, field, locations):
    # ecCodes returns geographic indices in consistent left-to-right order.
    # Random access to the packed values follows the file's scan order.
    # NDFD's alternating-row Lambert grid reverses each odd row.
    mode = ec.codes_get(g, "scanningMode")
    width = ec.codes_get(g, "Nx")
    key = (grid, field, mode, width, tuple((p[1], p[2]) for p in locations))
    if key not in known:
        sites = ec.codes_grib_find_nearest_multiple(
            g, False, [p[1] for p in locations], [p[2] % 360 for p in locations])
        if len(sites) != len(locations) or any(c["distance"] > 4 for c in sites):
            raise ValueError("Unverified grid coverage")
        indices = [c["index"] for c in sites]
        cells = indices.copy()
        if ec.codes_get(g, "alternativeRowScanning"):
            if ec.codes_get(g, "jPointsAreConsecutive"):
                raise ValueError("Unsupported alternating column scan")
            for i, index in enumerate(indices):
                row, col = divmod(index, width)
                if row % 2:
                    cells[i] = row * width + width - 1 - col
        check = [c["value"] for c in sites]
    else:
        indices, cells = known[key]
        check = None
    values = list(ec.codes_get_elements(g, "values", cells))
    if check is not None and any(abs(a - b) > 1e-6 for a, b in zip(values, check)):
        raise ValueError("Cell values disagree with ecCodes geographic lookup")
    known[key] = (indices, cells)
    return indices, cells, values


def decode(g, job, locations):
    def get(k):
        return ec.codes_get(g, k)

    def stamp(prefix):
        return datetime.strptime(f"{get(prefix+'Date')}{get(prefix+'Time'):04}", "%Y%m%d%H%M").replace(tzinfo=timezone.utc)

    field, unit = spec[get("discipline"), get("parameterCategory"), get("parameterNumber")]
    if field != job["field"] or get("gridType") != "lambert":
        raise ValueError("Unexpected NDFD parameter or projection")
    end = stamp("validity")
    start = end
    if field != "temp":
        if get("indicatorOfUnitForTimeRange") != 1 or get("lengthOfTimeRange") != 6:
            raise ValueError("Unexpected accumulation window")
        start -= timedelta(hours=6)
    if end.timestamp() < job["start"] or start.timestamp() >= job["end"]:
        return
    grid = get("md5GridSection")
    indices, cells, values = sample(g, grid, field, locations)
    if any(v == get("missingValue") for v in values):
        raise ValueError("NDFD missing value")
    print(json.dumps(dict(issued=stamp("data").isoformat(), start=start.isoformat(),
                          end=end.isoformat(), field=field, unit=unit, grid=grid,
                          cells=cells, coordinateCells=indices, values=values,
                          decoder="ndfd-coordinate-v2", job=job.get("key")), allow_nan=False))


if __name__ == "__main__":
    config = json.load(sys.stdin)
    for job in config.get("jobs", [config]):
        with open(job["file"], "rb") as fh:
            while True:
                msg = ec.codes_grib_new_from_file(fh)
                if msg is None:
                    break
                try:
                    decode(msg, job, config["locations"])
                finally:
                    ec.codes_release(msg)
