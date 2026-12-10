import { CSRF_COOKIE, CSRF_HEADER, IDEMPOTENCY_HEADER } from '@sjbit/shared';
import { describe, expect, it, vi } from 'vitest';
import { ApiClientError, buildEndpointUrl, createApiClient } from '@/lib/api';

describe('typed web API client', () => {
  it('builds /api/v1 URLs with path and query parameters', () => {
    const url = buildEndpointUrl(
      'venues.get',
      { params: { slug: 'main-auditorium' } },
      'http://localhost:4000',
    );
    expect(url).toBe('http://localhost:4000/api/v1/venues/main-auditorium');

    const search = buildEndpointUrl(
      'venues.list',
      { query: { type: 'AUDITORIUM', limit: 10 } },
      'http://localhost:4000',
    );
    expect(search).toBe('http://localhost:4000/api/v1/venues?type=AUDITORIUM&limit=10');
  });

  it('attaches CSRF and Idempotency-Key headers on writes and parses ApiErrorBody', async () => {
    document.cookie = `${CSRF_COOKIE}=token-xyz; Path=/`;
    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify({ error: { code: 'NOT_IMPLEMENTED', message: 'Stub', details: null } }),
        { status: 501, headers: { 'content-type': 'application/json' } },
      ),
    );
    const client = createApiClient({ baseUrl: 'http://localhost:4000', fetchImpl: fetchMock });

    await expect(
      client.call(
        'bookings.hold',
        {
          body: {
            venueId: '11111111-1111-4111-8111-111111111111',
            time: { start: '2030-01-01T10:00:00.000Z', end: '2030-01-01T11:00:00.000Z' },
          },
        },
        { idempotencyKey: 'idem-1' },
      ),
    ).rejects.toMatchObject({
      status: 501,
      code: 'NOT_IMPLEMENTED',
    } satisfies Partial<ApiClientError>);

    const init = fetchMock.mock.calls[0]?.[1];
    const headers = init?.headers as Headers;
    expect(headers.get(CSRF_HEADER)).toBe('token-xyz');
    expect(headers.get(IDEMPOTENCY_HEADER)).toBe('idem-1');
  });
});
