
import "dotenv/config";
import jwt from "jsonwebtoken";
import { prisma } from "../src/config/database";
import { env } from "../src/config/env";
import { enqueueDispatch } from "../src/queues/dispatch.queue";
// --------------------------------------------------
// CONFIGURATION
// --------------------------------------------------

const API_URL = process.env.API_URL ?? "http://localhost:5000";

const TOTAL_RIDERS = 100;
const TOTAL_CUSTOMERS = 200;
const TOTAL_ORDERS = 200;

const TOKEN_OPTIONS = {
  expiresIn: "1d" as const,
};

// --------------------------------------------------
// TYPES
// --------------------------------------------------

interface Actor {
  id: string;
  token: string;
  capacity?: number;
}

interface Actors {
  riders: Actor[];
  restaurants: Array<Actor & { menuItemId: string }>;
  customers: Actor[];
}

// --------------------------------------------------
// API REQUEST HELPER
// --------------------------------------------------

async function apiRequest(
  path: string,
  token: string,
  method = "GET",
  body?: unknown,
  extraHeaders: Record<string, string> = {}
) {
  const response = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...extraHeaders,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

  const text = await response.text();

  let result: any;

  try {
    result = text ? JSON.parse(text) : {};
  } catch {
    result = { rawResponse: text };
  }

  if (!response.ok) {
    throw new Error(
      `${method} ${path} failed (${response.status}): ${JSON.stringify(result)}`
    );
  }

  return result;
}

// --------------------------------------------------
// LOAD EXISTING EVALUATION ACTORS
// --------------------------------------------------

async function loadActors(): Promise<Actors> {
  console.log("\nLoading evaluation actors...");

  const [riderUsers, restaurantUsers, customerUsers] =
    await Promise.all([
      prisma.user.findMany({
        where: {
          role: "RIDER",
          email: { startsWith: "eval-rider-" },
        },
        orderBy: { createdAt: "desc" },
        take: TOTAL_RIDERS,
        include: { rider: true },
      }),

      prisma.user.findMany({
        where: {
          role: "RESTAURANT",
          email: { startsWith: "eval-restaurant-" },
        },
        orderBy: { createdAt: "desc" },
        take: 1,
        include: {
          restaurant: {
            include: { menuItems: true },
          },
        },
      }),

      prisma.user.findMany({
        where: {
          role: "CUSTOMER",
          email: { startsWith: "eval-customer-" },
        },
        orderBy: { createdAt: "desc" },
        take: TOTAL_CUSTOMERS,
      }),
    ]);

  if (
    riderUsers.length !== TOTAL_RIDERS ||
    restaurantUsers.length !== 1 ||
    customerUsers.length !== TOTAL_CUSTOMERS
  ) {
    throw new Error(
      `Expected ${TOTAL_RIDERS} riders, 1 restaurant and ${TOTAL_CUSTOMERS} customers.`
    );
  }

  const riders = riderUsers.map((user) => {
    if (!user.rider) {
      throw new Error(`Rider profile missing for ${user.email}`);
    }

    return {
      id: user.rider.id,
      capacity: user.rider.capacity,
      token: jwt.sign(
        { sub: user.id, role: user.role },
        env.JWT_SECRET,
        TOKEN_OPTIONS
      ),
    };
  });

  const restaurantUser = restaurantUsers[0];

  if (
    !restaurantUser.restaurant ||
    restaurantUser.restaurant.menuItems.length === 0
  ) {
    throw new Error("Restaurant or menu item missing.");
  }

  const restaurant = {
    id: restaurantUser.restaurant.id,
    token: jwt.sign(
      { sub: restaurantUser.id, role: restaurantUser.role },
      env.JWT_SECRET,
      TOKEN_OPTIONS
    ),
    menuItemId: restaurantUser.restaurant.menuItems[0].id,
  };

  const customers = customerUsers.map((user) => ({
    id: user.id,
    token: jwt.sign(
      { sub: user.id, role: user.role },
      env.JWT_SECRET,
      TOKEN_OPTIONS
    ),
  }));

  console.log(
    `Loaded ${riders.length} riders, 1 restaurant and ${customers.length} customers.`
  );

  return {
    riders,
    restaurants: [restaurant],
    customers,
  };
}

// --------------------------------------------------
// RIDER MOVEMENT SIMULATION
// --------------------------------------------------

