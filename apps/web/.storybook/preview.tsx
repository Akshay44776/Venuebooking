import type { Preview } from '@storybook/nextjs-vite';
import { SiteAssetProvider } from '../src/components/assets/SiteAssetProvider';
import { ThemeProvider } from '../src/components/ui/ThemeProvider';
import '../src/styles/globals.css';

const preview: Preview = {
  decorators: [
    (Story) => (
      <ThemeProvider initialTheme="dark">
        <SiteAssetProvider>
          <div className="min-h-[240px] bg-[var(--bg)] p-6 text-[var(--ink)]">
            <Story />
          </div>
        </SiteAssetProvider>
      </ThemeProvider>
    ),
  ],
  parameters: {
    a11y: {
      test: 'todo',
    },
  },
};

export default preview;
