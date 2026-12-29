import { useSyncExternalStore } from 'react';
import { TRANSITION_ATTRIBUTE } from './sceneTransition.ts';

const inTransition = () => TRANSITION_ATTRIBUTE in document.documentElement.dataset;

function watchTransition(notify: () => void) {
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-scene-transition'],
  });
  return () => observer.disconnect();
}

/** 场景的视图过渡是否正在进行，以根元素上的过渡标记为准 */
export function useInTransition(): boolean {
  return useSyncExternalStore(watchTransition, inTransition, () => false);
}
