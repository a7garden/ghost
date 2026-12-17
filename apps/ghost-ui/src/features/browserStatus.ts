/** Coalesce invalidations while the main thread is answering a status read.
 * Older Mac shells have no notifications, so keep polling only those shells. */
export function browserStatus<T extends { statusEvents?: boolean; loading: boolean }>(
  read: () => Promise<T | null>, publish: (status: T) => void,
) {
  let visible = false, pending = false, dirty = false, disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const refresh = async () => {
    if (!visible || disposed) return;
    if (pending) { dirty = true; return; }
    clearTimeout(timer);
    pending = true;
    try {
      const status = await read();
      if (!visible || disposed || !status) return;
      publish(status);
      if (!status.statusEvents && !dirty) timer = setTimeout(refresh, status.loading ? 180 : 850);
    } catch {
      // A closed or detached panel cannot supply a snapshot.
    } finally {
      pending = false;
      if (dirty) { dirty = false; void refresh(); }
    }
  };
  return {
    refresh,
    show(value: boolean) {
      if (visible === value) return;
      visible = value;
      if (value) void refresh();
      else clearTimeout(timer);
    },
    dispose() { disposed = true; clearTimeout(timer); },
  };
}
