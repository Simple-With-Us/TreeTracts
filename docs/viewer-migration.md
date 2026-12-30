# Viewer Migration

TreeTracts is taking over the farm tools in stages.  The [current viewer and packer](https://github.com/Simple-With-Us/Personal-Site/tree/443f09ab11279e046ec95e95a5e4ca94e95097a2/farm) remain the release source.  The live map has its own protected deployment outside the portfolio site.  Merging a tool here does not publish a map.

## Photo Preparation

The first transfer includes the existing `farm/prepare_photos.py` and synthetic tests from `tests/farm_prepare_photos.py` at the revision above.  The test filename now supports standard discovery.  Use the [preparation instructions](../README.md#prepare-existing-photo-layers) with trusted local inputs.  The tests generate their own tiles, check the exact JPEG bytes and seams and exercise the failure cases.  A skipped photo suite means the optional image dependencies still need verification.

```sh
python3 -B -m unittest discover -s tests -p test_prepare_photos.py -v
```

## Before Switching the Publisher

- Compare the viewer, packer, export generator, supporting scripts and browser tests with the same current source revision.  Check the Python dependencies, isolated browser dependencies and narrow layouts.  Record skipped cases separately.
- Keep imagery, models, real measurements, review files and access settings outside Git.  Prepare a complete protected release and verify every referenced photo, height layer, contour and export against its manifest.  Check that the page, data and download index identify the same build.
- Test the canonical `/familyfarm/` route, the legacy root and the distinct `/waldrop/` route on the applicable hosts.  Verify mixed case, missing and trailing slashes, old photo links, query strings and fragments through redirects and unlock.  Check that one property cannot load another property's data.
- Verify locked and unlocked behavior on each host independently.  Check direct requests, including HEAD and byte ranges, for protected assets and downloads.  Verify logout, back navigation and cache behavior.  Repeat with the actual protected deployment because local browser tests use substitute assets.
- Stage a complete previous release for rollback and verify it before changing the publisher.  Keep the existing source and stable links available until the replacement and rollback both pass.
