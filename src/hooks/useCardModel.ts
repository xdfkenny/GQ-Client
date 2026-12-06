import { useMemo } from "react";

import { computeCountdown } from "@/domain/countdown";
import { intensityFloatToMmi, mmiStyle } from "@/domain/mmi";
import { sortLiveQuakes } from "@/lib/quakeStore";
import type { Cluster, Quake } from "@/lib/status";
import type { CardTier } from "@/lib/uiTypes";

interface Args {
  homeEewGate: boolean;
  homeQuake: Quake | null;
  /** ETA already computed for the home threat, reused instead of recomputing. */
  homeCountdown: (ReturnType<typeof computeCountdown> & { at: number }) | null;
  /** Animation tick: refreshes the ETA of the card every frame. */
  clock: number;
  liveQuakes: Quake[];
  liveCardIdx: number;
  clusters: Cluster[] | undefined;
  isDrill: boolean;
  homeLat: number;
  homeLon: number;
}

export interface CardModel {
  primaryGlobalQuake: Quake | null;
  topCluster: Cluster | null;
  cardQuake: Quake | null;
  cardCountdown: (ReturnType<typeof computeCountdown> & { at: number }) | null;
  cardMmi: number;
  cardMmiStyle: ReturnType<typeof mmiStyle>;
  cardTier: CardTier | null;
  cardStateLabel: string;
}

/** Everything the big alert card renders: which quake, its ETA, MMI and tier. */
export function useCardModel({
  homeEewGate,
  homeQuake,
  homeCountdown,
  clock,
  liveQuakes,
  liveCardIdx,
  clusters,
  isDrill,
  homeLat,
  homeLon,
}: Args): CardModel {
  const orderedQuakes = sortLiveQuakes(liveQuakes);
  const primaryGlobalQuake =
    !homeEewGate && orderedQuakes.length > 0 ? orderedQuakes[liveCardIdx % orderedQuakes.length] : null;

  const topCluster =
    !homeEewGate && !primaryGlobalQuake && (clusters?.length ?? 0) > 0
      ? [...(clusters ?? [])].sort((a, b) => b.level - a.level)[0]
      : null;

  const cardQuake = homeEewGate && homeQuake ? homeQuake : primaryGlobalQuake;

  const cardCountdown = useMemo(() => {
    if (!cardQuake) return null;
    if (homeEewGate && homeQuake && homeCountdown && cardQuake === homeQuake) return homeCountdown;
    // `clock` carries the timestamp of the last animation tick: reading it
    // keeps the calculation pure (no `Date.now()` during render) while still
    // advancing 10 times per second.
    const at = clock;
    return {
      ...computeCountdown(
        {
          lat: cardQuake.lat,
          lon: cardQuake.lon,
          depth: cardQuake.depth,
          mag: cardQuake.magnitude,
        },
        { lat: homeLat, lon: homeLon },
        (at - cardQuake.origin) / 1000,
      ),
      at,
    };
    // `clock` ticks so an in-flight card keeps counting down
  }, [cardQuake, homeEewGate, homeQuake, homeCountdown, homeLat, homeLon, clock]);

  const cardMmi = cardCountdown ? intensityFloatToMmi(cardCountdown.intensityFloat) : 0;
  const cardMmiStyle = mmiStyle(cardMmi);

  const cardTier: CardTier | null = cardQuake
    ? isDrill
      ? "drill"
      : !homeEewGate
        ? "detected"
        : cardMmi >= 6
          ? "strong"
          : cardMmi >= 4
            ? "warning"
            : "advisory"
    : topCluster
      ? "cluster"
      : null;

  const cardStateLabel =
    cardTier === "drill"
      ? "SIMULACRO"
      : cardTier === "strong"
        ? "Sacudida fuerte"
        : cardTier === "warning"
          ? "¡Alerta sísmica!"
          : cardTier === "advisory"
            ? "Alerta temprana"
            : cardTier === "cluster"
              ? "Cluster en detección"
              : "Sismo detectado";

  return {
    primaryGlobalQuake,
    topCluster,
    cardQuake,
    cardCountdown,
    cardMmi,
    cardMmiStyle,
    cardTier,
    cardStateLabel,
  };
}
