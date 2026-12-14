/** Fetch one sample at a time, keeping only the latest waiting sample. */
export function latestPreview<S extends { done: number }, T>(
  load: (sample: S, signal: AbortSignal) => Promise<T | null>,
  paint: (sample: S, image: T) => void,
  dispose: (image: T) => void,
  onFailure?: (sample: S, error: unknown) => void,
) {
  const controller = new AbortController();
  let closed = false;
  let busy = false;
  let newest = 0;
  let pending: S | undefined;
  const pump = async () => {
    if (closed || busy || !pending) return;
    const sample = pending;
    pending = undefined;
    busy = true;
    let image: T | null = null;
    try {
      image = await load(sample, controller.signal);
      if (!closed && image !== null) paint(sample, image);
    } catch (error) {
      if (!closed) {
        if (!pending && newest === sample.done) newest = sample.done - 1;
        onFailure?.(sample, error);
      }
    }
    finally {
      if (image !== null) dispose(image);
      busy = false;
      void pump();
    }
  };
  return {
    offer(sample: S) {
      if (closed || sample.done <= newest) return;
      newest = sample.done;
      pending = sample;
      void pump();
    },
    close() {
      closed = true;
      pending = undefined;
      controller.abort();
    },
  };
}
