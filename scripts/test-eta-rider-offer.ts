
import { connectDatabase, disconnectDatabase } from "../src/config/database";
import { connectRedis, disconnectRedis } from "../src/config/redis";
import { createRiderOffer } from "../src/modules/riders/rider-offer.service";

async function main() {
  try {
    await connectDatabase();
    await connectRedis();

    const orderId = "670fa622-341a-465b-b20e-5916aa17c3b2";

    const result = await createRiderOffer(orderId);

    console.log("Rider offer created successfully!");
    console.log("Offer ID:", result.offer.id);
    console.log("Rider ID:", result.rider.id);
    console.log("Expires at:", result.offer.expiresAt);
  } catch (error) {
    console.error("Failed to create rider offer:", error);
  } finally {
    await disconnectRedis();
    await disconnectDatabase();
  }
}

main();
