import { useEffect, useState } from "react";
import type { FeatureCollection } from "geojson";

import { loadCapitals, type RegionCenter } from "@/lib/staticData";

/** Country capitals (map dots) plus the choropleth sample points. */
export function useStaticGeoData(): {
  capitals: FeatureCollection | null;
  regionCenters: RegionCenter[];
} {
  const [capitals, setCapitals] = useState<FeatureCollection | null>(null);
  const [regionCenters, setRegionCenters] = useState<RegionCenter[]>([]);

  useEffect(() => {
    loadCapitals()
      .then(setCapitals)
      .catch(() => setCapitals({ type: "FeatureCollection", features: [] }));
    fetch("/geo/centers.json")
      .then((r) => r.json())
      .then(setRegionCenters)
      .catch(() => undefined);
  }, []);

  return { capitals, regionCenters };
}
