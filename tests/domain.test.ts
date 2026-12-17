import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  DEFAULT_TIERS,
  MMI_LEVEL,
  alertTier,
  intensityFloatToMmi,
  intensityIndexToMmi,
  mmiColor,
  mmiDescription,
  mmiRoman,
  mmiStyle,
  mmiToIndex,
} from "../src/domain/mmi.ts";
import { circlePolygon, destination, gcdKm, magColor, wrapLon } from "../src/lib/geo.ts";
import { longParts, partsOf, phraseGlossEs } from "../src/lib/spoken.ts";

describe("spoken countdown", () => {
  it("maps single digits, ten, and arrival cue", () => {
    assert.deepEqual(partsOf(0), ["arrive"]);
    assert.deepEqual(partsOf(-3), ["arrive"]);
    assert.deepEqual(partsOf(1), ["1"]);
    assert.deepEqual(partsOf(9), ["9"]);
    assert.deepEqual(partsOf(10), ["10"]);
  });

  it("maps tens and ticks above 10s", () => {
    assert.deepEqual(partsOf(15), ["ding"]);
    assert.deepEqual(partsOf(20), ["2x", "x0", "second"]);
    assert.deepEqual(partsOf(90), ["9x", "x0", "second"]);
  });

  it("maps hundreds up to 290s and falls back to ding above 299s", () => {
    assert.deepEqual(partsOf(100), ["1xx", "second"]);
    assert.deepEqual(partsOf(130), ["1xx", "3x", "x0", "second"]);
    assert.deepEqual(partsOf(200), ["2xx", "second"]);
    assert.deepEqual(partsOf(290), ["2xx", "9x", "x0", "second"]);
    assert.deepEqual(partsOf(300), ["ding"]);
  });

  it("announces full time on first longParts call", () => {
    assert.deepEqual(longParts(15, true), ["x5", "second"]);
    assert.deepEqual(longParts(45, true), ["4x", "x5", "second"]);
    assert.deepEqual(longParts(105, true), ["1xx", "0", "5", "second"]);
    assert.deepEqual(longParts(110, true), ["1xx", "1", "x0", "second"]);
    assert.deepEqual(longParts(115, true), ["1xx", "1", "x5", "second"]);
    assert.deepEqual(longParts(205, true), ["2xx", "0", "5", "second"]);
    assert.deepEqual(longParts(45, false), ["ding"]);
  });

  it("formats Spanish glosses accurately", () => {
    assert.equal(phraseGlossEs(["arrive"]), "Llegada de onda S");
    assert.equal(phraseGlossEs(["alert", "arrive"]), "Alerta · Llegada de onda S");
    assert.equal(phraseGlossEs(["1xx", "3x", "x0", "second"]), "130 segundos");
    assert.equal(phraseGlossEs(["2xx", "0", "5", "second"]), "205 segundos");
    assert.equal(phraseGlossEs(["4x", "x5", "second"]), "45 segundos");
    assert.equal(phraseGlossEs(["alert", "10"]), "Alerta · 10 s");
  });
});

describe("MMI scale translation", () => {
  it("converts shindo indices monotonically and inverts cleanly", () => {
    assert.equal(intensityIndexToMmi(0), MMI_LEVEL.NONE);
    assert.equal(intensityIndexToMmi(1), MMI_LEVEL.II);
    assert.equal(intensityIndexToMmi(4), MMI_LEVEL.V);
    assert.equal(intensityIndexToMmi(9), MMI_LEVEL.X);
    assert.equal(mmiToIndex(MMI_LEVEL.V), 4);
    assert.equal(mmiToIndex(MMI_LEVEL.I), 0);
  });

  it("handles continuous shindo thresholds and Roman labels", () => {
    assert.equal(intensityFloatToMmi(0.4), MMI_LEVEL.NONE);
    assert.equal(intensityFloatToMmi(3.7), MMI_LEVEL.V);
    assert.equal(mmiRoman(0), "—");
    assert.equal(mmiRoman(5), "V");
    assert.equal(mmiRoman(12), "XII");
    assert.ok(mmiDescription(5).length > 0);
    assert.equal(mmiColor(0), "");
    assert.equal(mmiColor(6), mmiStyle(6).bg);
  });

  it("classifies alert tiers against default policy", () => {
    assert.equal(alertTier(MMI_LEVEL.III, DEFAULT_TIERS), "none");
    assert.equal(alertTier(MMI_LEVEL.IV, DEFAULT_TIERS), "soft");
    assert.equal(alertTier(MMI_LEVEL.V, DEFAULT_TIERS), "alert");
  });
});

describe("geo helpers", () => {
  it("computes great-circle distance and destination", () => {
    assert.equal(gcdKm(10.5, -66.9, 10.5, -66.9), 0);
    const p = destination(10.5, -66.9, 90, 100);
    const dist = gcdKm(10.5, -66.9, p.lat, p.lon);
    assert.ok(Math.abs(dist - 100) < 0.1, `expected ~100 km, got ${dist}`);
  });

  it("wraps longitudes, generates closed circle polygons, and picks magnitude colors", () => {
    assert.equal(wrapLon(190), -170);
    assert.equal(wrapLon(-190), 170);
    const poly = circlePolygon(10.5, -66.9, 50, 36);
    assert.equal(poly.type, "Polygon");
    assert.equal(poly.coordinates[0].length, 37);
    assert.equal(magColor(6.2), "#ff2d2d");
    assert.equal(magColor(3.5), "#4fc3f7");
  });
});
