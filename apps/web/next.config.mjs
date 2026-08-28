/** @type {import('next').NextConfig} */
const nextConfig = {
  // `standalone` emits a self-contained server bundle so the runtime Docker
  // image needs no node_modules — smaller image, smaller attack surface.
  //
  // It is enabled only when building the container image: the output step
  // creates symlinks, which Windows refuses without Developer Mode or elevation.
  // Local Windows builds would otherwise fail on EPERM for no benefit, since
  // standalone output matters solely to the Docker runtime stage.
  output: process.env.NEXT_OUTPUT_STANDALONE === '1' ? 'standalone' : undefined,

  reactStrictMode: true,

  // Do not advertise the framework and version to attackers.
  poweredByHeader: false,
};

export default nextConfig;
