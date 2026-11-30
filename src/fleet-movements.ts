export function isFleetMovementDue(status: string, arrivesAt: Date, now: Date): boolean {
  return status === "outbound" && arrivesAt.getTime() <= now.getTime();
}

export function fleetMovementFuelCost(distance: number, quantity: number): bigint {
  return BigInt(Math.ceil(distance * quantity * 1.5));
}
