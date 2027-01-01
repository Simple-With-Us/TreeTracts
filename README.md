# TreeTracts

TreeTracts maps tree farms in East Texas.  Explore aerial photographs, compare dates and inspect the evidence behind tree height and health observations on the [live family farm map](https://treetracts.com/familyfarm/).

## What’s Here

| Folder | What it holds |
|---|---|
| [`viewer/`](viewer/README.md) | The map everybody can open, the report on it, the PIN page and the lock |
| [`farm/`](farm/README.md) | The full report of the family farm:  page, data, packer and download tables |
| `scripts/`, `examples/` | The checker for farm packages and two made-up farms |

This repository also defines a portable farm package for the web map and a planned iPhone app.  Each property has a separate folder with a manifest and boundary files.  A farm can start with one boundary and add dated photos, observations or terrain later.

The [shared map](viewer/README.md) shows imagery, terrain and drainage of several properties and links to a protected report.  The [full report](farm/README.md) has more photo dates, comparisons and downloads, behind the PIN.  Merging here has no effect on a published map until a host takes it over.

## Prepare Existing Photo Layers

The optional [photo preparer](farm/prepare_photos.py) handles the three dated base layers used by the existing viewer.  It expects the viewer’s tile list with the IDs `dec`, `feb` and `jan`.  Each tile has frame coordinates `x`, `y`, `w`, `h` and base64 JPEG data in `d`.  This input is separate from the portable farm package format.

Use Python with Pillow 10 or later and WebP support.  Keep source images and output outside the checkout.  Choose a new destination under a private directory you own (mode `0700` on Unix).  On Unix, restrict new files to your account for this run.

```sh
(umask 077 && python3 farm/prepare_photos.py /private/path/tiles.json /private/path/output)
```

The tool writes `photos.json`, the original JPEG bytes and WebP overviews under the destination.  Use the overviews for orientation only.  Treat every output as private.  Even a failed run can leave original images behind.  Secure partial output and choose a fresh destination before retrying.  The tool preserves source bytes and cannot guarantee removal of identifying information.  The [migration checklist](docs/viewer-migration.md) tracks what remains before switching the live viewer.

## Try the Examples

Use Python 3.11 or later.  The checker needs only the standard library.

```sh
python3 scripts/check_farm.py examples/meadow-bend
python3 scripts/check_farm.py examples/stone-creek
python3 -m unittest discover -s tests
```

Both properties are fictional.  [Meadow Bend](examples/meadow-bend/farm.json) has one boundary and no observations.  [Stone Creek](examples/stone-creek/farm.json) has a contour layer spanning several days and no tree inventory.  The checker verifies the package structure and file references.  Field accuracy and the evidence for individual trees still require review.

## Documentation

- [Farm Package Format](docs/farm-format.md) covers the manifest, layers and boundary requirements.
- [Using Multiple Farms](docs/multiple-farms.md) explains how the site and iPhone app can keep properties separate.
- [Apache License 2.0](LICENSE) covers the code in this repository.
