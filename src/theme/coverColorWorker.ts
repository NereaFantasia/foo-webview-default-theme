import { stableProfileFromPixels } from './coverPalette.ts';

addEventListener('message', (event: MessageEvent<unknown>) => {
  if (!(event.data instanceof Uint8ClampedArray)) throw new Error('封面像素无效');
  postMessage(stableProfileFromPixels(event.data));
});
