// Creates 200 PLACED orders for the newest evaluation restaurant and customers.
import { prisma } from "../src/config/database";

async function main() {
  const restaurant = await prisma.restaurant.findFirstOrThrow({
    where: { owner: { email: { startsWith: "eval-restaurant-" } } },
    orderBy: { createdAt: "desc" },
  });

  const customers = await prisma.user.findMany({
    where: { role: "CUSTOMER", email: { startsWith: "eval-customer-" } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });

  if (customers.length !== 200) {
    throw new Error(`Expected 200 customers, found ${customers.length}.`);
  }

  const run = Date.now();

  const { count } = await prisma.order.createMany({
    data: customers.map((customer, i) => ({
      customerId: customer.id,
      restaurantId: restaurant.id,
      status: "PLACED" as const,
      total: 250,
      idempotencyKey: `load-test-${run}-${i}`,
      requestHash: `load-test-${run}-${i}`,
    })),
  });

  console.log(`Created ${count} load-test orders.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());