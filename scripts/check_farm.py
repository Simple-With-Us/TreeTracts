#!/usr/bin/env python3
"""Check a local TreeTracts farm package using only the Python standard library."""

import argparse
from datetime import date
import json
import math
from pathlib import Path
import re
import sys


ID = re.compile(r"[a-z0-9]+(?:[-_][a-z0-9]+)*")
SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
PATH_COMPONENT = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9_-])?")
WINDOWS_DEVICES = {
    "aux", "con", "nul", "prn",
    *(f"com{number}" for number in range(1, 10)),
    *(f"lpt{number}" for number in range(1, 10)),
}
RESERVED_SLUGS = {
    "about", "admin", "api", "assets", "auth", "docs", "examples", "farms",
    "help", "index", "login", "logout", "map", "privacy", "robots", "sitemap",
    "static", "terms",
}
LAYER_KINDS = {"photo", "outlines", "points", "surface", "table"}
MANIFEST_LIMIT = 1024 * 1024
BOUNDARY_LIMIT = 8 * 1024 * 1024


class PackageError(ValueError):
    """A farm package violates its format."""


def object_fields(value, label, required, optional=()):
    if not isinstance(value, dict):
        raise PackageError(f"{label} must be an object")

    missing = sorted(set(required) - value.keys())
    if missing:
        raise PackageError(f"{label} is missing {', '.join(missing)}")
    extra = sorted(value.keys() - set(required) - set(optional))
    if extra:
        raise PackageError(f"{label} has unknown fields {', '.join(extra)}")


def nonempty_text(value, label):
    if not isinstance(value, str) or not value.strip():
        raise PackageError(f"{label} must be a nonempty string")


def array(value, label, minimum=0):
    if not isinstance(value, list):
        raise PackageError(f"{label} must be an array")
    if len(value) < minimum:
        raise PackageError(f"{label} must contain at least {minimum} item(s)")


def finite_number(value):
    return type(value) is int or (type(value) is float and math.isfinite(value))


def stable_id(value, label):
    nonempty_text(value, label)
    if not ID.fullmatch(value):
        raise PackageError(f"{label} must use lowercase letters, digits, hyphens or underscores")


def record_id(value, label, seen):
    stable_id(value, label)
    if value in seen:
        raise PackageError(f"{label} repeats ID {value!r} from {seen[value]}")
    seen[value] = label


class PackageFiles:
    """Resolve references in one portable namespace shared by the manifest, areas and layers."""

    def __init__(self, root):
        self.root = root
        self.entries = {}
        self.references = {}

    def file(self, value, label):
        nonempty_text(value, label)
        components = value.split("/")
        if any(
            not PATH_COMPONENT.fullmatch(part) or part.split(".")[0].lower() in WINDOWS_DEVICES
            for part in components
        ):
            raise PackageError(f"{label} must be a portable package-relative file path")

        path = self.root
        for index, name in enumerate(components):
            kind = "file" if index == len(components) - 1 else "directory"
            key = (path, name.casefold())
            previous_name, previous_kind = self.references.setdefault(key, (name, kind))
            if previous_name != name or previous_kind != kind:
                raise PackageError(
                    f"{label} uses {name!r} as a {kind}, conflicting with referenced "
                    f"{previous_kind} {previous_name!r} in the same directory"
                )

            if path not in self.entries:
                if not path.is_dir():
                    raise PackageError(f"{label} does not name a regular file: {value!r}")
                self.entries[path] = {entry.name for entry in path.iterdir()}
            if name not in self.entries[path]:
                raise PackageError(
                    f"{label} does not name a regular file with exact on-disk spelling: {value!r}"
                )

            path /= name
            if path.is_symlink():
                raise PackageError(f"{label} must not use a symbolic link")
        if not path.is_file():
            raise PackageError(f"{label} does not name a regular file: {value!r}")
        if not path.resolve().is_relative_to(self.root.resolve()):
            raise PackageError(f"{label} resolves outside the package")
        return path


def unique_json_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate JSON key {key!r}")
        result[key] = value
    return result


def reject_json_constant(value):
    raise ValueError(f"{value} is not valid JSON")


def read_json(path, label, limit):
    try:
        # Bound the read itself, including if the file grows after it is opened.
        with path.open("rb") as stream:
            data = stream.read(limit + 1)
        if len(data) > limit:
            raise ValueError(f"exceeds the {limit}-byte limit")
        return json.loads(
            data.decode("utf-8"),
            object_pairs_hook=unique_json_keys,
            parse_constant=reject_json_constant,
        )
    except (OSError, ValueError, RecursionError) as error:
        raise PackageError(f"{label}: {error}") from error


def geojson_object(value, label):
    if not isinstance(value, dict):
        raise PackageError(f"{label} must be a GeoJSON object")
    if "crs" in value:
        raise PackageError(f"{label} must use WGS 84 longitude and latitude")


def polygon(coordinates, label):
    array(coordinates, label, minimum=1)
    for ring_index, ring in enumerate(coordinates):
        ring_label = f"{label}[{ring_index}]"
        array(ring, ring_label, minimum=4)
        for position_index, position in enumerate(ring):
            position_label = f"{ring_label}[{position_index}]"
            if (
                not isinstance(position, list)
                or len(position) not in (2, 3)
                or not all(finite_number(value) for value in position)
            ):
                raise PackageError(f"{position_label} must have two or three finite coordinates")
            longitude, latitude = position[:2]
            if not (-180 <= longitude <= 180 and -90 <= latitude <= 90):
                raise PackageError(f"{position_label} has longitude or latitude out of range")
        if ring[0] != ring[-1]:
            raise PackageError(f"{ring_label} must be closed")
        if len({tuple(position[:2]) for position in ring}) < 3:
            raise PackageError(f"{ring_label} must have at least three distinct horizontal positions")


