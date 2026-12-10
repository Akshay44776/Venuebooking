import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { palette } from '@sjbit/ui-tokens';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui';

function PaletteAndTypographyDemo() {
  return (
    <div className="space-y-8">
      <div>
        <h2 className="font-display text-2xl font-semibold">Stage Lights — Dark & Light Palette</h2>
        <p className="text-sm text-[var(--muted)]">
          Tokenized in packages/ui-tokens; tabular numbers: <span className="tabular-nums">₹1,25,000 · 09:00–17:30</span>
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {(['dark', 'light'] as const).map((mode) => (
          <Card key={mode}>
            <CardHeader>
              <CardTitle className="capitalize">{mode} Theme</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-2">
              {Object.entries(palette[mode]).map(([name, hex]) => (
                <div key={name} className="flex items-center gap-2 text-xs">
                  <span className="h-5 w-5 rounded-full border border-[var(--line)]" style={{ backgroundColor: hex }} />
                  <span className="font-medium">{name}</span>
                  <span className="text-[var(--muted)] tabular-nums">{hex}</span>
                </div>
              ))}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

const meta: Meta<typeof PaletteAndTypographyDemo> = {
  title: 'Foundations/DesignTokens',
  component: PaletteAndTypographyDemo,
};

export default meta;
type Story = StoryObj<typeof PaletteAndTypographyDemo>;

export const PaletteAndType: Story = {};
