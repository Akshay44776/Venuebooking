import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Label, Tabs, TabsContent, TabsList, TabsTrigger, ThemeToggle } from '@/components/ui';
import { MagneticButton } from '@/lib/motion';

function UiPrimitivesDemo() {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <MagneticButton type="button">Magnetic Gold CTA</MagneticButton>
        <Button variant="primary">Primary Pill</Button>
        <Button variant="secondary">Secondary</Button>
        <Button variant="outline">Outline</Button>
        <Button variant="destructive">Reject</Button>
        <ThemeToggle />
      </div>
      <div className="flex flex-wrap gap-2">
        <Badge variant="gold">Gold</Badge>
        <Badge variant="emerald">Confirmed</Badge>
        <Badge variant="crimson">Rejected</Badge>
        <Badge variant="muted">Draft</Badge>
      </div>
      <Card className="max-w-md">
        <CardHeader>
          <CardTitle>Event Details</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="story-title">Event Title</Label>
            <Input id="story-title" placeholder="Annual Tech Symposium" />
          </div>
          <Tabs defaultValue="details">
            <TabsList>
              <TabsTrigger value="details">Details</TabsTrigger>
              <TabsTrigger value="rules">Rules</TabsTrigger>
            </TabsList>
            <TabsContent value="details" className="text-sm text-[var(--muted)]">
              16px radius card, 8px grid, 1.5px Lucide icons.
            </TabsContent>
            <TabsContent value="rules" className="text-sm text-[var(--muted)]">
              Buffer applied one-sided by Postgres trigger.
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </div>
  );
}

const meta: Meta<typeof UiPrimitivesDemo> = {
  title: 'Foundations/UI Components',
  component: UiPrimitivesDemo,
};

export default meta;
type Story = StoryObj<typeof UiPrimitivesDemo>;

export const Showcase: Story = {};
