/** @type {import('next').NextConfig} */
const nextConfig = {
  // mupdf ships WebAssembly and top-level await; keep it out of the bundler.
  serverExternalPackages: ["mupdf"],
  devIndicators: false,
};
export default nextConfig;
