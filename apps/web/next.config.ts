import type { NextConfig } from 'next';

const mediaBaseUrl = process.env.MEDIA_BASE_URL || 'http://localhost:9000/venue-public';
const parsedMedia = new URL(mediaBaseUrl);
const mediaPathname = parsedMedia.pathname.replace(/\/$/, '');

const nextConfig: NextConfig = {
  transpilePackages: ['@sjbit/shared', '@sjbit/ui-tokens'],
  images: {
    remotePatterns: [
      {
        protocol: parsedMedia.protocol.replace(':', '') as 'http' | 'https',
        hostname: parsedMedia.hostname,
        ...(parsedMedia.port ? { port: parsedMedia.port } : {}),
        pathname: `${mediaPathname || ''}/**`,
      },
    ],
  },
};

export default nextConfig;
