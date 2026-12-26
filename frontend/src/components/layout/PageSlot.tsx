/**
 * Holds a layout's `children` when they sit inside an HTML element of a client component.
 *
 * The page can still be loading when React hydrates the layout. With `{children}` directly inside <main>, React
 * pauses on <main> and, on resuming, looks for a second <main> inside the first: hydration error #418 and a full
 * re-render. Pausing on a component instead is safe, so `<main><PageSlot>{children}</PageSlot></main>` is enough.
 */
export default function PageSlot({ children }: { children: React.ReactNode }) {
  return children
}
