import { describe, expect, it } from 'vitest';
import { buildCspHeader, buildSecurityHeaders } from '@/lib/security-headers';

describe('web middleware security headers and CSP', () => {
  it('emits strict nonce CSP without unsafe-inline scripts in production', () => {
    const csp = buildCspHeader({
      nonce: 'test-nonce-123',
      isDev: false,
      apiUrl: 'https://api.sjbit.example',
      mediaBaseUrl: 'https://cdn.sjbit.example/venue-public',
    });

    const scriptDirective = csp.split('; ').find((d) => d.startsWith('script-src '))!;
    expect(scriptDirective).toContain("'nonce-test-nonce-123'");
    expect(scriptDirective).not.toContain("'unsafe-inline'");
    expect(scriptDirective).not.toContain("'unsafe-eval'");
    expect(scriptDirective).toContain('https://checkout.razorpay.com');
    expect(scriptDirective).toContain('https://challenges.cloudflare.com');

    expect(csp).toContain("img-src 'self' data: blob: https://cdn.sjbit.example");
    expect(csp).toContain("media-src 'self' blob: https://cdn.sjbit.example");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
  });

  it('sets Permissions-Policy allowing camera and motion sensors for self only, plus HSTS in prod', () => {
    const headers = buildSecurityHeaders({
      nonce: 'abc',
      isDev: false,
    });
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['Cross-Origin-Opener-Policy']).toBe('same-origin-allow-popups');
    expect(headers['Cross-Origin-Resource-Policy']).toBe('same-origin');
    expect(headers['Strict-Transport-Security']).toContain('max-age=31536000');
    expect(headers['Permissions-Policy']).toContain('camera=(self)');
    expect(headers['Permissions-Policy']).toContain('accelerometer=(self)');
    expect(headers['Permissions-Policy']).toContain('gyroscope=(self)');
    expect(headers['Permissions-Policy']).toContain('magnetometer=(self)');
  });
});
