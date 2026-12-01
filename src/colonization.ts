export type ColonizationFleet = Record<string, number>;

export function canFoundColony(
  target: { ownerId?: string | null; mainOwnerId?: string | null; habitability: number },
  ownedPlanetCount: number,
  colonyLimit: number
): boolean {
  return !target.ownerId && !target.mainOwnerId && target.habitability > 0 &&
    Number.isInteger(ownedPlanetCount) && ownedPlanetCount >= 0 &&
    Number.isInteger(colonyLimit) && colonyLimit > 0 && ownedPlanetCount < colonyLimit;
}

export interface ColonizationArrival {
  success: boolean;
  escortsToReturn: ColonizationFleet;
  colonizersConsumed: number;
}

/**
 * Applies the established arrival rules without database dependencies.
 * Colonizers are consumed on either outcome; non-colonizer ships return home.
 */
export function resolveColonizationArrival(
  fleet: ColonizationFleet,
  targetAvailable: boolean
): ColonizationArrival {
  const success = targetAvailable;
  const escortsToReturn = Object.fromEntries(
    Object.entries(fleet).filter(([type, quantity]) =>
      type !== "colonizer" && Number(quantity) > 0
    )
  );
  return {
    success,
    escortsToReturn,
    colonizersConsumed: Math.max(0, Number(fleet.colonizer) || 0)
  };
}

/** Preserves the current launch fuel rule: ceil(distance * total ships * 2). */
export function colonizationFuelCost(distance: number, fleet: ColonizationFleet): bigint {
  const totalShips = Object.values(fleet).reduce(
    (sum, quantity) => sum + Math.max(0, Number(quantity) || 0),
    0
  );
  return BigInt(Math.ceil(distance * totalShips * 2));
}
