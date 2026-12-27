# Farm Package Format

A farm package is a directory containing a UTF-8 `farm.json` manifest and the local files it references.  The [Meadow Bend example](../examples/meadow-bend/farm.json) contains one fictional tract with a synthetic boundary near zero longitude and latitude.  Its layer and figure lists are empty.

## Check A Package

Run the checker from the repository root with Python 3.11 or newer.

```sh
python3 scripts/check_farm.py examples/meadow-bend
python3 -m unittest discover -s tests
```

Pass any package directory as the first argument.  The checker prints the farm name, slug, and revision on success and exits with status `0`.  It reports the first package error on standard error and exits with status `1`.  Invalid command usage exits with status `2`.

The checker accepts a manifest of up to 1 MiB and individual boundary files of up to 8 MiB, measured in UTF-8 bytes.  These limits do not apply to photo or terrain assets.  The checker prints control characters as visible escape sequences in names and error messages.

## Manifest Version 1

All top-level fields are required.  Use nonempty strings for display text and metadata.

| Field | Meaning |
| --- | --- |
| `schema_version` | Integer `1` for the format described here |
| `farm_id` | Stable ID assigned to the farm |
| `slug` | Lowercase URL segment of ASCII letter or digit groups separated by single hyphens |
| `name` | Farm display name |
| `revision` | Positive integer for the package version, incremented when its contents change |
| `area_term` | Singular display term for a mapped area, such as `tract`, `stand`, or `block` |
| `units` | Display labels for `area` and `distance`, with optional `height`.  Use labels such as `acres`, `feet`, or `meters`. |
| `areas` | Array of at least one named area |
| `layers` | Array of optional map and data assets, which can be empty |
| `figures` | Array of evidence-backed figures, which can be empty |

IDs consist of lowercase ASCII letters and digits, with optional single hyphens or underscores between groups.  Keep them stable when editing names or moving files.  The area, layer, and figure records share an ID namespace within a farm.  The farm ID identifies the package across revisions.

Reserved slugs are `about`, `admin`, `api`, `assets`, `auth`, `docs`, `examples`, `farms`, `help`, `index`, `login`, `logout`, `map`, `privacy`, `robots`, `sitemap`, `static`, and `terms`.

## Areas And Boundaries

Each area has `id`, `name`, and `boundary` fields.  The `boundary` value is a package-relative path to GeoJSON.

A boundary can be a `Polygon` or `MultiPolygon` geometry, a `Feature` wrapping one of those geometries, or a nonempty `FeatureCollection` of such features.  Use WGS 84 positions in longitude, latitude order, with optional elevation in meters.  Rings have at least four positions with the first repeated at the end and at least three distinct horizontal positions.  The checker validates coordinate ranges and basic structure.  Geometry topology, boundary ownership, and field accuracy require separate verification.

## Layers

Each layer has `id`, `kind`, `title`, and `file` fields.  The optional `legend` explains the layer.  The `file` value is a package-relative path.

Use the source’s local calendar dates in `YYYY-MM-DD` form.  For one day, supply `date` alone.  For multiple days, supply the first day in `date` and the last day in `end_date`.  Both endpoints are inclusive.  The end requires a start and can equal or follow it.  Leave both out when the dates are unknown.

The [Stone Creek example](../examples/stone-creek/farm.json) spans February 28 through March 1, 2024.  A month label can group flights for browsing, but the layer details should show the full span.  A span does not imply daily coverage or establish which day a particular photo was taken.  Preserve the date of each original when known, and keep each overlay’s dates separate from its background photo and the package revision.  When only a month or year is known, retain that precision in the source notes and omit the exact date fields.

| Kind | Intended Use |
| --- | --- |
| `photo` | A supplied image |
| `outlines` | Area or object outlines |
| `points` | Point observations or locations |
| `surface` | A terrain or canopy raster or model |
| `table` | Tabular data or observations |

The checker verifies each referenced layer file exists as a regular file.  The layer kind conveys intent, and the checker leaves the asset's content and encoding to the tools that produced or consume it.

## Figures

Each figure has `id`, `title`, `value`, `unit`, `source`, and `method` fields.  The `value` is a finite JSON number.  Use `source` to identify the evidence and `method` to describe how the supplied value was obtained.  Leave the figure out when evidence is unavailable.  The checker validates the required fields.  Use the source and method to verify a supplied figure.

## Move Or Add Farms

Move the entire package directory to keep its manifest and assets together.  Use forward slashes for file paths.  Each segment starts with an ASCII letter or digit and can contain letters, digits, periods, underscores, and hyphens.  Spell every file and directory exactly as it appears on disk.  Each directory entry must have a single spelling and serve as either a file or a directory across the manifest, areas, and layers.  For example, `Maps/a.csv` and `maps/b.csv` conflict, as do the file `Maps` and the directory in `maps/b.csv`.  Multiple areas or layers may reuse the same file with its exact spelling.  Paths with trailing periods, Windows device names, or symbolic links are invalid.  Run the checker against a stable local directory.

For another farm, create a separate directory with its own `farm.json`, globally distinct farm ID and slug, and a revision starting at `1`.  Keep its assets inside that directory and run the checker on it independently.  The checker validates one farm per invocation.