async function startRiderMovement(riders: Actor[]) {
  console.log("\nStarting rider movement...");

  const positions = new Map(
    riders.map((rider) => [
      rider.id,
      {
        latitude: 18.5204 + (Math.random() - 0.5) * 0.02,
        longitude: 73.8567 + (Math.random() - 0.5) * 0.02,
      },
    ])
  );

  let busy = false;

  async function pingAllRiders() {
    if (busy) return;

    busy = true;

    try {
      const results = await Promise.allSettled(
        riders.map(async (rider) => {
          const position = positions.get(rider.id)!;

          // Move the rider slightly.
          position.latitude += (Math.random() - 0.5) * 0.001;
          position.longitude += (Math.random() - 0.5) * 0.001;

          await apiRequest(
            `/api/riders/${rider.id}/location`,
            rider.token,
            "POST",
            {
              latitude: position.latitude,
              longitude: position.longitude,
            }
          );
        })
      );

      const successful = results.filter(
        (result) => result.status === "fulfilled"
      ).length;

      const failed = riders.length - successful;

      console.log(
        `Rider location updates: ${successful}/${riders.length} successful`
      );

      if (failed > 0) {
        console.log(`Failed location updates: ${failed}`);
      }
    } finally {
      busy = false;
    }
  }

  // Update locations immediately.
  await pingAllRiders();

  // Continue every five seconds.
  const timer = setInterval(() => {
    void pingAllRiders();
  }, 5000);

  return () => clearInterval(timer);
}

// --------------------------------------------------
// PREPARE ORDERS
// --------------------------------------------------


async function prepareOrders(restaurant: Actor) {
  console.log("\nRestaurant accepting and preparing orders...");

  const orders = await prisma.order.findMany({
    where: {
      idempotencyKey: { startsWith: "load-test-" },
    },
    orderBy: { createdAt: "desc" },
    take: TOTAL_ORDERS,
  });

  console.log(`Total load-test orders found: ${orders.length}`);

  if (orders.length !== TOTAL_ORDERS) {
    throw new Error(
      `Expected ${TOTAL_ORDERS} orders, found ${orders.length}.`
    );
  }

  let prepared = 0;
  let skipped = 0;

  // Process only two orders concurrently.
  for (let i = 0; i < orders.length; i += 2) {
    const batch = orders.slice(i, i + 2);

    const results = await Promise.allSettled(
      batch.map(async (order) => {
       if (order.status === "READY") {
  await enqueueDispatch(order.id, `sim-${Date.now()}-${order.id}`);
  return "already-ready";
}
        if (order.status === "PLACED") {
          await apiRequest(
            `/api/orders/${order.id}/status`,
            restaurant.token,
            "POST",
            { status: "ACCEPTED" }
          );
        } else if (order.status !== "ACCEPTED") {
          throw new Error(
            `Order ${order.id} has unexpected status: ${order.status}`
          );
        }

        await apiRequest(
          `/api/orders/${order.id}/status`,
          restaurant.token,
          "POST",
          { status: "READY" }
        );

        return "prepared";
      })
    );

    const failures = results.filter(
      (result) => result.status === "rejected"
    );

    if (failures.length > 0) {
      console.error("Order preparation failures:", failures);
      throw new Error(`${failures.length} orders failed in this batch.`);
    }

    for (const result of results) {
      if (
        result.status === "fulfilled" &&
        result.value === "already-ready"
      ) {
        skipped++;
      } else {
        prepared++;
      }
    }

    console.log(
      `Processed: ${prepared + skipped}/${TOTAL_ORDERS} | Newly prepared: ${prepared} | Already ready: ${skipped}`
    );
  }

  return prepared;
}


// --------------------------------------------------
// SLEEP HELPER
// --------------------------------------------------

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// --------------------------------------------------
// RIDERS CHECK AND ACCEPT OFFERS
// --------------------------------------------------

async function acceptOffersUntilComplete(riders: Actor[]) {
  console.log("\nRiders checking and accepting offers...");

  const timeoutMs = 5 * 60 * 1000;
  const startedAt = Date.now();

  let lastReported = -1;

  while (Date.now() - startedAt < timeoutMs) {
    // All riders check their pending offers concurrently.
    const riderResults = await Promise.allSettled(
      riders.map(async (rider) => {
        const result = await apiRequest(
          `/api/riders/${rider.id}/offers`,
          rider.token
        );

        const offers = result.offers as Array<{
          offer_id: string;
          order_id: string;
        }>;

        // Accept every currently available offer.
        await Promise.allSettled(
          offers.map((offer) =>
            apiRequest(
              `/api/riders/${rider.id}/offers/${offer.offer_id}/accept`,
              rider.token,
              "POST"
            )
          )
        );
      })
    );

    const riderCheckFailures = riderResults.filter(
      (result) => result.status === "rejected"
    ).length;

    if (riderCheckFailures > 0) {
      console.log(
        `Rider offer-check failures: ${riderCheckFailures}`
      );
    }

    const assigned = await prisma.order.count({
      where: {
        idempotencyKey: { startsWith: "load-test-" },
        assignedRiderId: { not: null },
      },
    });

    if (assigned !== lastReported) {
      console.log(
        `Orders assigned to riders: ${assigned}/${TOTAL_ORDERS}`
      );

      lastReported = assigned;
    }

    if (assigned >= TOTAL_ORDERS) {
      console.log("\nAll orders have been assigned!");
      return assigned;
    }

    await sleep(1000);
  }

  const assigned = await prisma.order.count({
    where: {
      idempotencyKey: { startsWith: "load-test-" },
      assignedRiderId: { not: null },
    },
  });

  console.log(
    `Assignment timeout. Assigned: ${assigned}/${TOTAL_ORDERS}`
  );

  return assigned;
}

