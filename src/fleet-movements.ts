export function shouldTransferFleetOnArrival(missionType: string): boolean {
  return missionType === "transfer" || missionType === "return";
}

export function fleetReturnTravelSeconds(distance: number, shipSpeeds: number[]): number {
  const validSpeeds = shipSpeeds.filter(speed => Number.isFinite(speed) && speed > 0);
  const slowestSpeed = validSpeeds.length ? Math.min(...validSpeeds) : 60;
  return Math.max(60, Math.ceil(distance / slowestSpeed * 3600));
}

export function isFleetMovementDue(status: string, arrivesAt: Date, now: Date): boolean {
  return status === "outbound" && arrivesAt.getTime() <= now.getTime();
}

export function fleetMovementFuelCost(distance: number, quantity: number): bigint {
  return BigInt(Math.ceil(distance * quantity * 1.5));
}


export async function retrySerializableTransaction<T>(operation: () => Promise<T>, maxAttempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error
        ? String((error as { code?: unknown }).code)
        : "";
      if (code !== "P2034" || attempt >= maxAttempts) throw error;
    }
  }
}

export function selectSafeFleetReturnPlanet<T extends { ownerId?: string | null; mainOwnerId?: string | null }>(
  origin: T | null | undefined,
  capital: T | null | undefined,
  playerId: string
): T | null {
  const belongsToPlayer = (planet: T | null | undefined) =>
    !!planet && (planet.ownerId === playerId || planet.mainOwnerId === playerId);
  if (belongsToPlayer(origin)) return origin!;
  if (belongsToPlayer(capital)) return capital!;
  return null;
}


export function isInterceptEligible(
  targetStatus: string,
  targetArrivesAt: Date,
  interceptArrivesAt: Date
): boolean {
  return targetStatus === "outbound" && targetArrivesAt.getTime() > interceptArrivesAt.getTime();
}


export function fleetMovementRetryAt(now: Date, delaySeconds = 900): Date {
  const safeDelay = Number.isFinite(delaySeconds) ? Math.max(60, Math.floor(delaySeconds)) : 900;
  return new Date(now.getTime() + safeDelay * 1000);
}


export function shouldReturnPirateInterceptionFleet(interceptorWon: boolean, survivingColonizers: number): boolean {
  return interceptorWon || survivingColonizers <= 0;
}


export function isNeutralPirateBase(ownerId: string | null | undefined, mainOwnerId: string | null | undefined): boolean {
  return ownerId == null && mainOwnerId == null;
}
