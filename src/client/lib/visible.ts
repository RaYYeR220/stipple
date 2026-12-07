/**
 * Calls `fn(true)` while `el` is on screen and the page is visible, `fn(false)` otherwise. Idle
 * motion (the painting's shimmer, the bare field's pan) runs only while this says true.
 * Returns the stop function.
 */
export function watchVisible(el: Element, fn: (on: boolean) => void): () => void {
  let inView = typeof IntersectionObserver !== 'function';
  let last: boolean | null = null;
  const emit = () => {
    const on = inView && !document.hidden;
    if (on !== last) {
      last = on;
      fn(on);
    }
  };
  const io =
    typeof IntersectionObserver === 'function'
      ? new IntersectionObserver((entries) => {
          for (const e of entries) inView = e.isIntersecting;
          emit();
        })
      : null;
  io?.observe(el);
  document.addEventListener('visibilitychange', emit);
  emit();
  return () => {
    io?.disconnect();
    document.removeEventListener('visibilitychange', emit);
  };
}
