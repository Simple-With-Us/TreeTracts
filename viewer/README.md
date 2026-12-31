# Shared Map Components

These modules handle local view state and drawing.  The current publisher and protected routes are unchanged.  Run the fictional checks from the repository root with `node --test tests/shared-map.test.mjs`.

## Private Preview

`index.html` is a client for a protected host.  The host must authorize the document, modules, maps, images and report separately.  The client expects a fresh HTTP 204 at `/map/access`, JSON at `/map/map.json` and an explicitly requested JSON response at `/map/report` with a plain `text` field.  A login redirect or an HTML response fails closed.  Keep the existing publisher until real access, report parity, legacy links and rollback have all been verified.

The host resolves case variants of each approved single-segment path with or without a trailing slash.  The legacy host alone sets the HTML element’s `data-legacy-root` to an approved slug.  Exit clears the report and canvas.  A history traversal or cached return checks access again before restoring the selected property.  Show All uses `view=all` and keeps the remaining URL parameters.

The optional browser checks use an existing Playwright installation with Chromium.  Run `node --test tests/shared-viewer.browser.cjs` with Playwright available to Node.  They intercept all routes locally, exercise three fictional properties and deliver a delayed report while the selected property changes.  A rotated synthetic aerial checks opaque interiors, holes and separated coverage.  These tests do not exercise a real access gate.

## Map Inputs

The browser fixture illustrates the property dictionary, report owner and source captions.  Each property has one or more rings, contours as elevation and polyline pairs, downstream paths as size, uncertainty flag and polyline triples, and optional low areas.  Exterior drainage is a separate model clipped outside the property.  The display margin is 75 metres.  Estimated and unresolved cells use horizontal runs of x, y and length.

The map draws raster entries in order.  An entry supplies a same-origin filename and a rectangle in map metres.  A rotated aerial instead supplies a null rectangle and a grid with pixel dimensions, a six-number canvas affine matrix from pixel edges to map metres, and valid spans of row, inclusive start and exclusive end.  Derive coverage before lossy encoding.  Preserve isolated bright features when distinguishing edge padding from buildings.  Keep all real inputs, manifests and test captures outside Git.

An unrotated WebP is drawn across its rectangle with its native alpha channel.  Use that form only for a complete base or an image with transparent gaps already encoded.  For opaque padding over another aerial, supply a grid even when the rotation is zero.  The renderer combines the spans into outlines before clipping to avoid blending adjacent rows.

## Entrances And Navigation

Supply a `Map` from approved package slugs to arrays of outline rings.  Project every vertex into the same metre grid once, with x increasing east and y increasing south.  Negative coordinates are valid.  Keep raster bounds independent of the fit and show a coverage gap beyond each image.

Use `mapSelection(outlines, reportSlug, callbacks)` to hold the current selection.  Call `enter(location.pathname)` after the protected host resolves the request.  Only the legacy host should supply a second argument for its root slug.  Leave search and fragment data with the original link.  An unknown path throws and should show an unavailable view.  Use `select(slug)` for a property and `select(null)` for Show All.

Pass the current `target` to `fitView` with the unobscured rectangle in CSS pixels and angle in radians.  Draw every common layer in that view.  Use `moveView` with the old and new pointer centers, the combined fit’s minimum scale and any relative zoom or turn.  Panning changes the camera only.

## Reports And Access

Keep report data, exports and report-specific scripts out of the initial page and shared layers.  Bind `openReport()` only to an explicit action on the report owner’s view.  The `load(signal)` callback must use the existing protected endpoint, honor cancellation and reject access failures.  Mount the result synchronously with `display(result)`.  Remove all report content and references with `clear()`.  On page exit, logout or access loss, call `select(null)` and discard the session.  The host must enforce access on each request, including direct downloads and byte ranges.

## Pond Footprints

Pass `pondLayer(view, observations)` only the applicable dated outlines for this frame.  Each has a stable `id`, a `kind` and one exterior `ring` of map coordinates.  Keep dates, interpretable source labels and qualifications in the matching details record.  Use a canvas context in CSS pixels for `draw(context)`.  Rebuild the layer when the view, date or observations change.  Use `hit([x, y])` to offer all nearby records in order.  Replace an old dot only for a matching footprint.  An uncertain water outline gets a dashed edge.  Modeled depressions, reported search areas and potential crossings belong in their own layers.
