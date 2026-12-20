/** The short message over the map: it goes away by itself after `ms`. */
export interface Notice {
  readonly text: string | null;
  /** Replaces the notice and restarts its time. The caller renders. */
  set(text: string | null): void;
  /** Replaces the notice and renders. */
  show(text: string | null): void;
  /** Stops the timer, for good. */
  stop(): void;
}

export function createNotice(ms: number, render: () => void): Notice {
  let text: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function stop(): void {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }

  function set(next: string | null): void {
    stop();
    text = next;
    if (next !== null) timer = setTimeout(() => show(null), ms);
  }

  function show(next: string | null): void {
    set(next);
    render();
  }

  return {
    get text() {
      return text;
    },
    set,
    show,
    stop,
  };
}
