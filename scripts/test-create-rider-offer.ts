
import {
  connectDatabase,
  disconnectDatabase,
} from "../src/config/database";

import {
  connectRedis,
  disconnectRedis,
} from "../src/config/redis";

import {
  createRiderOffer,
} from "../src/modules/riders/rider-offer.service";

const ORDER_ID = "1fcb61a7-34b9-4b4c-9415-416663e6b157";

async function testCreateRiderOffer() {
  try {
    await connectDatabase();
    await connectRedis();

    console.log("Creating rider offer...");

    const result = await createRiderOffer(ORDER_ID);

    console.log("Rider offer created successfully!");
    console.log("Offer ID:", result.offer.id);
    console.log("Order ID:", result.offer.orderId);
    console.log("Rider ID:", result.rider.id);
    console.log("Expires at:", result.offer.expiresAt);
  } catch (error) {
    console.error("Failed to create rider offer:", error);
    process.exitCode = 1;
  } finally {
    await disconnectRedis();
    await disconnectDatabase();
  }
}

testCreateRiderOffer();
