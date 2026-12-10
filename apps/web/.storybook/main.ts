import { fileURLToPath } from 'node:url';
import type { StorybookConfig } from '@storybook/nextjs-vite';

const config: StorybookConfig = {
  stories: ['../src/stories/**/*.stories.@(ts|tsx)'],
  addons: ['@storybook/addon-a11y'],
  framework: {
    name: '@storybook/nextjs-vite',
    options: {},
  },
  viteFinal: async (viteConfig) => {
    viteConfig.resolve ??= {};
    viteConfig.resolve.alias = {
      ...(viteConfig.resolve.alias as Record<string, string> | undefined),
      '@': fileURLToPath(new URL('../src', import.meta.url)),
      '@sjbit/shared': fileURLToPath(new URL('../../../packages/shared/src/index.ts', import.meta.url)),
      '@sjbit/ui-tokens/tokens.css': fileURLToPath(new URL('../../../packages/ui-tokens/src/tokens.css', import.meta.url)),
      '@sjbit/ui-tokens': fileURLToPath(new URL('../../../packages/ui-tokens/src/index.ts', import.meta.url)),
    };
    return viteConfig;
  },
};

export default config;
