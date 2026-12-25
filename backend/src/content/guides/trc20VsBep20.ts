import type { Guide } from './types'

export const trc20VsBep20: Guide = {
  slug: 'trc20-vs-bep20-usdt-network',
  title: 'TRC20 vs BEP20 for USDT: Which Network Should You Use?',
  excerpt: 'TRC20 and BEP20 compared on fees, the coin you need for gas, who issues the USDT, and which one your receiver can accept.',
  metaTitle: 'TRC20 vs BEP20 for USDT: Fees, Safety and Which to Use',
  metaDescription: 'TRC20 vs BEP20 for USDT: real transfer fees, the gas coin each needs, how addresses differ, and how to pick the right network before you send.',
  focusKeyword: 'TRC20 vs BEP20',
  tags: ['USDT', 'TRC20', 'BEP20', 'ERC20', 'Network Fees'],
  category: 'Learn & Tutorials',
  subcategory: 'Beginner Basics',
  bodyHtml: `
<p>When you choose TRC20 vs BEP20 for USDT, use the network your receiver asks for. If they accept both, BEP20 is much cheaper to send on, while TRC20 is accepted almost everywhere USDT is. Sending on a network the receiver doesn't support can lose the money, so that check comes before the fee.</p>
<h2>What do TRC20 and BEP20 mean?</h2>
<p>They are token standards on two separate blockchains. TRC20 tokens live on TRON. BEP20 tokens live on BNB Smart Chain. The app shows "USDT" for both, but coins on one chain can't be seen on the other.</p>
<h2>TRC20 vs BEP20 vs ERC20: how do they compare?</h2>
<table>
<thead><tr><th></th><th>TRC20</th><th>BEP20</th><th>ERC20</th></tr></thead>
<tbody>
<tr><td>Blockchain</td><td>TRON</td><td>BNB Smart Chain</td><td>Ethereum</td></tr>
<tr><td>Address starts with</td><td>T</td><td>0x</td><td>0x</td></tr>
<tr><td>Coin for gas</td><td>TRX</td><td>BNB</td><td>ETH</td></tr>
<tr><td>Fee per USDT transfer</td><td>About $2.20, or $4.40 to an address that never held USDT</td><td>Under 1 cent</td><td>About 3 cents when quiet, near $5 when busy</td></tr>
<tr><td>USDT issued by Tether on that chain</td><td>Yes</td><td>No, a bridged version</td><td>Yes</td></tr>
</tbody>
</table>
<p>The fees are on-chain costs <a href="https://daya.co/blog/trc20-vs-erc20-vs-bep20">measured by Daya in September 2026</a>. They move with network traffic and coin prices. Exchanges add their own withdrawal fee, so look at the withdrawal screen before you choose.</p>
<h2>Why does TRC20 cost more than people expect?</h2>
<p>TRON charges for "energy", a resource you either get by staking TRX or pay for by burning TRX. A USDT transfer needs about 65,000 energy, and roughly double when the receiving address has never held USDT. Someone who stakes enough TRX pays almost nothing. Someone who doesn't pays the full amount each time.</p>
<h2>Is BEP20 USDT real USDT?</h2>
<p>It is a bridged token. <a href="https://tether.to/en/supported-protocols/">Tether's own list</a> gives USDT contracts for Ethereum and TRON, and none for USDT on BNB Smart Chain. CoinGecko lists the common BEP20 version as "Binance Bridged USDT". It trades at the same price and most services take it, and you are relying on the bridge as well as on Tether.</p>
<h2>Which network should I choose?</h2>
<ul>
<li>Sending to an exchange: pick the network shown on that exchange's deposit page, and nothing else.</li>
<li>Small amounts between your own wallets: BEP20, because a $2 fee on $20 is 10%.</li>
<li>Paying someone who only gives an address starting with T: TRC20.</li>
<li>Large amounts you plan to hold for a long time: TRC20 or ERC20, if you prefer coins issued directly by Tether.</li>
</ul>
<h2>How do I avoid sending on the wrong network?</h2>
<ol>
<li>Ask the receiver for the address and the network name together.</li>
<li>Check the first character. T means TRON. 0x means Ethereum, BNB Smart Chain or another similar chain, so an 0x address alone doesn't tell you which one.</li>
<li>Read the network name on the confirm screen before you approve.</li>
<li>Send a small test first, and wait until the receiver sees it.</li>
</ol>
<p>Already sent it? Go to <a href="https://rupchain.com/blog/usdt-sent-to-wrong-network-recover">USDT sent to the wrong network</a>. If you're missing the gas coin, see <a href="https://rupchain.com/blog/not-enough-bnb-for-gas-fees">how to get BNB for gas</a>.</p>
<h2>Frequently asked questions</h2>
<h3>Can I send USDT from TRC20 to BEP20?</h3>
<p>Not directly, because they are different blockchains. Deposit on one network at an exchange that supports both, then withdraw on the other. Bridges do this too, and they add risk.</p>
<h3>Is TRC20 safer than BEP20?</h3>
<p>Both have run for years. TRC20 USDT comes from Tether itself, while BEP20 USDT adds a bridge. For everyday transfers, the bigger danger is a wrong address or network.</p>
<h3>Which network does Trust Wallet use for USDT?</h3>
<p>It supports several and shows each as a separate asset. Look at the small network label beside USDT before you copy the address.</p>
`.trim(),
}
