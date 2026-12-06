"""Build the admin regions used by the map from geoBoundaries (gbOpen).

    python -I tools/build_admin.py

Inputs  (already downloaded, see _downloads/):
    _downloads/geoboundaries/{ISO3}_ADM1.geojson   states / provinces, simplified
    _downloads/geoboundaries/{ISO3}_ADM0.geojson   country outline, only for the
                                                    countries that have no ADM1
    _downloads/geoboundaries/meta.json             source + licence per country

Outputs (to data-src/, NOT shipped raw; tools/build_tiles.mjs turns these into
vector tiles):
    admin1.geojson    one feature per region   {id, iso, name}
    countries.geojson one feature per country  {iso}      (outline + land)
    credits.json      ISO3 -> {name, source, license}     (licence attribution)
    centers.json      [{id, iso, name, lon, lat}]          one point inside
                      each region, to estimate its shaking in the client

Every geometry is validated with shapely and repaired when invalid, and the
country outline is the union of its own regions, so state borders and the
country border always come from the same line - no double coastlines.
"""
from __future__ import annotations

import collections
import json
import os
import site
import sys

# shapely lives in the user site-packages, which -I (isolated mode) hides.
USER_SITE = os.path.join(os.environ["APPDATA"], "Python", f"Python{sys.version_info.major}{sys.version_info.minor}", "site-packages")
if os.path.isdir(USER_SITE):
    site.addsitedir(USER_SITE)

import shapely  # noqa: E402
from shapely import affinity  # noqa: E402
from shapely.geometry import Polygon, box, mapping, shape  # noqa: E402
from shapely.ops import unary_union  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DL = os.path.join(ROOT, "_downloads", "geoboundaries")
OUT = os.path.join(ROOT, "data-src")

WORLD = box(-180.0, -90.0, 180.0, 90.0)
NEXT_WORLD = box(180.0, -90.0, 540.0, 90.0)


def polygons_only(geom):
    """make_valid can return a GeometryCollection; keep just the (multi)polygon."""
    if geom.geom_type in ("Polygon", "MultiPolygon"):
        return geom
    parts = [g for g in getattr(geom, "geoms", []) if g.geom_type in ("Polygon", "MultiPolygon")]
    if not parts:
        return None
    polys = [p if p.geom_type == "Polygon" else p for p in parts]
    return unary_union(polys)


def as_multipolygon(geom):
    return geom if geom.geom_type == "MultiPolygon" else shapely.MultiPolygon([geom])


def _unwrap(coords):
    """Longitudes made continuous along a ring, so a ring that crosses the
    antimeridian gets values beyond 180 instead of jumping back to -180."""
    out = []
    prev = None
    for pt in coords:
        x = pt[0]
        if prev is not None:
            while x - prev > 180.0:
                x -= 360.0
            while x - prev < -180.0:
                x += 360.0
        out.append((x,) + tuple(pt[1:]))
        prev = x
    return out


def _crosses_antimeridian(geom):
    """True when any single ring has to leave [-180, 180] to stay continuous."""
    for poly in geom.geoms:
        for ring in (poly.exterior, *poly.interiors):
            xs = [pt[0] for pt in _unwrap(ring.coords)]
            if max(xs) > 180.0 + 1e-9 or min(xs) < -180.0 - 1e-9:
                return True
    return False


def split_at_antimeridian(geom):
    """Cut a region at the 180th meridian and wrap the far side around.

    Without this, a ring that crosses the date line (Chukotka, the Aleutians,
    some Fijian islands) is drawn as a band across the whole map. Geometries
    that stay inside [-180, 180] come back unchanged.
    """
    parts = []
    for poly in geom.geoms:
        new = Polygon(_unwrap(poly.exterior.coords), [_unwrap(r.coords) for r in poly.interiors])
        if not new.is_valid:
            new = polygons_only(shapely.make_valid(new))
        if new is not None and not new.is_empty:
            parts.append(new)
    mp = unary_union(parts)
    if mp.bounds[0] >= -180.0 and mp.bounds[2] <= 180.0:
        return as_multipolygon(mp)
    west = mp.intersection(WORLD)
    east = affinity.translate(mp.intersection(NEXT_WORLD), xoff=-360.0)
    return as_multipolygon(unary_union([g for g in (west, east) if not g.is_empty]))


def round_coords(obj, nd=4):
    if isinstance(obj, (tuple, list)):
        return type(obj)(round_coords(o, nd) for o in obj)
    if isinstance(obj, float):
        return round(obj, nd)
    return obj


