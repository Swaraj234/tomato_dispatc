
import { Request, Response } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

import { prisma } from "../../config/database";
import { env } from "../../config/env";
import { AppError } from "../../utils/app-error";

import {
  registerSchema,
  loginSchema,
} from "./auth.schema";

function generateToken(userId: string, role: string) {
  return jwt.sign(
    {
      sub: userId,
      role,
    },
    env.JWT_SECRET,
    {
      expiresIn: "1d",
    }
  );
}

// REGISTER USER
export async function register(
  req: Request,
  res: Response
) {
  const input = registerSchema.parse(req.body);

  // Hash password
  const passwordHash = await bcrypt.hash(
    input.password,
    12
  );

  let user;

  // Create customer
  if (input.role === "CUSTOMER") {
    user = await prisma.user.create({
      data: {
        email: input.email,
        passwordHash,
        role: "CUSTOMER",
      },
      select: {
        id: true,
        email: true,
        role: true,
        createdAt: true,
      },
    });
  }

  // Create restaurant and owner
  else if (input.role === "RESTAURANT") {
    user = await prisma.user.create({
      data: {
        email: input.email,
        passwordHash,
        role: "RESTAURANT",
        restaurant: {
          create: {
            name: input.restaurant!.name,
            latitude: input.restaurant!.latitude,
            longitude: input.restaurant!.longitude,
          },
        },
      },
      select: {
        id: true,
        email: true,
        role: true,
        createdAt: true,
      },
    });
  }

  // Create rider
  else {
    user = await prisma.user.create({
      data: {
        email: input.email,
        passwordHash,
        role: "RIDER",
        rider: {
          create: {
            capacity: input.rider!.capacity,
          },
        },
      },
      select: {
        id: true,
        email: true,
        role: true,
        createdAt: true,
      },
    });
  }

  const token = generateToken(user.id, user.role);

  return res.status(201).json({
    success: true,
    message: "Registration successful",
    data: {
      user,
      token,
    },
  });
}

// LOGIN USER
export async function login(
  req: Request,
  res: Response
) {
  const input = loginSchema.parse(req.body);

  // Find user
  const user = await prisma.user.findUnique({
    where: {
      email: input.email,
    },
  });

  if (!user) {
    throw new AppError(
      "Invalid email or password",
      401,
      "INVALID_CREDENTIALS"
    );
  }

  // Compare password
  const isPasswordValid = await bcrypt.compare(
    input.password,
    user.passwordHash
  );

  if (!isPasswordValid) {
    throw new AppError(
      "Invalid email or password",
      401,
      "INVALID_CREDENTIALS"
    );
  }

  const token = generateToken(user.id, user.role);

  return res.status(200).json({
    success: true,
    message: "Login successful",
    data: {
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
      },
      token,
    },
  });
}

// GET CURRENT USER
export async function getMe(
  req: Request,
  res: Response
) {
  const userId = req.user!.id;

  const user = await prisma.user.findUnique({
    where: {
      id: userId,
    },
    select: {
      id: true,
      email: true,
      role: true,
      createdAt: true,
    },
  });

  if (!user) {
    throw new AppError(
      "User not found",
      404,
      "USER_NOT_FOUND"
    );
  }

  return res.status(200).json({
    success: true,
    data: user,
  });
}
