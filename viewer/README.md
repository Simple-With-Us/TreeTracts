# Shared Map Components

These modules handle local view state and drawing.  One page serves two kinds of host.  A public map opens for anyone.  It links to a protected report, or opens it in place for a browser with the PIN.  Without the public mark the page asks for access first, so forgetting the mark never opens a map.  Run the fictional checks from the repository root with `node --test tests/shared-map.test.mjs tests/parcel-layer.test.mjs tests/names.test.mjs tests/report.test.mjs`.

## Public Map

The host marks the HTML element of `index.html` and changes nothing else in the page or its scripts:

```html
<html lang="en" data-public-map data-report-path="/meadow/report/">
```

- Leave the public mark empty or give it the value `true`.  Any other value keeps the page protected.
- The page never asks `/map/access` and never loads the report.  Open Report goes to `data-report-path`, where the host asks for the PIN.  Put nothing into the public files that belongs behind it.  Only a host that adds the [mark for the report on the map](#report-on-the-public-map) changes that.
- `entrances` in `map.json` lists the addresses.  Each has a `path` and a `property`.  A tract also has a `ring`, counted from 0 in the outlines of its property, and a `title`.  Write the path without a trailing slash.  Visitors may add one, and letter case doesn’t matter.
- Every property needs an entrance without a ring.  The root shows everything.
- The link alone decides what the map shows first, and no button leads to another property.  Show All stays with the link.  After a link to a property or one of its tracts it shows that whole property, and only at the root it shows every property.  The address never changes, so loading the page again returns to the first view.  The rest of the map stays in reach by zooming out or dragging.
- The page names no property, neither above nor below the map.  Only a tract shows its `title` there.  The browser tab shows the name of the property or tract in the link, and Property Map at the root.  Screen readers hear either name with the map.
- A tract only sets the view.  Its outline is drawn stronger, and the rest of the map stays in reach.  Fit and print show the tract until Show All.  Loading the page again shows it again.  Show All adds nothing to the history, so Back leaves the map as it would without it.
- The map fills the page.  Show All, the map key and Photo Only are at the top, the other tools at the right edge.
- Lock Report in the map key leads to `/_tt/logout`.  It first tells other open windows, so a guarded report there hides at once.  With the report on the map it locks in place and shows only while the report is open.
- A host that sends an old saved link on to the report sets `data-forwarding` before the map script runs.  The map then doesn’t load.

`parcels` in `map.json` adds an optional layer of property lines with its own switch, on at first.  The outlines of the mapped properties and of a tract in focus belong to it, so with the switch off no property line is left.  A map without this layer always shows those outlines.  Take both from the same source.  It has a `label` for the switch, a `caption` for printouts and screen readers, a `source` for the map key and `rings`.  Give the date in both and say in both that the lines are not a survey, because a printout shows only the caption and the screen only the source.  Keep their source out of the general `sources` and `credits`, so it goes when the layer goes.  The lines are drawn below the outlines of the mapped properties, and zooming out ends where the last of them is in view.  An optional `area` is one outline, such as the edge of the picture below the lines.  Lines are then drawn only inside it, without a line along the cut, and zooming out ends with it instead.

`covered` in `map.json` optionally says where the ground has a picture everywhere, as x, y, width and height.  The screen then never shows anything beside it.  Zooming out ends where it just fills the screen, turned or not, and dragging ends at its edge.  That comes before the lines and their `area`, which then only say what is drawn.  Every property must lie on it, and it must be at least 200 metres wide and tall.  Make it tall enough for a phone that shows all properties, because an upright screen needs about twice as much ground from north to south as from west to east.  Without it zooming out ends where everything is in view, and slanted lines mark ground without a picture.

`parcels.owners` optionally adds the recorded owner names as a layer with its own switch and slider.  It has a `caption` with the date for printouts and screen readers, a `source` for the map key, and `names`.  Each entry is one parcel and has a `ring`, counted from 0 in the `rings` of `parcels`, and a `name` exactly as it should read.  A parcel in several parts gives the list `rings` instead, without its number in the record.  It is named once in a view, in a part that has room for it on the screen.  Supply the name from the public record and nothing else, no address, no value and no contact.  The browser joins nothing.  Match every record to its outline beforehand, check that its point lies inside, and leave out an outline without a name in the record.  Several parcels can share an outline.  Give each its own entry with that number.  They then share one label there, which names every one of them that isn’t named elsewhere in the view.  That says nothing about owning together.  Parcels of the same owner are separate entries too, and each keeps its label.

A name is drawn only where its box fits inside its own outline and `area` at the current zoom, so a long name in a narrow parcel appears closer up.  The text grows slowly with the zoom and usually stays between about 9 and 16 pixels.  Where it doesn’t fit, it first takes more lines and then gets up to a quarter smaller.  A slider makes all names smaller or larger, from 60% to 200%, but never smaller than 7 pixels.  Boxes are measured, and no side of an outline crosses one.  They keep clear of each other, of contour heights, marks and the controls of the page, and of a parcel that lies inside their own.  While the map only moves, a name stays where it is on the ground until that place leaves the screen or is taken, and printing doesn’t move it.  The switch of the property lines hides the names too, but fading the lines alone leaves them.  A layer that is off or fully faded takes no room.  The caption and the source show only while the names do, in print as well.

## Report On The Public Map

With one more mark the report opens on the map itself.  Without it everything stays as described above, which is also the way back.

```html
<html lang="en" data-public-map data-report-path="/meadow/report/" data-report-inline>
```

A Report button with a lock then takes the place of Open Report.  It asks for the PIN in a panel and shows the figures there, and the layers of the report join the list of layers.  The view, the other layers and the address stay as they are, when it opens and when it locks.  The button appears at the root and on the links of `reportOwner` and its tracts, and never on the link of another property.

| Address | Who gets it | What it is |
| --- | --- | --- |
| `/map/access.mjs` | everyone | `access.mjs`, which asks for access and holds no report |
| `/map/report.mjs` | an unlocked browser | `report.mjs`, which draws the report |
| `/map/report.json` | an unlocked browser | figures, layers and links |
| `/map/report/<id>.json` | an unlocked browser | the marks of one layer |

`/map/access`, `/_tt/unlock`, `/_tt/logout` and `data-report-path` work as they do for the PIN page and the guard.  The host must refuse the last three addresses with a 401 to a browser without access, before it looks for a file and for every method, byte range and conditional request.  Answer them with `Cache-Control: private, no-store` either way, and serve only the layers of the report by their exact names.  If `access.mjs` doesn’t load, the button leads to `data-report-path`.

`report.json` has these parts.  The browser works nothing out and shows every figure, range and note as supplied.

- `note` says how the figures came about and stands below all of them.  `caption` joins the captions of a printout while a layer of the report is on.
- `places` has one entry for everything and then one for each tract with its `ring`.  Each has an `id` and a `title`, and optionally `figures` with a `label`, a `value`, a `range` and a `note`, `rows` of a name and a value, and `text` with one entry for each paragraph.  The panel opens with the tract of the link.
- `layers` is optional.  Each has an `id` of small letters, digits and hyphens, a `name`, a `note`, a six-digit hex `color` and a `shape`, either `dot` or `area`.  Optional are `one` for the name of a single mark, `detail` for a few words beside the name, `on` for a layer that starts switched on, `fade` from 0 to 100 and `below` for marks that lie under the property lines.
- `links` is optional.  Each has a `label`, an `href` on the same host and an optional `note`.  A file opens beside the map.

The file of a `dot` layer has `points`, which is one list of x, y, x, y and so on in map metres.  It can add `values` with one number or null for each dot, and then needs `about` and `unit` to say what the number means.  A tap close up tells of the nearest dot.  The file of an `area` layer has `areas`, each with a `ring` and a `note`.  A file loads when its layer is on for the first time.

The page shows the report only between a fresh 204 from `/map/access` and the next reason to doubt it:

- In the background, in the browser’s own cache and during an interruption everything of the report is covered, on the canvas as well.  It comes back after another 204.  Every five minutes, and when the window gets the focus, the page asks while the report stays visible.
- A 401, a lock here or a lock in any other window removes the panel, the layers, the links and every mark from the page before anything else happens.  Requests on their way are stopped, and an answer that still arrives is ignored.
- A lock clears the page first, then ends the access and asks `/map/access` whether it is gone.  Without a clear no, the page says so, and until then only the PIN opens the report again.
- The PIN goes only into the header of one request that follows no redirect.  The page keeps no PIN.  The browser remembers under `map-report` that the report was open here, so that the next visit asks for access once.  A visitor without that mark causes no request.

`guard.js` in an open report page and this page hear each other’s locks.  Run `node --test tests/report.browser.cjs` like the checks of the guard.  Its small host keeps the PIN, the access and the protected files for real, but the rules of the real host need checks of their own.

## Layers

`layers.mjs` holds the list of layers.  Each has a switch, and each that is on has a slider that lets the photo through.  At 0 the layer is solid, at 100 it can’t be seen.  A slider only repaints and leaves the view alone.  It loads something only when its layer stood at 100 since the page opened and now shows for the first time.  A switch asks for all pictures that are still missing.  A layer at 100 takes no taps.  Contour lines have five colors to pick from and a free choice.  The browser remembers sliders, the size of the names and the color under `property-map-layers` in its local storage, and nothing is sent.  Sliders of the report’s layers are kept there too, by the `id` of the layer and without anything else of the report.  Switches start fresh with each visit.  Photo Only hides all layers until the next press.

The photo is always the ground, and terrain lies on it.  Where no picture covers the ground, the page color shows.

`latlon` is an optional list of six numbers that says where the map lies.  The first three give the latitude of the origin and its change for each metre east and each metre south, the last three the longitude in the same way.  It adds My Location, which works only over HTTPS and after the visitor agrees.  The position stays in the page.  The ruler measures in feet, miles and acres on the map.

## PIN Page

`entry.html` is what a host answers with while the report is locked, at the address that was asked for.  It sends the PIN to `/_tt/unlock` in a Basic authorization header, never in the address.  The host answers `ok` and sets its own cookie, and the page reloads with its query and fragment.  A host may change the heading and the link back to the map.  Keep the note about how long the browser stays unlocked in step with the cookie.

## Protected Map

Without `data-public-map`, `index.html` is a client for a protected host.  The host must authorize the document, modules, maps, images and report separately.  The client expects a fresh HTTP 204 at `/map/access`, JSON at `/map/map.json` and an explicitly requested JSON response at `/map/report` with a plain `text` field.  A login redirect or an HTML response fails closed.  Keep the existing publisher until real access, report parity, legacy links and rollback have all been verified.

The host resolves case variants of each approved single-segment path with or without a trailing slash.  The legacy host alone sets the HTML element’s `data-legacy-root` to an approved slug.  Exit clears the report and canvas.  A history traversal or cached return checks access again before restoring the selected property.  A link opens its property, and one with `view=all` opens every property.  Show All returns to that view and leaves the address as it is.

The optional browser checks use an existing Playwright installation with Chromium.  Run `node --test tests/shared-viewer.browser.cjs` with Playwright available to Node.  They intercept all routes locally, exercise three fictional properties and deliver a delayed report after a step within the page.  A rotated synthetic aerial checks opaque interiors, bright and dark features, holes and separated coverage.  The suite also exercises a public map with its entrances, a failed download followed by fresh access, compact controls, two-finger rotation and print layout.  It does not exercise a real access gate or physical phone.

## Open Tabs And Lock Maps

Load `guard.js` as a plain script first in the head of every protected page, such as a report that the shared map only links to.  A public map doesn't load it.  A host that protects the map as well adds the script there.  It needs a 204 from `/map/access` while the browser is unlocked and a lock link with the id `lockMaps`.  Serve it only to an unlocked browser.

Keep the guard out of the PIN page and out of `locked.html`.  Let the lock address end the access and then redirect to `locked.html`, which tells the open reports and goes on to the root.  It asks `/map/access` first and tells nobody while the answer is still 204 or when another page has embedded it.  If somebody leaves it before that answer, the open reports ask for themselves.  A lock then reaches them even if somebody opened the address without a click on the link.

The guard covers a page until its first 204 and again when its tab goes to the background.  On return it asks for access and shows the same view only after a fresh 204.  A lock in one tab hides every other tab of the same origin at once, including a visible second window.  Those tabs open again only as a fresh page, even if the lock stalls on its way to the host.  A page that finds its access gone without a lock makes the others ask as well, and they stay open if the host still answers 204.  A refusal reloads the same address, so the entry page keeps the query and fragment.  Without a connection or a working host the page stays hidden with a note, keeps its view in memory and asks again with growing pauses while it is visible.  If the browser blocks both local storage and broadcast channels, a visible window learns of a lock when it gets the focus.

The script sets `data-map-guard="ready"` on the HTML element once its listeners are in place.  A host can keep a page covered until then, for example with `html:not([data-map-guard=ready]) body { opacity: 0 !important }`, so a script that fails to load leaves nothing on screen.  A hidden page also carries `data-map-hidden`.  Style neither attribute to show a page.  Covering a page changes neither its layout nor the computed `visibility` of its parts, so a page can still arrange itself meanwhile.  The guard only hides what is already open.  The host must still refuse every request after a lock.

Run `node --test tests/guard.browser.cjs` with Playwright 1.65 or later and its full Chromium available to Node.  The suite starts its own Chromium with a temporary profile, so that background tabs and side-by-side windows are real.  It uses made-up pages from a small server on this machine, and the browser can reach nothing else.  It does not cover a physical phone or a page restored by the browser’s own cache.

## Map Inputs

The browser fixture illustrates the property dictionary, report owner and source captions.  The browser validates the map before loading imagery and checks report text before displaying it.  A property needs a title, a six-digit hex color and at least one outline ring.  Omitted layer collections default to empty arrays.  Contours use elevation and polyline pairs, and downstream paths use size, uncertainty flag and polyline triples.  Exterior drainage is a separate model clipped outside the property.  The display margin is 75 metres.  Estimated and unresolved cells use horizontal runs of x, y and length.

Supply separate `aerialLabel`, `terrainLabel` and `waterLabel` captions.  On the screen the line at the foot shows `aerialLabel` alone.  A printout and a screen reader get all captions of the layers that are on, so give each picture’s month or year there, such as “December 2026 drone imagery”, and put into `sources` whatever a visitor should see on the screen too.  Single flights and exact days belong in `sources`, which the map key shows.  If shores are traced by eye, say that in `sources` and in `waterLabel`, because a printout shows only this line.  Use `contourLabel`, `flowLabel` and `lowsLabel` for their own dated sources or qualifications.  Keep flow estimates out of the terrain caption so that switching off flow also removes its label.

The map opens before its pictures have arrived and draws each one when it is there.  Only the pictures of layers that are on are loaded.  The line below the map says while they load and when one is missing.  A missing picture, or one of another size than its placement, doesn’t close the map.  The next return to the page or change of layers asks for it again.  A wrong placement in `map.json` does keep the map closed.  `terrain.png`, or a name such as `terrain-2017.png`, holds heights and takes a rectangle, never a grid.  `terrainRange` gives the two heights in feet where the colors begin and end.  The map draws photos in the order of the entries, and terrain always over them, wherever it stands in the list.  An entry supplies a same-origin filename and a rectangle in map metres.  With a rectangle only a WebP is a photo.  Any other file there is drawn as terrain.  A rotated aerial instead supplies a null rectangle and a grid with pixel dimensions, a six-number canvas affine matrix from pixel edges to map metres, and valid spans of row, inclusive start and exclusive end.  Derive coverage before lossy encoding.  Preserve isolated bright features when distinguishing edge padding from buildings.  Keep all real inputs, manifests and test captures outside Git.

An unrotated WebP is drawn across its rectangle with its native alpha channel.  Use that form only for a complete base or an image with transparent gaps already encoded.  Where opaque padding would cover terrain or another aerial, supply a grid even when the rotation is zero.  Verify the edge against real dark and bright features and the exposed layer underneath.  The renderer combines the spans into outlines before clipping to avoid blending adjacent rows.

`tiles` adds sharper photo pieces for a closer look.  Each set has a `name`, an `area` of x, y, width and height, and `levels` from coarse to fine.  A level has the `size` of its square pieces, `from`, which is the number of screen pixels per metre where it begins, and the list `missing` of pieces that don’t exist, each as `column_row`.  Where the area ends inside a piece, that piece is cut off there and not filled up to a square.  Give `size` unrounded, or use source pixels with a `matrix`, because a rounding error adds up over many columns.  The area of a level must hold fewer than 20,000 full pieces, those in `missing` included, or the map stays closed.  A set cut on the pixel grid of its source gives `area` and `size` in source pixels and adds a `matrix` of six numbers from those pixels to map metres.  The host serves a piece at `/map/tiles/<name>/<level>/<column>_<row>.webp`.  A set with `under` set to `true` lies below all pictures, which suits wide surroundings of a sharper photo.  It can stand for a picture of its own when its coarsest level begins near zero.  A set with a `base` lies with that picture, in the order of `rasters`.  Any other set lies above all photos and below the terrain, also above a set with a `base`.  Sets with `under`, and those with neither, lie in the order of the list, the last on top.  Only pieces on the screen are asked for, six at a time and the nearest to the center first, and those that left the screen are let go.  Until a piece arrives, the coarser picture shows.  If one is missing on the host, the line at the foot says so and the coarser picture stays.  A photo can fade out at its edge.  For that a set names the entry of `rasters` that shows the same photo as its `base`, a WebP or an entry with a grid.  That picture then decides how solid the photo is, and the pieces only add detail, so the fade has the same width at every level.  Such a set never shows beyond its `base`, and not without it.  Give a set a new name whenever one of its files changes, for example with a part of the hash of its list of files, so browsers can keep the pieces for a long time.  A printout uses the pieces that are on the screen.

## Entrances And Navigation

Supply a `Map` from approved package slugs to arrays of outline rings.  Project every vertex into the same metre grid once, with x increasing east and y increasing south.  Negative coordinates are valid.  Keep raster bounds independent of the fit and show a coverage gap beyond each image.

On a protected map, use `mapSelection(outlines, reportSlug, callbacks)` to hold the current selection.  Call `enter(location.pathname)` after the protected host resolves the request.  Only the legacy host should supply a second argument for its root slug.  Leave search and fragment data with the original link.  An unknown path throws and should show an unavailable view.  Use `select(slug)` for a property and `select(null)` for every property.

The scale bar uses feet up to a quarter mile and miles beyond.

With the keyboard, arrow keys pan the map and Enter opens the notes inside the circle at its center.  A panel takes the focus when it opens.  Escape closes it and returns the focus.

Fit closes temporary panels, reserves space for the tool buttons and follows viewport changes until the first manual move.  After moving, a change in viewport or caption height keeps the same map point at the center and the same scale.  North only resets rotation.  Print fits the selected property or all properties into the existing bitmap and scales it uniformly on paper.  Closing print preview restores the on-screen view.

Pass the current `target` to `fitView` with the unobscured rectangle in CSS pixels and angle in radians.  Draw every common layer in that view.  Use `moveView` with the old and new pointer centers, the combined fit’s minimum scale and any relative zoom or turn.  `most` is the closest scale in CSS pixels per metre, 24 without it.  The bundled page passes `48 / Math.min(2, window.devicePixelRatio || 1)`, so zooming in stops at 48 screen pixels per metre on screens up to density 2, enough to give each pixel of a photo with 2.5 cm a pixel one of its own.  Scaling and turning still soften it a little.  A host that leaves `most` out stops at 24 CSS pixels per metre, which is half of that on a plain screen.  When a view moves to a denser screen, the page also passes the scale it already has if that is closer, so the view stays as it is and can show more than 48 until someone zooms out.  Panning changes the camera only.

## Reports And Access

Keep report data, exports and report-specific scripts out of the initial page and shared layers, on a public and a protected map alike.  The [report on the public map](#report-on-the-public-map) brings its own.  On a protected map, bind `openReport()` only to an explicit action on the report owner’s view.  The `load(signal)` callback must use the existing protected endpoint, honor cancellation and reject access failures.  Mount the result synchronously with `display(result)`.  Remove all report content and references with `clear()`.  On page exit, logout or access loss, call `select(null)` and discard the session.  The host must enforce access on each request, including direct downloads and byte ranges.

## Pond Footprints

Pass `pondLayer(view, observations)` only the applicable dated outlines for this frame.  Each has a stable `id`, a `kind` and one exterior `ring` of map coordinates.  Keep dates, interpretable source labels and qualifications in the matching details record.  Use a canvas context in CSS pixels for `draw(context)`.  Rebuild the layer when the view, date or observations change.  Use `hit([x, y])` to offer all nearby records in order.  Replace an old dot only for a matching footprint.  An uncertain water outline gets a dashed edge.  The key explains old records without an outline only on a map that has some.  Modeled depressions, reported search areas and potential crossings belong in their own layers.
