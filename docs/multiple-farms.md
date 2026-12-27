# Using Multiple Farms

## One Package per Property

Create a separate directory and stable `farm_id` for each property.  A new flight over an existing property belongs to a new revision of that farm.  A neighboring property gets its own ID, boundaries, model, review records and publication decision, even if a single flight captured both.

Keep the original flight intact.  Assign a view to a property by checking what the photograph shows against its boundary.  A camera position alone cannot tell you which side of a boundary is in view.  Hold mixed or uncertain coverage for review before including it in either public package.

## Addresses and Links

The current public map opens at [treetracts.com/familyfarm/](https://treetracts.com/familyfarm/).  [farm.jays.services](https://farm.jays.services/) also works.  Future farm routes use the package slug as a path segment.  Preserve a link’s query and fragment when redirecting an old slug.  Never recycle farm, area, layer or photo IDs for a different object.

## Viewer Behavior

Show a boundary even when there are no optional layers.  Offer comparisons only for compatible dates and show height, tree details or summary controls only where the package supplies the corresponding data.  A missing observation stays unknown.  Keep date, units and source beside each measurement.

On iPhone, ask for location when the user requests it.  Keep browsing available if permission is denied.  Show accuracy and the age of the last fix, and never identify a specific tree from an uncertain GPS fix.  When switching farms, clear the previous selection and stop following location until the user asks again.

## Future Access

The family map is public.  The format checker runs locally and provides no account or access service.  Before adding a restricted property, enforce membership and layer access at the data source for every request.  A URL slug alone cannot grant access.

Keep an account’s saved views, drafts and cached packages scoped to account, farm and revision.  Validate a new revision completely before replacing the last working package.  On sign-out or access loss, stop serving affected content, clear local access and keep any unresolved edits isolated from other accounts.
