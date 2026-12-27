# TreeTracts Repository Setup

TreeTracts starts with an independent farm package format.  The included Meadow Bend boundary is fictional and carries no inventory.  See the [package reference](../farm-format.md) for the checker and tests.

The live viewer, existing routes, imagery and deployment configuration stay in place.  A future migration must verify the old links, mobile and desktop controls, and the behavior of farms with missing layers before switching the publisher.

The checker limits each JSON read before decoding and keeps package names and error messages on one terminal line.  The tests exercise both size boundaries and the actual command-line output.

Stone Creek adds a separate synthetic contour layer whose source dates span two months.  The optional `end_date` preserves the full range without changing single-day layers.

## Verification

On December 26, 2026, I ran the following commands on Linux with Python 3.14.4 and on macOS with Python 3.15.2.  The Mac run used a temporary copy of the checker, tests and both packages on a case-insensitive volume.

```sh
python3 -B scripts/check_farm.py examples/meadow-bend
python3 -B scripts/check_farm.py examples/stone-creek
python3 -B -m unittest discover -s tests
```

| Check | Linux | macOS |
| --- | --- | --- |
| Meadow Bend | Valid, revision 1, exit 0 | Valid, revision 1, exit 0 |
| Stone Creek | Valid, revision 1, exit 0 | Valid, revision 1, exit 0 |
| Test suite | 22 tests in 0.505 s, OK | 22 tests in 0.822 s, OK |

The date cases include a leap day, equal endpoints, a range crossing New Year and invalid or missing endpoints.  The shared-file test checks that two areas referencing one boundary parse it once per run and that a later invocation rejects a broken replacement.  These checks cover local packages only.  Viewer integration and field accuracy require separate verification.
