import type { TokenArticle } from './types'
import { metaEarth } from './metaEarth'
import { rubi } from './rubi'
import { sidraChain } from './sidraChain'
import { deltixNetwork } from './deltixNetwork'
import { ink } from './ink'

export type { TokenArticle }

/** To add one: write the file, list it here. The next sync loads it as a draft. */
export const TOKEN_ARTICLES: TokenArticle[] = [metaEarth, rubi, sidraChain, deltixNetwork, ink]
