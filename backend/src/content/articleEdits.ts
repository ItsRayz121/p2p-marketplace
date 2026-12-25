/**
 * Text changes to articles that may already be in the blog as drafts. Changing a content file does not
 * change a draft made from it earlier, so the same change is listed here and the "Create drafts and
 * image prompts" button applies it. Only drafts are changed, and only where the old text is still there
 * word for word, so nothing an admin wrote is lost. Published articles are never touched.
 *
 * The "Read next" edits start with a line break on purpose. The editor removes line breaks between blocks
 * when a draft is saved, so an admin's own version never matches and never gets the line a second time.
 */
export interface ArticleEdit { slug: string; from: string; to: string }

export const ARTICLE_EDITS: ArticleEdit[] = [
  {
    slug: 'usdt-rate-today-p2p-vs-google-rate',
    from: "One USDT is meant to be worth one US dollar. So the USDT rate should match the dollar rate you see on Google, and it often doesn't.",
    to: "The USDT rate today should match the dollar rate you see on Google, because one USDT is meant to be worth one US dollar. It often doesn't.",
  },
  {
    slug: 'how-to-sell-usdt-safely',
    from: "To sell USDT, you find a buyer, they pay your bank or mobile wallet, you check the money is really there, and then you send the USDT.",
    to: "Here is how to sell USDT safely: find a buyer, wait for them to pay your bank or mobile wallet, check the money is really there, and only then send the USDT.",
  },
  {
    slug: 'not-enough-bnb-for-gas-fees',
    from: "Your wallet holds USDT, you press send, and it says you don't have enough BNB for the network fee. Your USDT is safe.",
    to: "\"Not enough BNB for gas fees\" means your wallet can't pay the network fee, even though it holds USDT. Your USDT is safe.",
  },
  {
    slug: 'trc20-vs-bep20-usdt-network',
    from: "Use the network your receiver asks for. If they accept both,",
    to: "When you choose TRC20 vs BEP20 for USDT, use the network your receiver asks for. If they accept both,",
  },
  {
    slug: 'usdt-sent-to-wrong-network-recover',
    from: "You can get it back if someone who controls the receiving address is able and willing to move it.",
    to: "USDT sent to the wrong network can come back if someone who controls the receiving address is able and willing to move it.",
  },
  {
    slug: 'p2p-bank-account-frozen-what-to-do',
    from: "<p>Many of these freezes start with someone else's crime. A scam victim reports a payment, investigators follow the money, and one stop on the way was the account of a person who had sold some USDT. If that is you, get the reason in writing, collect your trade records, and speak to a lawyer early.</p>",
    to: "<p>If your bank account is frozen after a P2P trade, get the reason in writing, collect your trade records, and speak to a lawyer early. Many of these freezes start with someone else's crime. A scam victim reports a payment, investigators follow the money, and one stop on the way was the account of a person who had sold some USDT.</p>",
  },
  {
    slug: 'fake-usdt-flash-usdt-how-to-check',
    from: "Anyone can create a token, name it \"USDT\" and give it the green logo. Your wallet may show it",
    to: "Fake USDT is easy to make. Anyone can create a token, name it \"USDT\" and give it the green logo. Your wallet may show it",
  },
  {
    slug: 'address-poisoning-scam-how-to-avoid',
    from: "In December 2025 someone copied a wallet address from their own transaction history and sent it 49,999,950 USDT. The address belonged to a thief. <a href=\"https://cointelegraph.com/news/address-poisoning-copy-paste-mistake-50m-usdt-loss\">Cointelegraph reported</a>",
    to: "Address poisoning is a scam that puts a look-alike wallet address in your transaction history and waits for you to copy it. In December 2025 someone did, and sent 49,999,950 USDT to a thief. <a href=\"https://cointelegraph.com/news/address-poisoning-copy-paste-mistake-50m-usdt-loss\">Cointelegraph reported</a>",
  },
  {
    slug: 'sidra-chain-contract-address-real-sda-vs-fake',
    from: "Sidra Chain's coin, SDA, has no contract address. It is the native coin",
    to: "There is no Sidra Chain contract address for the real coin, SDA. It is the native coin",
  },
  {
    slug: 'is-binance-p2p-safe-after-hack',
    from: "Binance P2P works, and Binance says",
    to: "Is Binance P2P safe? It works, and Binance says",
  },
  {
    slug: 'meta-earth-mec-price-buy-sell',
    from: "New Meta Earth users often see 1 MEC in their account and look for the sell button.",
    to: "The Meta Earth (MEC) price only matters for MEC you can move. New users often see 1 MEC in their account and look for the sell button.",
  },
  {
    slug: 'rubi-price-rbl-rbp-buy-sell',
    from: "<p>Most failed Rubi sales start with the same mix-up. The seller counts one balance, the buyer expects another, and nobody notices until it is time to send. Check which one you hold before you talk about price.</p>",
    to: "<p>Before you look at the RUBI price, check which balance you hold. Most failed Rubi sales start with that mix-up. The seller counts one balance, the buyer expects another, and nobody notices until it is time to send.</p>",
  },
  {
    slug: 'deltix-network-dltx-explained',
    from: "Read this before you pay for DLTX. Deltix, the company that makes the token, says in its <a href=\"https://deltixllc.com/privacy\">privacy policy</a> that DLTX has no monetary value, \"cannot be purchased,",
    to: "Read this before you pay for DLTX. On DLTX value, the company that makes the token is clear. Its <a href=\"https://deltixllc.com/privacy\">privacy policy</a> says DLTX has no monetary value, \"cannot be purchased,",
  },
  {
    slug: 'ink-cpen-network-price-buy-sell',
    from: "cPen Network pays out mined INK in three parts, so many people hold only some of theirs.",
    to: "The cPen INK price only applies to INK you have received. cPen Network pays out mined INK in three parts, so many people hold only some of theirs.",
  },
  {
    slug: 'meta-earth-mec-price-buy-sell',
    from: "\n<h2>Frequently asked questions</h2>",
    to: "\n<p>Read next: <a href=\"https://rupchain.com/blog/how-to-sell-usdt-safely\">how to sell USDT safely</a> and <a href=\"https://rupchain.com/blog/fake-usdt-flash-usdt-how-to-check\">how to check for fake USDT</a>.</p>\n<h2>Frequently asked questions</h2>",
  },
  {
    slug: 'rubi-price-rbl-rbp-buy-sell',
    from: "\n<h2>Frequently asked questions</h2>",
    to: "\n<p>Read next: <a href=\"https://rupchain.com/blog/how-to-sell-usdt-safely\">how to sell USDT safely</a> and <a href=\"https://rupchain.com/blog/fake-usdt-flash-usdt-how-to-check\">how to check for fake USDT</a>.</p>\n<h2>Frequently asked questions</h2>",
  },
  {
    slug: 'ink-cpen-network-price-buy-sell',
    from: "\n<h2>Frequently asked questions</h2>",
    to: "\n<p>Read next: <a href=\"https://rupchain.com/blog/fake-usdt-flash-usdt-how-to-check\">how to check for fake USDT</a> and <a href=\"https://rupchain.com/blog/not-enough-bnb-for-gas-fees\">what to do when you have no BNB for gas</a>.</p>\n<h2>Frequently asked questions</h2>",
  },
  {
    slug: 'deltix-network-dltx-explained',
    from: "\n<h2>Frequently asked questions</h2>",
    to: "\n<p>Read next: <a href=\"https://rupchain.com/blog/fake-usdt-flash-usdt-how-to-check\">how to check for fake USDT</a> and <a href=\"https://rupchain.com/blog/address-poisoning-scam-how-to-avoid\">how address poisoning works</a>.</p>\n<h2>Frequently asked questions</h2>",
  },
  {
    slug: 'sidra-chain-sda-price-buy-sell',
    from: "\n<h2>Frequently asked questions</h2>",
    to: "\n<p>Read next: <a href=\"https://rupchain.com/blog/sidra-chain-contract-address-real-sda-vs-fake\">how to tell real SDA from fake tokens</a> and <a href=\"https://rupchain.com/blog/how-to-sell-usdt-safely\">how to sell USDT safely</a>.</p>\n<h2>Frequently asked questions</h2>",
  },
  {
    slug: 'sidra-chain-contract-address-real-sda-vs-fake',
    from: "\n<h2>Frequently asked questions</h2>",
    to: "\n<p>Read next: <a href=\"https://rupchain.com/blog/sidra-chain-sda-price-buy-sell\">the Sidra Chain price and how to sell SDA</a> and <a href=\"https://rupchain.com/blog/fake-usdt-flash-usdt-how-to-check\">how to check for fake USDT</a>.</p>\n<h2>Frequently asked questions</h2>",
  },
]
