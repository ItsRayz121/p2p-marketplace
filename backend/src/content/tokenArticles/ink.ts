import type { TokenArticle } from './types'

export const ink: TokenArticle = {
  tokenSlug: 'ink',
  slug: 'ink-cpen-network-price-buy-sell',
  title: 'INK (cPen Network): Price, Payout Dates and How to Sell',
  excerpt: 'When the last INK payout arrives, how to check you hold the real token, where it trades, and what selling costs.',
  metaTitle: 'INK (cPen Network) Price, Phase 3 Date and How to Sell',
  metaDescription: 'cPen Network INK explained: payout phases, the official BNB Chain contract, where INK trades and how to sell it for USDT without being scammed.',
  focusKeyword: 'cPen INK price',
  tags: ['INK', 'cPen Network', 'BNB Smart Chain', 'Community Tokens', 'USDT'],
  bodyHtml: `
<p>The cPen INK price only applies to INK you have received. cPen Network pays out mined INK in three parts, so many people hold only some of theirs. The last part is due on March 5, 2027. If a payout is missing, a wrong wallet address is the first thing to check, and you still have time to fix it.</p>
<h2>When does cPen pay out INK?</h2>
<table>
<thead><tr><th>Phase</th><th>Date</th><th>Share</th></tr></thead>
<tbody>
<tr><td>Phase 1</td><td>September 18, 2026</td><td>About one third</td></tr>
<tr><td>Phase 2</td><td>December 11, 2026</td><td>About one third</td></tr>
<tr><td>Phase 3</td><td>March 5, 2027</td><td>The rest</td></tr>
</tbody>
</table>
<p>These dates come from <a href="https://www.cpen.io/whitepaper">the cPen whitepaper</a>. Only users who passed the identity and liveness check by August 21, 2026 qualify. cPen takes 5% in total. Missed payouts are sent after you correct your address, up to September 1, 2027. INK that is not claimed by then will never be created.</p>
<p>INK that you put into INK Lock follows its own dates.</p>
<h2>What is the INK price today?</h2>
<p>[[price:ink]]</p>
<p>INK also trades on PancakeSwap, against USDT, since September 18, 2026. That market is open all day, so check it before you accept any offer. <a href="https://www.coingabbar.com/en/ink-network-distribution-phase-2-december-11-changes">CoinGabbar quoted</a> about $0.0016 per INK on December 5, 2026. At that price 1,000 INK is worth less than $2.</p>
<h2>How has INK traded on RupChain?</h2>
<p>[[chart:ink]]</p>
<h2>How do I know my INK is real?</h2>
<p>INK is a token on BNB Smart Chain. The official contract is:</p>
<p><strong>0xCe22bBCaa12cA5fF3e163D5D32A425723B2d2F4c</strong></p>
<p>Compare every character with the whitepaper and with <a href="https://bscscan.com/token/0xCe22bBCaa12cA5fF3e163D5D32A425723B2d2F4c">BscScan</a>. Other crypto projects also use the name Ink, so a matching name or logo proves nothing.</p>
<h2>Should I sell on PancakeSwap or person to person?</h2>
<p>On PancakeSwap you trade at once, at the market price, and pay a 1% pool fee plus a little BNB for gas. A large sale in a small pool can also push your own price down.</p>
<p>A person to person trade suits you if you want a method the pool can't offer, such as USDT to an exchange account, or PKR if you live in Pakistan. You wait for a trader, and the price is what you both agree.</p>
<h2>How do I sell INK on RupChain?</h2>
<ol>
<li>Open the <a href="https://rupchain.com/ctm/tokens/ink">INK page</a>. If there is no offer you like, post your own.</li>
<li>Keep a little BNB in your wallet. Sending INK costs gas, and gas is paid in BNB. You can <a href="https://rupchain.com/gas">top up BNB here</a>.</li>
<li>Copy the buyer's address from the trade room and check its first and last characters.</li>
<li>Send the INK, then paste the transaction hash so both sides can look it up.</li>
<li>Confirm the trade when the payment shows in your own account.</li>
</ol>
<p>Read next: <a href="https://rupchain.com/blog/fake-usdt-flash-usdt-how-to-check">how to check for fake USDT</a> and <a href="https://rupchain.com/blog/not-enough-bnb-for-gas-fees">what to do when you have no BNB for gas</a>.</p>
<h2>Frequently asked questions</h2>
<h3>Do I have to pay to release my INK?</h3>
<p>No. cPen deducts its 5% from the tokens. A message that asks you to send money or connect your wallet to "claim" INK is a scam.</p>
<h3>Can I use my Binance deposit address for the payout?</h3>
<p>No. cPen asks for a wallet you control and warns against exchange deposit addresses, where the tokens could be lost.</p>
<h3>How many INK tokens are there?</h3>
<p>The contract allows at most 1.2 billion. The project plans about 1.11 billion, with 70% going to the community. Phase 3 will put more INK on the market, and more sellers can mean a lower price.</p>
<h3>Can I mine INK now?</h3>
<p>No. INK mining closed on July 30, 2026, and the app moved on to a different reward.</p>
`.trim(),
}
