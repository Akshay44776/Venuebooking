export interface SecurityHeadersInput {
  nonce: string;
  isDev: boolean;
  apiUrl?: string;
  mediaBaseUrl?: string;
}

const originOf = (url: string | undefined, fallback: string): string => {
  try {
    return new URL(url || fallback).origin;
  } catch {
    return fallback;
  }
};

export const buildCspHeader = ({ nonce, isDev, apiUrl, mediaBaseUrl }: SecurityHeadersInput): string => {
  const apiOrigin = originOf(apiUrl, 'http://localhost:4000');
  const mediaOrigin = originOf(mediaBaseUrl, 'http://localhost:9000');

  const scriptSrc = [
    "'self'",
    `'nonce-${nonce}'`,
    "'strict-dynamic'",
    'https://checkout.razorpay.com',
    'https://challenges.cloudflare.com',
    ...(isDev ? ["'unsafe-eval'"] : []),
  ];

  const directives = [
    "default-src 'self'",
    `script-src ${scriptSrc.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${mediaOrigin}`,
    `media-src 'self' blob: ${mediaOrigin}`,
    "font-src 'self' data:",
    `connect-src 'self' ${apiOrigin} ${mediaOrigin} https://api.razorpay.com https://lumberjack.razorpay.com https://challenges.cloudflare.com`,
    'frame-src https://api.razorpay.com https://checkout.razorpay.com https://challenges.cloudflare.com',
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self' https://api.razorpay.com https://checkout.razorpay.com",
    "object-src 'none'",
  ];

  return directives.join('; ');
};

export const buildSecurityHeaders = (input: SecurityHeadersInput): Record<string, string> => ({
  'Content-Security-Policy': buildCspHeader(input),
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(self), accelerometer=(self), gyroscope=(self), magnetometer=(self), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  'Cross-Origin-Resource-Policy': 'same-origin',
  ...(input.isDev ? {} : { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' }),
});
