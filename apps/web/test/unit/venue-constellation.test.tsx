import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { VenueConstellation } from '@/components/venue/VenueConstellation';

const ZONES = [
  { name: 'Orchestra', capacity: 350, path: 'M 20 20 L 180 20 L 180 120 L 20 120 Z' },
  { name: 'Balcony', capacity: 150, path: 'M 220 30 L 380 30 L 380 120 L 220 120 Z' },
];

describe('VenueConstellation (S14)', () => {
  it('renders capped SVG star clusters and highlights a zone when focused or clicked', () => {
    const { container } = render(<VenueConstellation zones={ZONES} />);
    expect(screen.getByText(/Total zones capacity: 500/)).toBeTruthy();
    const svg = container.querySelector('svg');
    expect(svg).toBeTruthy();
    const stars = container.querySelectorAll('circle');
    expect(stars.length).toBeGreaterThan(0);
    expect(stars.length).toBeLessThanOrEqual(240);

    const balconyBtn = screen.getByRole('button', { name: /Balcony \(150\)/ });
    fireEvent.click(balconyBtn);
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('Balcony');
    expect(status.textContent).toContain('150');
  });

  it('switches to an accessible capacity table when View as table is clicked', () => {
    render(<VenueConstellation zones={ZONES} />);
    const toggle = screen.getByRole('button', { name: /View as table/i });
    fireEvent.click(toggle);
    expect(screen.getByRole('table', { name: /Floor plan zones/i })).toBeTruthy();
    expect(screen.getByText('350')).toBeTruthy();
    expect(screen.getByText('150')).toBeTruthy();
  });

  it('renders nothing when zones array is empty', () => {
    const { container } = render(<VenueConstellation zones={[]} />);
    expect(container.firstChild).toBeNull();
  });
});
