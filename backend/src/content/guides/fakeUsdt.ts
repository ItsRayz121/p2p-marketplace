import type { Guide } from './types'

export const fakeUsdt: Guide = {
  slug: 'fake-usdt-flash-usdt-how-to-check',
  title: 'Fake USDT and Flash USDT: How to Check in One Minute',
  excerpt: 'How fake and "flash" USDT works, the real USDT contract addresses, and a one-minute check before you accept a payment.',
  metaTitle: 'Fake USDT and Flash USDT: How to Check Yours Is Real',
  metaDescription: 'Fake USDT looks real in your wallet. Learn what flash USDT is, see the real USDT contract addresses, and check any payment in one minute.',
  focusKeyword: 'fake USDT',
  tags: ['Fake USDT', 'Flash USDT', 'Scam Safety', 'USDT'],
  category: 'Learn & Tutorials',
  subcategory: 'Security & Scam Safety',
  bodyHtml: `
<p>Fake USDT is easy to make. Anyone can create a token, name it "USDT" and give it the green logo. Your wallet may show it beside the real one. The contract address is the only thing that proves which is which, because it can't be copied.</p>
<h2>What are the real USDT contract addresses?</h2>
<table>
<thead><tr><th>Network</th><th>Contract address</th></tr></thead>
<tbody>
<tr><td>TRON (TRC20)</td><td>TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t</td></tr>
<tr><td>Ethereum (ERC20)</td><td>0xdac17f958d2ee523a2206206994597c13d831ec7</td></tr>
<tr><td>BNB Smart Chain (BEP20)</td><td>0x55d398326f99059fF775485246999027B3197955</td></tr>
</tbody>
</table>
<p>The first two come from <a href="https://tether.to/en/supported-protocols/">Tether's official list</a>. The BNB Smart Chain one is the bridged version that CoinGecko lists as <a href="https://www.coingecko.com/en/coins/binance-bridged-usdt-bnb-smart-chain">Binance Bridged USDT</a>, and Tether does not list it. Open those pages yourself instead of trusting a table in any article, including ours.</p>
<h2>How do I check a USDT payment in one minute?</h2>
<ol>
<li>Copy the transaction hash and open it in the network's explorer: Tronscan, Etherscan or BscScan. Type the explorer's address yourself.</li>
<li>Check the status says success or confirmed.</li>
<li>Click the token name. Compare the whole contract address with the real one.</li>
<li>Check the "to" address is yours and the amount is right.</li>
<li>Look at your balance in your own wallet, on the real USDT line.</li>
</ol>
<p>If any of these fails, you haven't been paid.</p>
<h2>What is flash USDT?</h2>
<p>"Flash USDT" is sold online as software that sends USDT which shows up and later disappears. USDT on a blockchain doesn't work that way. A confirmed transfer of the real token doesn't expire. What sellers call flash USDT is one of these:</p>
<ul>
<li>A fake token with the same name and a different contract.</li>
<li>A transaction that is still pending and never confirms.</li>
<li>An edited screenshot, or a fake explorer page.</li>
<li>Nothing. The buyer pays for the software and gets no file, or gets malware.</li>
</ul>
<p>So the people searching for a flash USDT sender are often the ones who get robbed. Using it to pay someone is fraud.</p>
<h2>How do fake USDT scams usually go?</h2>
<h3>The P2P payment</h3>
<p>You sell something and the buyer pays in "USDT". Your wallet shows the number, so you hand over the goods. Later you find that the token can't be sold or swapped.</p>
<h3>The gift in your wallet</h3>
<p>Tokens you never bought appear, with a website in the name. The site asks you to connect and approve, and the approval empties your real coins. Leave gifts like this alone.</p>
<h3>The rich wallet</h3>
<p>Someone "accidentally" shares a recovery phrase for a wallet full of USDT. You send BNB or TRX for gas, and a bot takes it. See <a href="https://rupchain.com/blog/not-enough-bnb-for-gas-fees">our gas guide</a> for safe ways to get gas in your own wallet.</p>
<h2>How does RupChain check USDT?</h2>
<p>For gas orders, our system accepts USDT by its contract address on each network. A token that is only named "USDT" doesn't count as payment. In P2P trades the seller shares the transaction hash and we compare it with the blockchain. You should still look at your own wallet before you confirm.</p>
<h2>Frequently asked questions</h2>
<h3>Can fake USDT be converted to real USDT?</h3>
<p>No. Anyone offering to convert or "activate" it for a fee is running a second scam.</p>
<h3>Why does my wallet show a price for a fake token?</h3>
<p>Some wallets match the price by the token's name. Others read it from a tiny trading pool the scammer made. Try a small swap quote on a known exchange to see its real value, and don't approve anything on a site the token points to.</p>
<h3>Can I report fake USDT?</h3>
<p>Yes. Explorers such as Etherscan and Tronscan accept reports on tokens and addresses. If you lost money, report it to your local cybercrime unit with the hash.</p>
`.trim(),
}
