
import { Router } from "express";
import { prisma } from "../config/database";
import { redis } from "../config/redis";

const router = Router();
/**
 * @swagger
 * /api/health:
 *   get:
 *     summary: Check backend service health
 *     tags: [Health]
 *     responses:
 *       200:
 *         description: All services are healthy
 *       503:
 *         description: A service is unavailable
 */
router.get("/", async (req, res) => {
  const results = await Promise.allSettled([
    prisma.$queryRaw`SELECT 1`,
    redis.ping(),
  ]);

  const databaseConnected = results[0].status === "fulfilled";
  const redisConnected = results[1].status === "fulfilled";

  const healthy = databaseConnected && redisConnected;

  res.status(healthy ? 200 : 503).json({
    success: healthy,
    message: healthy
      ? "All services are healthy"
      : "One or more services are unavailable",
    services: {
      database: databaseConnected ? "connected" : "disconnected",
      redis: redisConnected ? "connected" : "disconnected",
    },
    timestamp: new Date().toISOString(),
  });
});

export default router;
