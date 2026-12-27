# TreeTracts

TreeTracts maps tree farms in East Texas.  Explore aerial photographs, compare dates and inspect the evidence behind tree height and health observations on the [live family farm map](https://treetracts.com/familyfarm/).

## What’s Here

This repository defines a portable farm package for the web map and a planned iPhone app.  Each property has a separate folder with a manifest and boundary files.  A farm can start with one boundary and add dated photos, observations or terrain later.

The live viewer still runs from [Personal-Site](https://github.com/Simple-With-Us/Personal-Site/tree/main/farm).  Changes here have no effect on the published map.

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
