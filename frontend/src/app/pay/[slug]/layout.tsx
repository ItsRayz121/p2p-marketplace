// The page below renders the same for everyone on the server (its data loads in the browser), so it is made once
// and then served from the cache instead of being rendered for every visit and crawler.
export function generateStaticParams() {
  return []
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
