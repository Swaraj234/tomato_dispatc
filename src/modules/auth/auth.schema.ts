
import { z } from "zod";

export const registerSchema = z
  .object({
    email: z.string().email("Invalid email address"),

    password: z
      .string()
      .min(8, "Password must contain at least 8 characters"),

    role: z.enum(["CUSTOMER", "RESTAURANT", "RIDER"]),

    restaurant: z
      .object({
        name: z.string().min(2),
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
      })
      .optional(),

    rider: z
      .object({
        capacity: z.number().int().min(1).max(10),
      })
      .optional(),
  })
  .superRefine((data, ctx) => {
    if (data.role === "RESTAURANT" && !data.restaurant) {
      ctx.addIssue({
        code: "custom",
        message: "Restaurant details are required",
        path: ["restaurant"],
      });
    }

    if (data.role === "RIDER" && !data.rider) {
      ctx.addIssue({
        code: "custom",
        message: "Rider details are required",
        path: ["rider"],
      });
    }

    if (data.role === "CUSTOMER" && (data.restaurant || data.rider)) {
      ctx.addIssue({
        code: "custom",
        message: "Customer cannot have restaurant or rider details",
      });
    }

    if (data.role === "RESTAURANT" && data.rider) {
      ctx.addIssue({
        code: "custom",
        message: "Restaurant cannot have rider details",
      });
    }

    if (data.role === "RIDER" && data.restaurant) {
      ctx.addIssue({
        code: "custom",
        message: "Rider cannot have restaurant details",
      });
    }
  });

export const loginSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z.string().min(1, "Password is required"),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
