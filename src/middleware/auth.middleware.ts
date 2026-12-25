
import { Request, Response, NextFunction } from "express";
import jwt, { JwtPayload } from "jsonwebtoken";
import { Role } from "@prisma/client";

import { env } from "../config/env";
import { AppError } from "../utils/app-error";

// AUTHENTICATION
export function authenticate(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return next(
      new AppError(
        "Authentication token required",
        401,
        "UNAUTHORIZED"
      )
    );
  }

  const token = authHeader.split(" ")[1];

  try {
    const decoded = jwt.verify(
      token,
      env.JWT_SECRET
    ) as JwtPayload;

    const validRoles = Object.values(Role);

    if (
      typeof decoded.sub !== "string" ||
      typeof decoded.role !== "string" ||
      !validRoles.includes(decoded.role as Role)
    ) {
      throw new Error("Invalid token payload");
    }

    req.user = {
      id: decoded.sub,
      role: decoded.role as Role,
    };

    next();
  } catch {
    next(
      new AppError(
        "Invalid or expired token",
        401,
        "INVALID_TOKEN"
      )
    );
  }
}

// AUTHORIZATION
export function authorize(...roles: Role[]) {
  return (
    req: Request,
    res: Response,
    next: NextFunction
  ) => {
    if (!req.user) {
      return next(
        new AppError(
          "Authentication required",
          401,
          "UNAUTHORIZED"
        )
      );
    }

    if (!roles.includes(req.user.role)) {
      return next(
        new AppError(
          "You are not allowed to access this resource",
          403,
          "FORBIDDEN"
        )
      );
    }

    next();
  };
}
