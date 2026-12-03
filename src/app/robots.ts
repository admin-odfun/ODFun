import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/login"],
        disallow: [
          "/admin/",
          "/sub-admin/",
          "/master/",
          "/super-agent/",
          "/agent/",
          "/player/",
          "/users",
          "/hierarchy",
          "/settings",
          "/api/",
          "/login/mfa",
          "/forgot-password",
          "/reset-password",
        ],
      },
    ],
  };
}
