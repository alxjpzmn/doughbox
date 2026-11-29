import type { Preview } from '@storybook/react-vite';
import { lazy, Suspense } from 'react';
import type { CSSProperties } from 'react';
import { Theme } from '../src/index.js';
import '../src/styles.css';
import './preview.css';

const StoryAnnotations = import.meta.env.DEV ? lazy(() => import('./story-annotations.js')) : null;

const preview: Preview = {
  globalTypes: {
    theme: {
      description: 'Endo · Theme',
      toolbar: {
        icon: 'mirror',
        items: [
          { value: 'light', title: 'Light' },
          { value: 'dark', title: 'Dark' },
          { value: 'system', title: 'System' },
        ],
        dynamicTitle: true,
      },
    },
    ...(import.meta.env.DEV && {
      annotations: {
        description: 'Annotate stories with Agentation',
        toolbar: {
          title: 'Annotate',
          icon: 'comment',
          dynamicTitle: false,
          items: [
            { value: 'off', title: 'Off' },
            { value: 'on', title: 'On' },
          ],
        },
      },
    }),
  },
  initialGlobals: { theme: 'light', ...(import.meta.env.DEV && { annotations: 'off' }) },
  parameters: {
    layout: 'fullscreen',
    viewport: {
      options: {
        narrow: { name: 'Small phone', styles: { width: '320px', height: '640px' } },
        ios: { name: 'iOS PWA · 390', styles: { width: '390px', height: '844px' } },
        android: { name: 'Android PWA · 412', styles: { width: '412px', height: '915px' } },
        tablet: { name: 'Tablet', styles: { width: '768px', height: '1024px' } },
        desktop: { name: 'Desktop', styles: { width: '1280px', height: '900px' } },
      },
    },
    options: { storySort: { order: ['Start', 'Foundations', 'Actions', 'Fields', 'Navigation', 'Feedback', 'Overlays', 'Collections', 'Finance', 'Charts', 'Reports', 'Imports', 'Operations', 'Trade', 'Identity', 'Security', 'App'] } },
  },
  decorators: [
    (Story, context) => <>
      <Theme mode={context.globals.theme} className={context.parameters.pwa ? 'story-pwa' : 'ds-story'}
        style={context.parameters.safeArea as CSSProperties | undefined}><Story /></Theme>
      {StoryAnnotations && context.viewMode === 'story' && context.globals.annotations === 'on' && (
        <Suspense fallback={null}>
          <StoryAnnotations key={context.id} storyId={context.id} label={`${context.title} / ${context.name} · ${context.globals.theme}`} />
        </Suspense>
      )}
    </>,
  ],
  tags: ['autodocs'],
};

export default preview;
