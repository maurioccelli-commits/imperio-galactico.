export type FleetComposition = Record<string, number>;

export type CombatShipStats = Record<string, { attack: number; defense: number }>;

export interface FleetLosses {
  lost: FleetComposition;
  survivors: FleetComposition;
}

export interface FleetBattleResult {
  attackPower: number;
  defensePower: number;
  attackerWon: boolean;
  attacker: FleetLosses;
  defender: FleetLosses;
}

/**
 * Resolves the existing fleet-combat rules without database or server dependencies.
 * Keeps the same power, loss-ratio caps, and per-ship rounding used by the game.
 */
export function resolveFleetBattle(
  attackerFleet: FleetComposition,
  defenderFleet: FleetComposition,
  shipStats: CombatShipStats
): FleetBattleResult {
  const power = (fleet: FleetComposition, field: "attack" | "defense") =>
    Object.entries(fleet).reduce(
      (sum, [type, quantity]) => sum + (shipStats[type]?.[field] || 0) * Number(quantity),
      0
    );

  const attackPower = power(attackerFleet, "attack");
  const defensePower = power(defenderFleet, "defense");
  const totalPower = Math.max(1, attackPower + defensePower);
  const attackerLossRatio = Math.min(0.85, (defensePower / totalPower) * 1.2);
  const defenderLossRatio = Math.min(0.95, (attackPower / totalPower) * 1.2);

  const calculateLosses = (fleet: FleetComposition, ratio: number): FleetLosses => {
    const lost: FleetComposition = {};
    const survivors: FleetComposition = {};
    for (const [type, quantityRaw] of Object.entries(fleet)) {
      const quantity = Math.max(0, Number(quantityRaw) || 0);
      const count = Math.min(quantity, Math.round(quantity * ratio));
      if (count) lost[type] = count;
      if (quantity - count) survivors[type] = quantity - count;
    }
    return { lost, survivors };
  };

  return {
    attackPower,
    defensePower,
    attackerWon: attackPower > defensePower,
    attacker: calculateLosses(attackerFleet, attackerLossRatio),
    defender: calculateLosses(defenderFleet, defenderLossRatio)
  };
}
