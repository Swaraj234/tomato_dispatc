
import { prisma } from "../../config/database";
import { calculateDistance, calculateETA } from "../../utils/eta";

type DelayAssessment = {
  isDelayed: boolean;
  reason: string | null;
  elapsedMinutes: number | null;
  thresholdMinutes: number | null;
};

export function classifyOrderDelay(
  status: string,
  events: { status: string; createdAt: Date }[],
  hasAssignedRider: boolean
): DelayAssessment {
  const thresholds: Record<string, number> = {
    PLACED: 5,
    ACCEPTED: 15,
    READY: 5,
    PICKED_UP: 30,
  };

  const threshold = thresholds[status];

  if (threshold === undefined) {
    return {
      isDelayed: false,
      reason: null,
      elapsedMinutes: null,
      thresholdMinutes: null,
    };
  }

  const latestEvent = [...events]
    .reverse()
    .find((event) => event.status === status);

  if (!latestEvent) {
    return {
      isDelayed: false,
      reason: "Unable to determine stage duration",
      elapsedMinutes: null,
      thresholdMinutes: threshold,
    };
  }

  const elapsedMinutes = Math.floor(
    (Date.now() - latestEvent.createdAt.getTime()) / 60000
  );

  let reason: string;

  switch (status) {
    case "PLACED":
      reason = "Waiting for restaurant acceptance";
      break;

    case "ACCEPTED":
      reason =
        "Restaurant preparation is taking longer than expected";
      break;

    case "READY":
      reason = hasAssignedRider
        ? "Rider pickup is taking longer than expected"
        : "Waiting for rider assignment";
      break;

    case "PICKED_UP":
      reason = "Delivery is taking longer than expected";
      break;

    default:
      reason = "Unknown delay";
  }

  const isDelayed = elapsedMinutes > threshold;

  return {
    isDelayed,
    reason: isDelayed ? reason : null,
    elapsedMinutes,
    thresholdMinutes: threshold,
  };
}

export async function getOrderInformation(
  orderId: string,
  customerId: string
) {
  const order = await prisma.order.findFirst({
    where: {
      id: orderId,
      customerId,
    },
    include: {
      restaurant: true,
      assignedRider: true,
      events: {
        orderBy: {
          createdAt: "asc",
        },
      },
    },
  });

  if (!order) {
    return null;
  }

  // Classify possible delays using actual order-event timestamps.
  const delayAssessment = classifyOrderDelay(
    order.status,
    order.events,
    Boolean(order.assignedRiderId)
  );

  let etaMinutes: number | null = null;
  let riderLocation: {
    latitude: number;
    longitude: number;
    lastSeenAt: Date;
  } | null = null;

  // Only use recent rider location data.
  const riderIsOnline =
    order.assignedRider?.isAvailable === true &&
    order.assignedRider.lastSeenAt != null &&
    Date.now() - order.assignedRider.lastSeenAt.getTime() <= 60_000;

  if (
    riderIsOnline &&
    order.assignedRider?.latitude != null &&
    order.assignedRider.longitude != null
  ) {
    riderLocation = {
      latitude: order.assignedRider.latitude,
      longitude: order.assignedRider.longitude,
      lastSeenAt: order.assignedRider.lastSeenAt!,
    };

    if (
      order.deliveryLatitude != null &&
      order.deliveryLongitude != null
    ) {
      const distance = calculateDistance(
        riderLocation.latitude,
        riderLocation.longitude,
        order.deliveryLatitude,
        order.deliveryLongitude
      );

      etaMinutes = calculateETA(distance);
    }
  }

  return {
    orderId: order.id,
    status: order.status,
    total: order.total.toString(),
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,

    restaurant: {
      name: order.restaurant.name,
    },

    rider: order.assignedRider
      ? {
          location: riderLocation,
          isAvailable: order.assignedRider.isAvailable,
        }
      : null,

    etaMinutes,

    // Include delay assessment for AI Support.
    delayAssessment,

    history: order.events.map((event) => ({
      status: event.status,
      note: event.note,
      time: event.createdAt,
    })),
  };
}
