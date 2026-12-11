import type { Html } from "@effect/ui/html";

import { pecuniaUiStyles, sx } from "./styles.js";
import type { Timeframe } from "./timeframe.js";
import { TIMEFRAME_LABEL, timeframes } from "./timeframe.js";

export const timeframeControl = <Msg>(
  h: Html.H<Msg>,
  active: Timeframe,
  pick: (timeframe: Timeframe) => Msg
) =>
  h.div
    .attr("aria-label", TIMEFRAME_LABEL)
    .attr("role", "group")
    .class(sx(pecuniaUiStyles.segmented))
    .children(
      timeframes.map((option) =>
        h.button
          .key(`time:${option.id}`)
          .attr("type", "button")
          .attr("aria-label", `${TIMEFRAME_LABEL}: ${option.label}`)
          .attr("aria-pressed", String(active === option.id))
          .class(
            sx(
              pecuniaUiStyles.segment,
              active === option.id && pecuniaUiStyles.segmentOn
            )
          )
          .on("click", pick(option.id))
          .children(option.label)
      )
    );
