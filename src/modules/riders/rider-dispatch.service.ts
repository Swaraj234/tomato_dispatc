
import { prisma } from "../../config/database";
import { redis } from "../../config/redis";

// Search settings
const DEFAULT_RADIUS_KM = 5;
const RIDER_ONLINE_THRESHOLD_SECONDS = 60;

export async function findNearbyAvailableRiders(
  latitude: number,
  longitude: number,
  radiusKm: number = DEFAULT_RADIUS_KM
) {
  // Step 1: Search nearby riders using Redis GEO.
  // Redis returns rider IDs sorted by distance (nearest first).

  const nearbyRiderIds = await redis.geoSearch(
    "riders:locations",
    {
      longitude,
      latitude,
    },
    {
      radius: radiusKm,
      unit: "km",
    },
    {
      // No COUNT limit: full or offline riders must not use up the
      // result slots and hide eligible riders further away.
      SORT: "ASC",
    }
  );

  // No nearby riders found
  if (nearbyRiderIds.length === 0) {
    return [];
  }

  // Step 2: Calculate the online cutoff time.
  const cutoffTime = new Date(
    Date.now() - RIDER_ONLINE_THRESHOLD_SECONDS * 1000
  );

  // Step 3: Verify riders using PostgreSQL.
  const riders = await prisma.rider.findMany({
    where: {
      id: {
        in: nearbyRiderIds,
      },
      isAvailable: true,
      lastSeenAt: {
        gte: cutoffTime,
      },
      latitude: {
        not: null,
      },
      longitude: {
        not: null,
      },
    },
    select: {
      id: true,
      userId: true,
      latitude: true,
      longitude: true,
      capacity: true,
      activeLoad: true,
      isAvailable: true,
      lastSeenAt: true,
    },
  });

  // Step 4: Remove riders who have reached their capacity.
  const eligibleRiders = riders.filter(
    (rider) => rider.activeLoad < rider.capacity
  );

  // Step 5: Preserve Redis distance order.
  const riderMap = new Map(
    eligibleRiders.map((rider) => [rider.id, rider])
  );

  const sortedRiders = nearbyRiderIds
    .map((id) => riderMap.get(id))
    .filter((rider) => rider !== undefined);

  return sortedRiders;
}
