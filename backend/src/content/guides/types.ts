/** A finished guide that answers a question people search for. Loaded into the blog as a DRAFT. */
export interface Guide {
  slug: string
  title: string
  excerpt: string
  metaTitle: string
  metaDescription: string
  focusKeyword: string
  tags: string[]
  /** Labels from frontend/src/lib/blogTaxonomy.ts. */
  category: 'USDT Marketplace' | 'Crypto Gas' | 'Learn & Tutorials'
  subcategory: string
  /** Same live blocks as token articles, e.g. `<p>[[price:usdt]]</p>`. */
  bodyHtml: string
}
