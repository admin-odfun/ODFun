import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/login"],
        disallow: [
          "/admin/",
          "/master/",
          "/super-agent/",
          "/agent/",
          "/player/",
          "/pl-shares",
          "/pl-settlements",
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
