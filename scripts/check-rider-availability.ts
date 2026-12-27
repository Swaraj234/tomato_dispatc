
import { prisma } from "../src/config/database";
import {
  redis,
  connectRedis,
  disconnectRedis,
} from "../src/config/redis";

async function main() {
  const cutoff = new Date(Date.now() - 60 * 1000);
  await connectRedis();

  const riders = await prisma.rider.findMany({
    where: {
      user: {
        email: {
          startsWith: "eval-rider-",
        },
      },
    },
    select: {
      id: true,
      isAvailable: true,
      activeLoad: true,
      capacity: true,
      lastSeenAt: true,
      latitude: true,
      longitude: true,
    },
  });

  const online = riders.filter(
    (r) => r.lastSeenAt && r.lastSeenAt >= cutoff
  );

  const available = riders.filter(
    (r) =>
      r.isAvailable &&
      r.activeLoad < r.capacity &&
      r.lastSeenAt &&
      r.lastSeenAt >= cutoff
  );

  const geoCount = await redis.zCard("riders:locations");

  console.log({
    totalRiders: riders.length,
    onlineRiders: online.length,
    availableRiders: available.length,
    redisGeoMembers: geoCount,
  });

  console.log("Sample riders:", riders.slice(0, 5));

 await disconnectRedis();
await prisma.$disconnect();
}

main().catch(async (error) => {
  console.error(error);
 await disconnectRedis();
await prisma.$disconnect();
  process.exit(1);
});
