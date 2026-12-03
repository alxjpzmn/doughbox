import type { StoryObj } from '@storybook/react-vite';

type Play = NonNullable<StoryObj['play']>;
type Controls = Pick<Parameters<Play>[0], 'canvas' | 'canvasElement' | 'userEvent'>;

/** Run the interaction against a disposable fixture, then leave an untouched example in Canvas. */
export function exercisePreview(check: (controls: Controls) => Promise<void>): Play {
  return async ({ mount, canvasElement, userEvent }) => {
    const canvas = await mount();
    const page = canvasElement.ownerDocument.scrollingElement;
    const left = page?.scrollLeft ?? 0, top = page?.scrollTop ?? 0;
    await check({ canvas, canvasElement, userEvent });
    await mount();
    page?.scrollTo({ left, top, behavior: 'instant' });
  };
}
