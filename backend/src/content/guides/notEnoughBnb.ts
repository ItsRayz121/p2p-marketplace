import type { Guide } from './types'

export const notEnoughBnb: Guide = {
  slug: 'not-enough-bnb-for-gas-fees',
  title: 'Not Enough BNB for Gas Fees? How to Fix It',
  excerpt: 'Why your wallet refuses to send USDT without BNB, how much you need, and four ways to get it when your wallet is empty.',
  metaTitle: 'Not Enough BNB for Gas Fees: 4 Ways to Fix It',
  metaDescription: 'Wallet says not enough BNB for gas fees? See why USDT cannot pay the fee, how little BNB you need, and four ways to get it, including with no BNB at all.',
  focusKeyword: 'not enough BNB for gas fees',
  tags: ['BNB', 'Gas Fees', 'BNB Smart Chain', 'USDT'],
  category: 'Crypto Gas',
  subcategory: 'BNB Smart Chain',
  bodyHtml: `
<p>"Not enough BNB for gas fees" means your wallet can't pay the network fee, even though it holds USDT. Your USDT is safe. You need a very small amount of BNB in the same wallet, usually worth a few cents.</p>
<h2>Why do I need BNB to send USDT?</h2>
<p>Every transaction on BNB Smart Chain pays a fee to the computers that process it, and that fee is paid in BNB. USDT is a token running on top of the chain, so a normal transfer can't use it for the fee. Other chains work the same way with their own coins:</p>
<table>
<thead><tr><th>Your USDT is on</th><th>You need</th></tr></thead>
<tbody>
<tr><td>BNB Smart Chain (BEP20)</td><td>BNB</td></tr>
<tr><td>TRON (TRC20)</td><td>TRX, or staked energy</td></tr>
<tr><td>Ethereum (ERC20)</td><td>ETH</td></tr>
<tr><td>Polygon</td><td>POL</td></tr>
<tr><td>Aptos</td><td>APT</td></tr>
</tbody>
</table>
<h2>How much BNB do I need for gas?</h2>
<p>A USDT transfer on BNB Smart Chain <a href="https://daya.co/blog/trc20-vs-erc20-vs-bep20">cost under one US cent in September 2026</a>. Swaps and contract calls cost more, and fees rise when the network is busy. Keeping about a dollar's worth of BNB covers many ordinary transfers. Your wallet shows the exact fee before you confirm.</p>
<h2>How do I get BNB when my wallet has none?</h2>
<h3>1. Withdraw a little from an exchange</h3>
<p>If you have an exchange account, buy the smallest amount of BNB it allows and withdraw it on BNB Smart Chain (BEP20). Check the minimum withdrawal first, because it can be more than you need.</p>
<h3>2. Ask someone you know</h3>
<p>A friend can send you 50 cents of BNB in under a minute. Give them your address by copy and paste, and check it together.</p>
<h3>3. Buy gas directly</h3>
<p>On <a href="https://rupchain.com/gas">RupChain Gas</a> you pick the network, paste your wallet address, and pay in USDT or, in Pakistan, in PKR. The BNB goes to the address you gave.</p>
<p>One catch: USDT stuck in an empty wallet can't pay for its own gas, since sending it needs BNB too. Pay from an exchange account, from another wallet that has gas, or by PKR.</p>
<h3>4. Use your wallet's gas-free feature, if it has one</h3>
<p>Some wallets cover the fee or take it from your USDT on certain chains. Look inside the wallet's own settings and help pages. Don't install a "gas unlock" app that someone sends you.</p>
<h2>Is there a way to get free BNB for gas?</h2>
<p>Real giveaways exist and they are tiny. Fake ones are everywhere. A site that asks you to connect your wallet and approve something, or to type your recovery phrase, wants your USDT. Another common trap is a stranger who shares a recovery phrase for a wallet full of USDT and "just needs gas". Any BNB you send there is swept away within seconds.</p>
<h2>I have BNB and it still fails. Why?</h2>
<ul>
<li>The BNB is on another network. BNB on opBNB or on an exchange doesn't pay for BNB Smart Chain.</li>
<li>You are sending your whole BNB balance, so nothing is left for the fee. Send slightly less.</li>
<li>The token is a scam token whose contract blocks sending. If you never bought it, ignore it. Our guide to <a href="https://rupchain.com/blog/fake-usdt-flash-usdt-how-to-check">fake USDT</a> shows how to check.</li>
</ul>
<h2>Frequently asked questions</h2>
<h3>Can I pay the gas fee with USDT?</h3>
<p>Not in a standard transfer. Some wallets offer it as an extra service: they pay the BNB for you and charge you USDT.</p>
<h3>Do I lose my USDT if a transaction runs out of gas?</h3>
<p>No. The USDT stays where it was. If the transaction reached the network and failed, the BNB fee is still spent.</p>
<h3>Do I need BNB to receive USDT?</h3>
<p>No. Receiving is free. You need it only when you send.</p>
`.trim(),
}