// --------------------------------------------------
// VERIFY SIMULATION RESULTS
// --------------------------------------------------

async function verifyResults() {
  console.log("\nVerifying simulation results...");

  const orders = await prisma.order.findMany({
    where: {
      idempotencyKey: { startsWith: "load-test-" },
    },
    select: {
      id: true,
      assignedRiderId: true,
    },
  });

  const assignedOrders = orders.filter(
    (order) => order.assignedRiderId !== null
  );

  const acceptedOffers = await prisma.riderOffer.findMany({
    where: {
      status: "ACCEPTED",
      orderId: { in: orders.map((order) => order.id) },
    },
    select: {
      orderId: true,
    },
  });

  // Count accepted offers per order.
  const acceptedOfferCounts = new Map<string, number>();

  for (const offer of acceptedOffers) {
    acceptedOfferCounts.set(
      offer.orderId,
      (acceptedOfferCounts.get(offer.orderId) ?? 0) + 1
    );
  }

  const duplicateAcceptedOffers = Array.from(
    acceptedOfferCounts.values()
  ).filter((count) => count > 1).length;

  const riders = await prisma.rider.findMany({
    where: {
      user: {
        email: { startsWith: "eval-rider-" },
      },
    },
    select: {
      id: true,
      capacity: true,
      activeLoad: true,
    },
  });

  const capacityViolations = riders.filter(
    (rider) => rider.activeLoad > rider.capacity
  );

  const usedRiders = riders.filter(
    (rider) => rider.activeLoad > 0
  ).length;

  const maximumActiveLoad = Math.max(
    0,
    ...riders.map((rider) => rider.activeLoad)
  );

  return {
    totalOrders: orders.length,
    assignedOrders: assignedOrders.length,
    unassignedOrders: orders.length - assignedOrders.length,
    acceptedOffers: acceptedOffers.length,
    duplicateAcceptedOffers,
    totalRiders: riders.length,
    usedRiders,
    maximumActiveLoad,
    capacityViolations: capacityViolations.length,
    capacityViolationDetails: capacityViolations,
  };
}

// --------------------------------------------------
// MAIN FUNCTION
// --------------------------------------------------

async function main() {
  const actors = await loadActors();

  const stopMovement = await startRiderMovement(actors.riders);

  try {
    const prepared = await prepareOrders(actors.restaurants[0]);

    const assigned = await acceptOffersUntilComplete(
      actors.riders
    );

    const verification = await verifyResults();

    console.log("\n========== SIMULATION RESULTS ==========");

    console.log(`Orders prepared: ${prepared}`);
    console.log(`Orders assigned: ${assigned}`);
    console.log(`Total orders: ${verification.totalOrders}`);
    console.log(`Unassigned orders: ${verification.unassignedOrders}`);

    console.log("\n========== SAFETY CHECKS ==========");

    console.log(
      `Accepted offers: ${verification.acceptedOffers}`
    );

    console.log(
      `Orders with multiple accepted offers: ${verification.duplicateAcceptedOffers}`
    );

    console.log(
      `Riders used: ${verification.usedRiders}/${verification.totalRiders}`
    );

    console.log(
      `Maximum rider active load: ${verification.maximumActiveLoad}`
    );

    console.log(
      `Rider capacity violations: ${verification.capacityViolations}`
    );

    if (verification.capacityViolationDetails.length > 0) {
      console.log(
        "Capacity violation details:",
        verification.capacityViolationDetails
      );
    }

    console.log("\n========== FINAL STATUS ==========");

    const passed =
      verification.totalOrders === TOTAL_ORDERS &&
      verification.assignedOrders === TOTAL_ORDERS &&
      verification.duplicateAcceptedOffers === 0 &&
      verification.capacityViolations === 0;

    console.log(
      passed
        ? "SIMULATION PASSED"
        : "SIMULATION NEEDS INVESTIGATION"
    );

    console.log("==================================");
  } finally {
    stopMovement();
    await prisma.$disconnect();
  }
}

// --------------------------------------------------
// START
// --------------------------------------------------

main().catch(async (error) => {
  console.error("\nSimulator failed:", error);

  await prisma.$disconnect();

  process.exitCode = 1;
});
