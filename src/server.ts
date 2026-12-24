
import app from "./app";

import { env } from "./config/env";

import {
  connectDatabase,
  disconnectDatabase,
} from "./config/database";

import {
  connectRedis,
  disconnectRedis,
} from "./config/redis";

async function startServer() {
  try {
    // Connect PostgreSQL
    await connectDatabase();

    // Connect Redis
    await connectRedis();

    // Start Express server
    const server = app.listen(env.PORT, () => {
      console.log(
        `Tomato Dispatch API running on port ${env.PORT}`
      );

      console.log(
        `Swagger docs: http://localhost:${env.PORT}/docs`
      );
    });

    let shuttingDown = false;

    async function shutdown() {
      if (shuttingDown) return;
      shuttingDown = true;

      console.log("Shutting down server...");

      server.close(async () => {
        try {
          await disconnectRedis();
          await disconnectDatabase();

          console.log("All connections closed");
          process.exit(0);
        } catch (error) {
          console.error("Shutdown error:", error);
          process.exit(1);
        }
      });
    }

    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);

  } catch (error) {
    console.error("Failed to start server:", error);

    await disconnectRedis().catch(() => {});
    await disconnectDatabase().catch(() => {});

    process.exit(1);
  }
}

startServer();
