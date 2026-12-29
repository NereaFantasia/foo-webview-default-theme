/**
 * 视图过渡进行时，整页都由过渡层显示，指针事件的目标只会是根元素。按下时用 `skip` 当场结束过渡，
 * 松开后把这一次单击交给指针下的元素，连着点几颗键时每一下都有效。返回的函数撤掉监听
 */
export function attachPressThrough(doc: Document, skip: () => void): () => void {
  const root = doc.documentElement;
  const click = (event: MouseEvent) => {
    // 按下与松开时的目标不同，浏览器把单击派给两者的共同上级，也就是根元素
    if (event.target !== root) return;
    const hit = doc.elementFromPoint(event.clientX, event.clientY);
    if (!hit || hit === root) return;
    // 前一次过渡还没收尾时，它也留着一份监听
    event.stopImmediatePropagation();
    hit.closest<HTMLElement>('button, [tabindex]')?.focus({ preventScroll: true });
    const { clientX, clientY, detail } = event;
    hit.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, clientX, clientY, detail }),
    );
  };
  const down = (event: PointerEvent) => {
    if (event.button !== 0 || event.target !== root) return;
    // 松开时过渡早已结束，不能跟着下面的监听一起撤
    doc.addEventListener('click', click, { capture: true, once: true });
    skip();
  };
  doc.addEventListener('pointerdown', down);
  return () => doc.removeEventListener('pointerdown', down);
}
