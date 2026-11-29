/** @type {import('next').NextConfig} */
const nextConfig = {
  // mupdf ships WebAssembly and top-level await; keep it out of the bundler.
  serverExternalPackages: ["mupdf"],
  devIndicators: false,
  allowedDevOrigins: ["localhost", "127.0.0.1", "localhost:8000", "127.0.0.1:8000"],
};
export default nextConfig;
