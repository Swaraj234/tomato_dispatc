import bcrypt from "bcryptjs";
import { prisma } from "./config/database";

async function resetPassword() {
  try {
    const email = "restaurant1@gmail.com";
    const newPassword = "Restaurant@123";

    const passwordHash = await bcrypt.hash(newPassword, 12);

    const user = await prisma.user.update({
      where: { email },
      data: { passwordHash },
    });

    console.log("Password reset successfully:", user.email);
  } catch (error) {
    console.error("Password reset failed:", error);
  } finally {
    await prisma.$disconnect();
  }
}

resetPassword();