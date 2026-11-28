/** @type {import('next').NextConfig} */
const nextConfig = {
  devIndicators: false,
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
