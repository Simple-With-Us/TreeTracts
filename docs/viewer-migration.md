# Viewer Migration

TreeTracts took over the farm site in stages.  The live map has its own protected deployment outside the portfolio site.  Merging here does not publish a map.

| Part | Where it is now |
|---|---|
| Shared map, report on the map, PIN page and lock | `viewer/`, live from here |
| Full report:  page, data, packer, download tables | `farm/`, copied from [Personal-Site at `6ca7eb8`](https://github.com/Simple-With-Us/Personal-Site/tree/6ca7eb84d1cec149bec5a595579338c0dbe27813/farm) |
| Browser tests of the full report | `tests/farm-e2e/` |
| Rules of the web server, release and rollback tools | not here yet |
| Photos, height pictures, contours, the numbered squares, the water page, the PDF, real link names, server settings | kept outside Git |

The files in `farm/` are unchanged copies, apart from paths in its notes and tests.  Two differ on purpose.  `farm/prepare_photos.py` is the newer version described below.  `farm/edition.py` is new and does what the release tools did by hand.  Packed with the photo list of the live edition, `farm/` gives the same page and the same 54 data files as that edition, byte for byte.

## Photo Preparation

The initial import came from Personal-Site at `443f09ab`.  The two repositories now differ.  During [PR #2](https://github.com/Simple-With-Us/TreeTracts/pull/2), TreeTracts changed `farm/prepare_photos.py` to stream one date at a time with `read_dates` and `read_object`.  It checks all three layouts before writing, uses `valid_number` to reject invalid bounds with `ValueError` before mixed arithmetic, and rejects JPEG APP1 and comment markers even when Pillow omits decoded metadata.  The photos of the live edition were prepared with the Personal-Site version.

TreeTracts renamed `tests/farm_prepare_photos.py` to `tests/test_prepare_photos.py` for standard discovery and expanded the tests.  The child process keeps the parent’s import paths, and the optional suite skips when Pillow or WebP is unavailable.  Use the [preparation instructions](../README.md#prepare-existing-photo-layers) with trusted local inputs.  The tests generate their own tiles, check the exact JPEG bytes and seams and exercise the failure cases.  A skipped photo suite means the optional image dependencies still need verification.

```sh
python3 -B -m unittest discover -s tests -p test_prepare_photos.py -v
```

## Public Map and Protected Report

The [shared map](../viewer/README.md) is separate from the detailed report.  Before a host opens the map to everyone:

- List every public file with its digest and serve only those without a PIN.  Look for measurements, positions and counts of trees, camera data, contact details and server paths in each of them.
- Ask for the report and all of its files, at their current and older addresses, without a PIN.  Include HEAD, byte ranges and conditional requests.  Only the entry page may come back.
- If the [report opens on the map](../viewer/README.md#report-on-the-public-map), ask for its script, its data and each of its layers in the same way, also with a query, with encoded and climbing paths and with names that don’t exist.  None may come back without the PIN, and no answer may be kept by a cache.  Then lock in one window and check that no other window shows or gets any of it.
- Open every entrance in mixed case, with and without a trailing slash, and check which land is in view.
- Follow old saved links with their query and fragment through the PIN to the same view of the report.

## Before Switching the Publisher

- Compare the viewer, packer, export generator, supporting scripts and browser tests with the same current source revision.  Check the Python dependencies, isolated browser dependencies and narrow layouts.  Record skipped cases separately.
- Keep imagery, models, real measurements, review files and access settings outside Git.  Prepare a complete protected release and verify every referenced photo, height layer, contour and export against its manifest.  Check that the page, data and download index identify the same build.
- For a publisher switch with unchanged content, reuse the exact WebP overviews from the published edition and the matching private `photos.json` input to the packer.  Verify each date’s overview path, dimensions and SHA-256 against that edition.  Stop if an original is missing or any reference or digest differs.  The preparer re-encodes WebP with the local Pillow and libwebp builds, so even identical inputs can produce different filenames and manifest entries.
- Keep any rebuild in a separate private directory.  Record the encoder versions, compare the old and new paths, digests, dimensions and decoded pixels for each date, and identify every changed manifest entry and downstream file.  Verify that all other files and tile positions are unchanged.  Keep the current publisher on any difference, even if the decoded pixels match.
- Compare every full-resolution tile under `photos/base` with the currently published edition for the same property and date.  Match the JPEG bytes by SHA-256 and the position and extent by `x`, `y`, `w` and `h`.  Check both directions for missing, duplicated or extra tiles.  Stop the switch on any difference and retain the current edition.
- Compare the complete file inventories of the staged and published editions in both directions.  Require byte-identical copies of every other published file, including the page and its compressed copy, download index, overviews, manifests, observations, height layers, contours and exports.  Record every addition, removal and changed digest for review.  Keep the current publisher on any difference.  The [photo rollout](https://github.com/Simple-With-Us/Personal-Site/blob/443f09ab11279e046ec95e95a5e4ca94e95097a2/docs/rollouts/2026-12-24-farm-photo-loading.md) and [January update](https://github.com/Simple-With-Us/Personal-Site/blob/443f09ab11279e046ec95e95a5e4ca94e95097a2/docs/rollouts/2026-12-25-farm-january-detail.md) document earlier comparisons.  This migration introduces no content changes.
- Test the canonical `/familyfarm/` route, the legacy root and the distinct `/waldrop/` route on the applicable hosts.  Verify mixed case, missing and trailing slashes, old photo links, query strings and fragments through redirects and unlock.  Check that one property cannot load another property's data.
- Verify locked and unlocked behavior on each host independently.  Check direct requests, including HEAD and byte ranges, for protected assets and downloads.  Verify logout, back navigation and cache behavior.  Repeat with the actual protected deployment because local browser tests use substitute assets.
- Stage a complete previous release for rollback and verify it before changing the publisher.  Keep the existing source and stable links available until the replacement and rollback both pass.
