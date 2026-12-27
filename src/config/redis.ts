
import { createClient } from "redis";
import { env } from "./env";

// Main Redis client: GEO commands and normal operations
export const redis = createClient({
  url: env.REDIS_URL,
});

// Publisher: sends rider location updates
export const redisPublisher = createClient({
  url: env.REDIS_URL,
});

// Subscriber: listens for rider location updates
export const redisSubscriber = createClient({
  url: env.REDIS_URL,
});

// Redis event handlers
const clients = [
  redis,
  redisPublisher,
  redisSubscriber,
];

for (const client of clients) {
  client.on("error", (error) => {
    console.error("Redis error:", error);
  });
}

redis.on("connect", () => {
  console.log("Redis connecting...");
});

redis.on("ready", () => {
  console.log("Redis connected successfully");
});

// Connect all Redis clients
export async function connectRedis() {
  await Promise.all(
    clients.map(async (client) => {
      if (!client.isOpen) {
        await client.connect();
      }
    })
  );
}

// Disconnect all Redis clients
export async function disconnectRedis() {
  await Promise.all(
    clients.map(async (client) => {
      if (client.isOpen) {
        await client.quit();
      }
    })
  );
}

// Create an independent Redis subscriber for each SSE connection.
export function createTrackingSubscriber() {
  const subscriber = redisSubscriber.duplicate();

  subscriber.on("error", (error) => {
    console.error("Tracking Redis error:", error);
  });

  return subscriber;
}