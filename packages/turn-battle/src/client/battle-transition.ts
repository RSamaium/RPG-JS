import type { RpgTransitionOption } from "@rpgjs/common";
import type { BattleTransition } from "../core";

interface WithTransition {
  transition?: BattleTransition;
}

/** The transition chosen for this battle, else the default of the client. "none" keeps the fade of the battle. */
export function battleTransition(battle: WithTransition, defaults: WithTransition, way: keyof BattleTransition): RpgTransitionOption | undefined {
  const chosen = battle.transition?.[way] ?? defaults.transition?.[way];
  const id = typeof chosen === "string" ? chosen : chosen?.id;
  return id === "none" ? undefined : chosen;
}