def boundary_geometry(value, label):
    geojson_object(value, label)
    coordinates = value.get("coordinates")
    if value.get("type") == "Polygon":
        polygon(coordinates, f"{label}.coordinates")
    elif value.get("type") == "MultiPolygon":
        array(coordinates, f"{label}.coordinates", minimum=1)
        for index, item in enumerate(coordinates):
            polygon(item, f"{label}.coordinates[{index}]")
    else:
        raise PackageError(f"{label} must be a Polygon or MultiPolygon")


def boundary_feature(value, label):
    geojson_object(value, label)
    if value.get("type") != "Feature":
        raise PackageError(f"{label} must be a Feature")
    if "properties" not in value or (
        value["properties"] is not None and not isinstance(value["properties"], dict)
    ):
        raise PackageError(f"{label}.properties must be an object or null")
    boundary_geometry(value.get("geometry"), f"{label}.geometry")


def boundary_file(path, label):
    value = read_json(path, label, BOUNDARY_LIMIT)
    geojson_object(value, label)
    if value.get("type") == "FeatureCollection":
        features = value.get("features")
        array(features, f"{label}.features", minimum=1)
        for index, feature in enumerate(features):
            boundary_feature(feature, f"{label}.features[{index}]")
    elif value.get("type") == "Feature":
        boundary_feature(value, label)
    else:
        boundary_geometry(value, label)


def iso_date(value, label):
    nonempty_text(value, label)
    try:
        parsed = date.fromisoformat(value)
    except ValueError as error:
        raise PackageError(f"{label} must be a date in YYYY-MM-DD format") from error
    if parsed.isoformat() != value:
        raise PackageError(f"{label} must be a date in YYYY-MM-DD format")
    return parsed


def check_farm(root):
    if root.is_symlink() or not root.is_dir():
        raise PackageError("the package must be a directory without a symbolic link at its root")

    files = PackageFiles(root)
    manifest = files.file("farm.json", "farm.json")
    farm = read_json(manifest, "farm.json", MANIFEST_LIMIT)
    object_fields(farm, "farm.json", (
        "schema_version", "farm_id", "slug", "name", "revision", "area_term",
        "units", "areas", "layers", "figures",
    ))
    if type(farm["schema_version"]) is not int or farm["schema_version"] != 1:
        raise PackageError("schema_version must be the integer 1")
    stable_id(farm["farm_id"], "farm_id")
    nonempty_text(farm["slug"], "slug")
    if not SLUG.fullmatch(farm["slug"]) or farm["slug"] in RESERVED_SLUGS:
        raise PackageError("slug must be an unreserved lowercase URL segment")
    if type(farm["revision"]) is not int or farm["revision"] <= 0:
        raise PackageError("revision must be a positive integer")
    nonempty_text(farm["name"], "name")
    nonempty_text(farm["area_term"], "area_term")
    object_fields(farm["units"], "units", ("area", "distance"), ("height",))
    for key, value in farm["units"].items():
        nonempty_text(value, f"units.{key}")

    seen_ids = {}
    checked_boundaries = set()
    array(farm["areas"], "areas", minimum=1)
    for index, area in enumerate(farm["areas"]):
        label = f"areas[{index}]"
        object_fields(area, label, ("id", "name", "boundary"))
        record_id(area["id"], f"{label}.id", seen_ids)
        nonempty_text(area["name"], f"{label}.name")
        boundary = files.file(area["boundary"], f"{label}.boundary")
        if boundary not in checked_boundaries:
            boundary_file(boundary, f"{label}.boundary")
            checked_boundaries.add(boundary)

    array(farm["layers"], "layers")
    for index, layer in enumerate(farm["layers"]):
        label = f"layers[{index}]"
        object_fields(layer, label, ("id", "kind", "title", "file"), ("date", "end_date", "legend"))
        record_id(layer["id"], f"{label}.id", seen_ids)
        nonempty_text(layer["title"], f"{label}.title")
        nonempty_text(layer["kind"], f"{label}.kind")
        if layer["kind"] not in LAYER_KINDS:
            raise PackageError(f"{label}.kind must be one of {', '.join(sorted(LAYER_KINDS))}")
        files.file(layer["file"], f"{label}.file")
        if "end_date" in layer and "date" not in layer:
            raise PackageError(f"{label}.end_date requires a start date")
        if "date" in layer:
            start = iso_date(layer["date"], f"{label}.date")
            if "end_date" in layer and iso_date(layer["end_date"], f"{label}.end_date") < start:
                raise PackageError(f"{label}.end_date cannot precede its start date")
        if "legend" in layer:
            nonempty_text(layer["legend"], f"{label}.legend")

    array(farm["figures"], "figures")
    for index, figure in enumerate(farm["figures"]):
        label = f"figures[{index}]"
        object_fields(figure, label, ("id", "title", "value", "unit", "source", "method"))
        record_id(figure["id"], f"{label}.id", seen_ids)
        if not finite_number(figure["value"]):
            raise PackageError(f"{label}.value must be a finite number")
        for key in ("title", "unit", "source", "method"):
            nonempty_text(figure[key], f"{label}.{key}")

    return farm


def terminal_text(text):
    """Keep package-supplied names and diagnostics on one printable line."""
    return "".join(char if char.isprintable() else ascii(char)[1:-1] for char in text)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("package", type=Path, help="directory containing farm.json")
    args = parser.parse_args(argv)
    try:
        farm = check_farm(args.package)
    except (PackageError, OSError) as error:
        print(f"Invalid farm package: {terminal_text(str(error))}", file=sys.stderr)
        return 1
    print(f"Valid farm package: {terminal_text(farm['name'])} ({farm['slug']}, revision {farm['revision']})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
