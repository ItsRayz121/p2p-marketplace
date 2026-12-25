import type { Guide } from './types'

export const addressPoisoning: Guide = {
  slug: 'address-poisoning-scam-how-to-avoid',
  title: 'Address Poisoning: The Copy-Paste Scam That Took $50M',
  excerpt: 'How scammers plant look-alike addresses in your wallet history, why a test transfer is not enough, and five habits that stop it.',
  metaTitle: 'Address Poisoning Scam: How It Works and How to Avoid It',
  metaDescription: 'Address poisoning puts a look-alike address in your wallet history and waits for you to copy it. See how it works and five habits that stop it.',
  focusKeyword: 'address poisoning',
  tags: ['Address Poisoning', 'Wallet Safety', 'Scam Safety', 'USDT'],
  category: 'Learn & Tutorials',
  subcategory: 'Security & Scam Safety',
  bodyHtml: `
<p>Address poisoning is a scam that puts a look-alike wallet address in your transaction history and waits for you to copy it. In December 2025 someone did, and sent 49,999,950 USDT to a thief. <a href="https://cointelegraph.com/news/address-poisoning-copy-paste-mistake-50m-usdt-loss">Cointelegraph reported</a> that the first three and last four characters matched the real one.</p>
<p>No password was stolen and no wallet was hacked. The victim was tricked into choosing the wrong line in a list.</p>
<h2>What is address poisoning?</h2>
<p>A scammer watches the blockchain and sees who you send to. They generate an address with the same beginning and end, then make a tiny or zero-value transfer that places it in your history. The next time you want to pay the same person, you open your history and copy the most recent line. It is theirs.</p>
<h2>Why does it work so well?</h2>
<p>Wallets shorten addresses. You see something like 0x4f3a...91c2, and so does everyone else. An address can match all the characters on your screen and differ in the 30 or more that are hidden.</p>
<h2>Is a test transfer enough?</h2>
<p>No. The victim in the $50 million case sent a small test first, and it went to the right address. The large transfer came minutes later, and the address for it was copied again, this time from a poisoned history. A test only protects you if you reuse exactly the address you tested.</p>
<h2>How do I protect myself from address poisoning?</h2>
<ol>
<li>Never copy an address from your transaction history. Get it from the receiver, or from their saved contact.</li>
<li>Save the addresses you use often in your wallet's address book, and pay from there.</li>
<li>Compare the middle characters. <a href="https://support.metamask.com/stay-safe/protect-yourself/wallet-and-hardware/address-poisoning-scams/">MetaMask gives the same advice</a>, because the start and the end are what scammers copy.</li>
<li>Read the full address on the last confirm screen. If you use a hardware wallet, read it on the device.</li>
<li>For a large amount, confirm the address with the receiver through a second channel, such as a phone call.</li>
</ol>
<h2>I see tiny transfers I didn't make. Am I hacked?</h2>
<p>Probably not. Anyone can send to your address, and on some chains a zero-value transfer can even look as if it came from you. Your coins are safe as long as you don't copy that address. Hide the transaction if your wallet allows it. Don't send anything back.</p>
<h2>What if I already sent money to a poisoned address?</h2>
<ol>
<li>Save the transaction hash and the address.</li>
<li>Report it at once to the police or cybercrime unit where you live. If the thief moves the coins to an exchange, a fast official request can sometimes freeze them.</li>
<li>Report the address on the network's explorer, so others are warned.</li>
<li>Ignore anyone who promises to get it back for a fee.</li>
</ol>
<p>Be realistic about the odds. The thief in the $50 million case swapped the USDT for ETH and began moving it through a mixer.</p>
<h2>What does RupChain do about it?</h2>
<p>The screens where you confirm a withdrawal or where our team confirms a payout show the whole address, and you can save trusted addresses in your address book. Please still compare it with the one your receiver gave you, since we can't know whom you meant to pay.</p>
<h2>Frequently asked questions</h2>
<h3>Can address poisoning happen on TRON?</h3>
<p>Yes. It happens wherever sending is cheap and addresses are long, including TRON, BNB Smart Chain and Ethereum.</p>
<h3>Does changing my wallet help?</h3>
<p>Only for a while. The new wallet gets the same treatment once it is active. The habit of not copying from history protects you in any wallet.</p>
<h3>Is this the same as clipboard malware?</h3>
<p>No. Clipboard malware swaps the address after you copy it. Comparing the full pasted address with the original catches both. Also learn to spot <a href="https://rupchain.com/blog/fake-usdt-flash-usdt-how-to-check">fake USDT</a>, since poisoning transfers often use a fake token.</p>
`.trim(),
}
