/** The shape of a Portfolio screen while its figures are worked out. */
export function PageLoading() {
  return (
    <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
      <p className="sr-only">Loading…</p>
      <div aria-hidden className="waiting h-52" />
      <div aria-hidden className="waiting h-72" />
    </div>
  );
}
