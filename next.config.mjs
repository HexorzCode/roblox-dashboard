/** @type {import('next').NextConfig} */
const nextConfig = {
  outputFileTracingIncludes: {
    '/api/script': ['./roblox-headless-dashboard.lua'],
  },
};

export default nextConfig;
