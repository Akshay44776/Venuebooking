import { afterEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import type { ReactNode } from 'react';

// Mock next/image cleanly for jsdom unit tests
vi.mock('next/image', () => ({
  default: (props: Record<string, unknown>) => {
    const { fill: _fill, priority: _priority, ...rest } = props;
    const React = require('react') as typeof import('react');
    return React.createElement('img', rest);
  },
}));

// Mock next/link cleanly for jsdom unit tests
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => {
    const React = require('react') as typeof import('react');
    return React.createElement('a', { href, ...rest }, children);
  },
}));

afterEach(() => {
  cleanup();
});
