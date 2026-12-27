import { prisma } from "../src/config/database";

async function main() {
  const rows = await prisma.order.groupBy({
    by: ["status"],
    where: {
      idempotencyKey: {
        startsWith: "load-test-"
      }
    },
    _count: {
      _all: true
    }
  });

  console.log("Load-test order status counts:");
  console.log(rows);

  await prisma.$disconnect();
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});
