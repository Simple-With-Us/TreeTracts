# TreeTracts Repository Setup

TreeTracts starts with an independent farm package format.  The included Meadow Bend boundary is fictional and carries no inventory.  See the [package reference](../farm-format.md) for the checker and tests.

The live viewer, existing routes, imagery and deployment configuration stay in place.  A future migration must verify the old links, mobile and desktop controls, and the behavior of farms with missing layers before switching the publisher.

The checker limits each JSON read before decoding and keeps package names and error messages on one terminal line.  The tests exercise both size boundaries and the actual command-line output.

Stone Creek adds a separate synthetic contour layer whose source dates span two months.  The optional `end_date` preserves the full range without changing single-day layers.  Both examples and all 22 checks passed on Linux and macOS.
