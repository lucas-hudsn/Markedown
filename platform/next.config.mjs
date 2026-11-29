/** @type {import('next').NextConfig} */
const nextConfig = {
  devIndicators: false,
  allowedDevOrigins: ["localhost", "127.0.0.1", "localhost:8000", "127.0.0.1:8000"],
  async rewrites() {
    return [
      {
        source: "/generated/:brand/:file",
        destination: "/api/assets/file/:brand/:file",
      },
    ];
  },
};
export default nextConfig;
