import { createRiderOffer } from "../src/modules/riders/rider-offer.service";
import {
  connectRedis,
  disconnectRedis,
} from "../src/config/redis";
import { prisma } from "../src/config/database";

async function main() {
  try {
    await connectRedis();

    const result = await createRiderOffer(
      "3ad938da-4352-4367-a279-1247396a5e0b"
    );

    console.log("Rider offer result:", result);
  } catch (error) {
    console.error("Failed to create rider offer:", error);
  } finally {
    await disconnectRedis();
    await prisma.$disconnect();
  }
}

main();