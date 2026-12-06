import { IconAlert, IconFlask, IconVolumeOff, IconVolumeOn } from "@/components/icons";
import type { CountdownResult } from "@/domain/countdown";
import { mmiDescription, mmiRoman } from "@/domain/mmi";
import { formatClock24, sourceMetaEs } from "@/lib/format";
import type { Cluster, Quake } from "@/lib/status";
import type { CardTier } from "@/lib/uiTypes";

interface Props {
  cardTier: CardTier;
  cardStateLabel: string;
  cardQuake: Quake | null;
  cardCountdown: (CountdownResult & { at: number }) | null;
  cardMmi: number;
  cardMmiStyle: { bg: string; fg: string; labelEs: string };
  topCluster: Cluster | null;
  hasTopStrip: boolean;
  homeEewGate: boolean;
  isDrill: boolean;
  liveQuakeCount: number;
  liveCardIdx: number;
  etaRecalculating: boolean;
  nowMs: number;
  spokenText: string;
  spokenGloss: string;
  sound: boolean;
  onNextCard: () => void;
  onToggleSound: () => void;
  onStopDrill: () => void;
  onFocusCard: () => void;
  onFocusCluster: () => void;
}

/** Big alert card: home EEW / drill countdown, worldwide "detected" card, cluster card. */
export function AlertCard({
  cardTier,
  cardStateLabel,
  cardQuake,
  cardCountdown,
  cardMmi,
  cardMmiStyle,
  topCluster,
  hasTopStrip,
  homeEewGate,
  isDrill,
  liveQuakeCount,
  liveCardIdx,
  etaRecalculating,
  nowMs,
  spokenText,
  spokenGloss,
  sound,
  onNextCard,
  onToggleSound,
  onStopDrill,
  onFocusCard,
  onFocusCluster,
}: Props) {
  return (
    <section
      className={`alert-card is-${cardTier}${hasTopStrip ? " below-strip" : ""}`}
      role="status"
      aria-live={cardTier === "warning" || cardTier === "strong" ? "assertive" : "polite"}
    >
      <div className={`alert-header is-${cardTier}`}>
        <div className="alert-header-left">
          {cardTier === "drill" ? <IconFlask /> : <IconAlert />}
          <span className="alert-state-word">{cardStateLabel}</span>
          {cardQuake && typeof cardQuake.revision === "number" && cardQuake.revision > 0 && (
            <span className="alert-report-tag">Informe {cardQuake.revision}</span>
          )}
        </div>

        <div className="alert-header-right">
          {!homeEewGate && liveQuakeCount > 1 && (
            <button
              type="button"
              className="alert-header-btn"
              onClick={onNextCard}
              title="Ver otro sismo activo"
            >
              {(liveCardIdx % liveQuakeCount) + 1}/{liveQuakeCount}
            </button>
          )}
          <button
            type="button"
            className="alert-header-btn"
            onClick={onToggleSound}
            title={sound ? "Silenciar audio" : "Activar audio"}
            aria-label={sound ? "Silenciar audio" : "Activar audio"}
          >
            {sound ? <IconVolumeOn /> : <IconVolumeOff />}
          </button>
          {isDrill && (
            <button type="button" className="alert-header-btn is-stop" onClick={onStopDrill}>
              Detener
            </button>
          )}
        </div>
      </div>

      {cardQuake && cardCountdown ? (
        <div className="alert-body">
          <div className="alert-hero-row">
            <div
              className="mmi-hero-badge"
              style={{ backgroundColor: cardMmiStyle.bg, color: cardMmiStyle.fg }}
              title={`Intensidad estimada en casa: MMI ${mmiRoman(cardMmi)} (${cardMmiStyle.labelEs})`}
            >
              <span className="mmi-scale-lbl">MMI</span>
              <span className="mmi-roman-val">{mmiRoman(cardMmi)}</span>
              <span className="mmi-tier-word">{cardMmiStyle.labelEs}</span>
            </div>

            <div className="alert-hero-right">
              <div className="alert-place" title={cardQuake.region ?? cardQuake.source ?? "Epicentro"}>
                {cardQuake.region ?? cardQuake.source ?? "Epicentro detectado"}
              </div>
              <div className="alert-mmi-desc">
                {cardMmi > 0 ? mmiDescription(cardMmi) : "Sin sacudida perceptible en casa"}
              </div>

              {homeEewGate || isDrill ? (
                <div className="ps-boxes">
                  <div className="ps-box is-p">
                    <span className="ps-lbl">Onda P</span>
                    <span className="ps-val">
                      {cardCountdown.pSec > 0 ? `${Math.ceil(cardCountdown.pSec)} s` : "Llegó"}
                    </span>
                  </div>
                  <div
                    className={
                      "ps-box is-s" + (cardCountdown.sSec > 0 && cardCountdown.sSec <= 10 ? " is-urgent" : "")
                    }
                  >
                    <span className="ps-lbl">Onda S{etaRecalculating ? " · recalculando" : ""}</span>
                    <span className="ps-val">
                      {cardCountdown.sSec > 0
                        ? `${Math.ceil(cardCountdown.sSec)} s`
                        : cardCountdown.sSec >= -6
                          ? "Ya llegó"
                          : "En curso"}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="ps-boxes">
                  <div className="ps-box is-p">
                    <span className="ps-lbl">Distancia</span>
                    <span className="ps-val">{Math.round(cardCountdown.dist)} km</span>
                  </div>
                  <div className="ps-box is-neutral">
                    <span className="ps-lbl">En curso</span>
                    <span className="ps-val">
                      hace {Math.max(0, Math.round((nowMs - cardQuake.origin) / 1000))} s
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="alert-facts">
            <div className="fact-cell">
              <span className="fact-lbl">Magnitud</span>
              <span className="fact-val">M {cardQuake.magnitude.toFixed(1)}</span>
            </div>
            <div className="fact-cell">
              <span className="fact-lbl">Prof.</span>
              <span className="fact-val">
                {Number.isFinite(cardQuake.depth) ? `${Math.round(cardQuake.depth)} km` : "—"}
              </span>
            </div>
            <div className="fact-cell">
              <span className="fact-lbl">Dist.</span>
              <span className="fact-val">{Math.round(cardCountdown.dist)} km</span>
            </div>
            <div className="fact-cell">
              <span className="fact-lbl">Hora</span>
              <span className="fact-val">{formatClock24(cardQuake.origin)}</span>
            </div>
          </div>

          {(isDrill || homeEewGate) && (
            <div className={`alert-action-line is-${cardTier}`}>
              {cardTier === "advisory" && cardCountdown.sSec > 0
                ? "Mantén la calma y aléjate de las ventanas."
                : "Agáchate, cúbrete y sujétate."}
            </div>
          )}

          {spokenText && (
            <div className="alert-spoken" aria-hidden="true">
              <IconVolumeOn />
              <span>{spokenText}</span>
              {spokenGloss && <span className="alert-spoken-gloss">· {spokenGloss}</span>}
            </div>
          )}

          <div className="alert-footer">
            <span className="alert-source-tag">
              {isDrill ? "Simulacro local" : sourceMetaEs(cardQuake.source).full}
            </span>
            <button type="button" className="alert-focus-btn" onClick={onFocusCard}>
              Enfocar
            </button>
          </div>
        </div>
      ) : (
        topCluster && (
          <div className="alert-body">
            <div className="alert-place">Posible actividad sísmica · Nivel {topCluster.level}</div>
            <div className="alert-footer">
              <span className="alert-source-tag">Detección preliminar GlobalQuake · No oficial</span>
              <button type="button" className="alert-focus-btn" onClick={onFocusCluster}>
                Enfocar
              </button>
            </div>
          </div>
        )
      )}
    </section>
  );
}
