/** A finished article for one token, loaded into the blog as a DRAFT for an admin to approve. */
export interface TokenArticle {
  /** CtmToken.slug this article is about. */
  tokenSlug: string
  slug: string
  title: string
  excerpt: string
  metaTitle: string
  metaDescription: string
  focusKeyword: string
  tags: string[]
  /**
   * Article HTML. `<p>[[price:token-slug]]</p>` and `<p>[[chart:token-slug]]</p>` are replaced
   * on the public page by the live price table and the all-time chart.
   */
  bodyHtml: string
}
