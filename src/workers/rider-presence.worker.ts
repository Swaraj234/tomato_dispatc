
import { prisma } from "../config/database";

const OFFLINE_THRESHOLD_SECONDS = 60;
const CHECK_INTERVAL_MS = 10_000;

export async function checkOfflineRiders() {
  try {
    const cutoffTime = new Date(
      Date.now() - OFFLINE_THRESHOLD_SECONDS * 1000
    );

    const result = await prisma.rider.updateMany({
      where: {
        isAvailable: true,
        OR: [
          { lastSeenAt: null },
          { lastSeenAt: { lt: cutoffTime } },
        ],
      },
      data: {
        isAvailable: false,
      },
    });

    if (result.count > 0) {
      console.log(
        `[Rider Presence] Marked ${result.count} rider(s) offline`
      );
    }
  } catch (error) {
    console.error(
      "[Rider Presence] Offline detection failed:",
      error
    );
  }
}

export function startRiderPresenceWorker() {
  console.log("[Rider Presence] Worker started");

  // Check immediately when the worker starts.
  void checkOfflineRiders();

  // Then check every 10 seconds.
  const interval = setInterval(() => {
    void checkOfflineRiders();
  }, CHECK_INTERVAL_MS);

  return interval;
}