def main() -> int:
    meta = json.load(open(os.path.join(DL, "meta.json"), encoding="utf-8"))
    files = sorted(f for f in os.listdir(DL) if f.endswith(".geojson"))
    os.makedirs(OUT, exist_ok=True)

    regions = []          # (iso, name, shapely geom)
    centers = []          # (iso, name, point guaranteed inside the geometry)
    credits = {}
    stats = collections.Counter()
    per_country = collections.defaultdict(list)

    for fname in files:
        iso, level = fname[:-8].split("_")
        gj = json.load(open(os.path.join(DL, fname), encoding="utf-8"))
        for i, feat in enumerate(gj["features"]):
            props = feat.get("properties") or {}
            geom = shape(feat["geometry"])
            stats["features_read"] += 1
            if not geom.is_valid:
                stats["invalid_repaired"] += 1
                geom = polygons_only(shapely.make_valid(geom))
            if geom is None or geom.is_empty:
                stats["empty_dropped"] += 1
                continue
            if geom.geom_type == "Polygon":
                geom = shapely.MultiPolygon([geom])
            if _crosses_antimeridian(geom):
                stats["crossing_antimeridian"] += 1
            geom = split_at_antimeridian(geom)
            if _crosses_antimeridian(geom):
                stats["crossing_after_fix"] += 1
            name = str(props.get("shapeName") or "").strip()
            if not name:
                name = credits.get(iso, {}).get("name") or iso
                stats["unnamed"] += 1
            regions.append((iso, name, geom))
            centers.append((iso, name, geom.representative_point()))
            per_country[iso].append(geom)
            m = meta.get(iso)
            credits[iso] = {
                "name": (m or {}).get("boundaryName") or name,
                "source": (m or {}).get("boundarySource") or "",
                "license": (m or {}).get("boundaryLicense") or "",
                "level": level,
            }

    # --- overlap / gap check inside each country: sum of parts vs. their union
    overlapping = []
    countries = []
    for iso, geoms in per_country.items():
        union = unary_union(geoms)
        countries.append((iso, union))
        sum_area = sum(g.area for g in geoms)
        if union.area > 0 and sum_area / union.area > 1.01:
            overlapping.append((iso, round(sum_area / union.area, 3)))
    stats["countries_with_overlap"] = len(overlapping)

    # antimeridian, measured per ring: a ring that still has to leave [-180, 180]
    wide = [(iso, name) for iso, name, g in regions if _crosses_antimeridian(g)]
    stats["spanning_antimeridian_after"] = len(wide)

    # --- write
    feats = []
    seen = collections.Counter()
    for iso, name, geom in sorted(regions, key=lambda r: (r[0], r[1])):
        seen[iso] += 1
        feats.append({
            "type": "Feature",
            "properties": {"id": f"{iso}-{seen[iso]:03d}", "iso": iso, "name": name},
            "geometry": round_coords(mapping(geom)),
        })
    json.dump({"type": "FeatureCollection", "features": feats},
              open(os.path.join(OUT, "admin1.geojson"), "w", encoding="utf-8"), separators=(",", ":"), ensure_ascii=False)

    points = []
    seen_c = collections.Counter()
    for iso, name, pt in sorted(centers, key=lambda r: (r[0], r[1])):
        seen_c[iso] += 1
        points.append({"id": f"{iso}-{seen_c[iso]:03d}", "iso": iso, "name": name,
                       "lon": round(pt.x, 5), "lat": round(pt.y, 5)})
    json.dump(points, open(os.path.join(OUT, "centers.json"), "w", encoding="utf-8"),
              separators=(",", ":"), ensure_ascii=False)

    cfeats = [{"type": "Feature", "properties": {"iso": iso}, "geometry": round_coords(mapping(union))}
              for iso, union in sorted(countries)]
    json.dump({"type": "FeatureCollection", "features": cfeats},
              open(os.path.join(OUT, "countries.geojson"), "w", encoding="utf-8"), separators=(",", ":"))
    json.dump(credits, open(os.path.join(OUT, "credits.json"), "w", encoding="utf-8"), indent=1, ensure_ascii=False)

    for key in ("features_read", "invalid_repaired", "empty_dropped", "unnamed",
                "countries_with_overlap", "crossing_antimeridian", "crossing_after_fix",
                "spanning_antimeridian_after"):
        print(f"{key:24} {stats[key]}")
    print(f"{'regions_written':24} {len(feats)}")
    print(f"{'countries_written':24} {len(cfeats)}")
    assert len(points) == len(feats), "centers and regions must match 1:1"
    assert [p["id"] for p in points] == [f["properties"]["id"] for f in feats], "region ids must match"
    for fn in ("admin1.geojson", "countries.geojson", "centers.json", "credits.json"):
        print(f"{fn:24} {os.path.getsize(os.path.join(OUT, fn)) / 1e6:7.1f} MB")
    if overlapping:
        print("countries where regions overlap each other (sum/union):", overlapping[:12])
    out_of_world = [(iso, [round(v, 1) for v in g.bounds]) for iso, _n, g in regions
                    if g.bounds[0] < -180.001 or g.bounds[2] > 180.001]
    print(f"{'outside_lon_180':24} {len(out_of_world)}", out_of_world[:6])
    if wide:
        print("STILL crossing the antimeridian (iso, name):", wide[:12])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
