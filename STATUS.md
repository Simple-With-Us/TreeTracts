# TreeTracts Status

## January 1, 2027

The source of the full report moved here from [Personal-Site](https://github.com/Simple-With-Us/Personal-Site/tree/6ca7eb84d1cec149bec5a595579338c0dbe27813/farm), in `farm/` with its tests in `tests/farm-e2e/`.  Built from here with the same photo list, the page and its data files are byte for byte the ones on the site.  Next, the host’s rules and release tools move here too, and the first release gets built from this repository.  After that the old copy gets a pointer.

The public map can open the protected report in place, behind a Report button with a lock.  A host switches this on with one mark and serves three more protected addresses, so the live map doesn’t change until then.  The [viewer guide](viewer/README.md#report-on-the-public-map) has the addresses, the data format and the rules for access.  Next, a host tries it with its real access gate before a release.  Older photo dates, the comparison and the survival maps are still only in the full report.

A wrong address can show a friendly page with a link to the map.  A host answers with [missing.html](viewer/missing.html) for that, so the live site doesn’t change until then.

## December 31, 2026

`viewer/` holds the source of the shared map.  It runs as a public map that links to a protected report, with an address for each property and tract and an optional layer of property lines.  The link alone decides what it shows first, and only the browser tab names its property.  The map fills the page, every layer can be faded over the photo, owners’ names can stand in their parcels, and sharper photo pieces load on a closer look.  Merging here changes no live page until a host publishes it.  `viewer/guard.js` hides open report pages after a lock.  The [viewer guide](viewer/README.md) explains both.

The detailed report still comes from Personal-Site.  The public map is live from this source.  After each release, check it as a stranger on every host.

## December 26, 2026

The [family farm map](https://treetracts.com/familyfarm/) remains in Personal-Site.  This repository contains the version 1 package reference, a local checker and two fictional properties.  Meadow Bend and Stone Creek work offline and exercise separate units, boundaries and layer dates.

Next, prove that both a boundary-only farm and one with dated layers can use the same viewer while preserving existing links.  Coordinate the viewer migration separately.  Accounts, access grants and an iPhone client are still in design.
