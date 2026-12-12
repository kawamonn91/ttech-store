import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  experimental: {
    // src/proxy.ts を通る API の本文は、ここまでしか届かず、超えた分は黙って切り捨てられる(既定は 10MB)。
    // 日記の写真の上限(10MB)と同じだと、超えた写真が「途中で切れた写真」として保存されてしまうので、上限より大きくする
    proxyClientMaxBodySize: "12mb",
  },
  // 古い画像の URL(Supabase Storage の頃のもの)を、今の画像の配信(R2)へ転送する
  async redirects() {
    return [{ source: "/storage/v1/object/public/app-media/:path*", destination: "/media/app/:path*", permanent: true }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
        ],
      },
      {
        source: "/api/v1/auth/:path*",
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
    ];
  },
};

export default nextConfig;
