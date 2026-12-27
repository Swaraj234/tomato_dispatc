
import { connectDatabase, disconnectDatabase } from "../src/config/database";
import { connectRedis, disconnectRedis } from "../src/config/redis";
import { findNearbyAvailableRiders } from "../src/modules/riders/rider-dispatch.service";

async function testNearbyRiders() {
  try {
    await connectDatabase();
    await connectRedis();

    console.log("Searching for nearby riders...");

    const riders = await findNearbyAvailableRiders(
      20.7002,  // Latitude
      77.0082,  // Longitude
      5         // Search radius in km
    );

    console.log("Nearby available riders:");

    console.table(riders);
  } catch (error) {
    console.error("Test failed:", error);
    process.exitCode = 1;
  } finally {
    await disconnectRedis();
    await disconnectDatabase();
  }
}

testNearbyRiders();
