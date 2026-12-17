"""Run with the project-local ecCodes installation and the NOAA cache."""
import unittest
from pathlib import Path
from decode import ec, sample

SITES = [
    ("St. Charles", 38.7881, -90.4974),
    ("New Melle", 38.7103, -90.8799),
    ("Defiance", 38.6303, -90.7812),
    ("Weldon Spring", 38.7134, -90.6893),
]


class ForecastGrid(unittest.TestCase):
    def test_coordinate_and_packed_values_agree(self):
        cache = Path(__file__).parent / ".cache"
        for prefix, field in [("YEUZ98", "temp"), ("YSUZ98", "snow"), ("YZUZ98", "iceaccum")]:
            with self.subTest(field=field):
                path = next(iter(sorted(cache.glob(prefix + "_KWBN_*"))), None)
                if not path:
                    self.skipTest("No cached " + field + " grid")
                with path.open("rb") as stream:
                    for _ in range(2):
                        message = ec.codes_grib_new_from_file(stream)
                        if message is None:
                            break
                        try:
                            grid = ec.codes_get(message, "md5GridSection")
                            indices, packed, values = sample(message, grid, field, SITES)
                            if grid == "40231fdcf6da3e44c351f1efb0250c8a":
                                self.assertEqual(indices, [1537066, 1528473, 1522042, 1530625])
                                self.assertEqual(packed, [1537066, 1528473, 1521712, 1530289])
                            for (_, lat, lon), value in zip(SITES, values):
                                cell = ec.codes_grib_find_nearest(message, lat, lon % 360)[0]
                                self.assertAlmostEqual(cell["value"], value, places=6)
                        finally:
                            ec.codes_release(message)


if __name__ == "__main__":
    unittest.main()
