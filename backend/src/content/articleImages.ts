/**
 * Images each article needs, as prompts for an image tool. The sync puts them into the blog editor as
 * placeholders; an admin copies the prompt, makes the image and drops it in. Readers never see a placeholder.
 * Describe one real object or moment per image. The editor adds our logo, so never ask the tool to draw it.
 */
export interface ArticleImage {
  /** 'cover', or the exact text of the h2 whose first block the image follows. */
  at: string
  scene: string
  alt: string
  caption: string
}

const STYLE = 'Realistic editorial photograph with one clear subject, soft window light from the left, natural shadows and matte real materials. '
  + 'Colours: deep navy #0C1A29 and teal #0B7171 on a soft off-white #EDF1F4 background, with one small amber #FFC72C accent. '
  + 'Plenty of calm empty space, and keep the bottom right corner plain. Coins are plain metal with no symbol, phone screens are blank or softly blurred. '
  + 'No text, letters, numbers, logos, watermark, neon, glow, holograms, floating objects, robots or cartoon 3D look. Landscape 16:9, 1600 x 900.'

export const imagePrompt = (i: ArticleImage): string => `${i.scene} ${STYLE}`

const img = (at: string, scene: string, alt: string, caption: string): ArticleImage => ({ at, scene, alt, caption })

/** Keyed by article slug. */
export const ARTICLE_IMAGES: Record<string, ArticleImage[]> = {
  'p2p-bank-account-frozen-what-to-do': [
    img('cover', 'A teal bank card sealed inside a clear block of ice on a pale desk, a few drops of water already melting at its base.',
      'Bank card frozen in a block of ice, showing a P2P bank account freeze', 'A frozen account can be released, but it takes the right papers.'),
    img('What should I do first?', 'Hands placing printed bank statements into a neat navy folder on a tidy desk, a phone lying face down beside it.',
      'Hands sorting bank statements into a folder after a bank account freeze', 'Collect your trade records before you call the bank.'),
    img('How do I lower the risk next time?', 'Two plain bank cards on an off-white table, set clearly apart, one navy and one teal, with a small amber paper clip between them.',
      'Two separate bank cards, one kept for P2P trades', 'A separate account for trading keeps your main money out of trouble.'),
  ],
  'address-poisoning-scam-how-to-avoid': [
    img('cover', 'Two almost identical brass keys side by side on a navy cloth, one with a slightly different cut that you only notice on a second look.',
      'Two nearly identical keys, one of them fake, like an address poisoning scam', 'Close enough to fool a quick look. That is the whole trick.'),
    img('Why does it work so well?', 'A thumb about to press a blurred phone screen, seen over the shoulder in soft evening light, the person glancing away.',
      'Person about to confirm a transfer on a phone without checking the address', 'Most people check the first and last few characters and stop there.'),
    img('How do I protect myself from address poisoning?', 'A small address book with blank pages open on a desk, a navy pen resting on it and one amber bookmark marking a page.',
      'Open address book on a desk, a saved list of trusted wallet addresses', 'Send to a saved address, never to one copied from your history.'),
  ],
  'is-binance-p2p-safe-after-hack': [
    img('cover', 'A heavy steel vault door standing slightly open in a quiet pale room, daylight falling through the gap onto the floor.',
      'Vault door left slightly open, for the question is Binance P2P safe after the hack', 'An exchange hack and a P2P scam are two different risks.'),
    img('What are the risks of P2P trading now?', 'Two people sitting across a small table, seen only from the shoulders down, one sliding a plain envelope and the other keeping a hand on a phone.',
      'Two people making a P2P trade across a table', 'In a P2P trade, the person on the other side matters most.'),
    img('What if someone offers me a Binance refund?', 'A fishing hook holding a crisp blank banknote, hanging in front of a plain off-white wall.',
      'Banknote on a fishing hook, a fake Binance refund offer', 'A refund offer that arrives in your messages is bait.'),
  ],
  'fake-usdt-flash-usdt-how-to-check': [
    img('cover', 'Two plain metal coins on a navy surface, one solid and one with its thin gold foil peeling off to show grey underneath.',
      'Real coin beside a fake coin with peeling foil, like fake USDT', 'Fake USDT looks right until you check what it is made of.'),
    img('How do I check a USDT payment in one minute?', 'A magnifying glass resting over a plain metal coin on a pale desk, a small amber sand timer next to it.',
      'Magnifying glass over a coin, checking a USDT payment', 'The contract address tells you more than the name does.'),
    img('How do fake USDT scams usually go?', 'A phone with a blurred screen held out by an outstretched hand, while another hand pulls a wrapped parcel back.',
      'Seller holding back a parcel while a buyer shows a payment screenshot', 'A screenshot is not a payment. Check your own wallet first.'),
  ],
  'not-enough-bnb-for-gas-fees': [
    img('cover', 'A clean teal scooter stopped on an empty road at early morning, its small fuel cap open and an empty jerrycan beside the wheel.',
      'Scooter stopped with an empty tank, like a wallet with not enough BNB for gas fees', 'Your USDT is there. It only needs a little fuel to move.'),
    img('How much BNB do I need for gas?', 'A single drop falling from a small glass dropper into a clear cup on an off-white table, close up.',
      'One drop from a glass dropper, showing how little BNB gas needs', 'A few cents of BNB is usually enough for a transfer.'),
    img('How do I get BNB when my wallet has none?', 'One hand passing a small amber fuel can to another hand, plain pale background.',
      'One hand passing a small fuel can to another, getting BNB for gas', 'You can top up only the gas you need.'),
  ],
  'how-to-sell-usdt-safely': [
    img('cover', 'A phone lying on a wooden desk next to a cup of tea and a small stack of blank banknotes, morning light, calm and tidy.',
      'Phone and cash on a desk, how to sell USDT and get paid', 'Selling is simple when you follow the same steps each time.'),
    img('How do I sell USDT on a P2P marketplace?', 'A small navy lockbox with a brass key in the lock, sitting in the middle of a pale table between two empty chairs.',
      'Locked box on a table between a buyer and a seller in a P2P trade', 'Keep the whole trade in one place until the money arrives.'),
    img('How do scammers cheat USDT sellers?', 'A paper receipt with blurred markings casting a long, crooked shadow on an off-white wall.',
      'Fake payment receipt casting a crooked shadow', 'Trust your bank balance, not a receipt someone sends you.'),
  ],
  'sidra-chain-contract-address-real-sda-vs-fake': [
    img('cover', 'A row of five identical plain metal coins on navy cloth, one of them turned to show a hollow back.',
      'Row of coins with one hollow fake, checking the Sidra Chain contract address', 'Only one of them is what it says it is.'),
    img('How do I check that I received real SDA?', 'A small brass balance scale with a plain coin on each side, slightly tilted, on a pale table.',
      'Balance scale comparing two coins, checking real SDA', 'Check the network first, then the balance.'),
    img('What are the official Sidra websites?', 'A quiet street with two almost identical teal front doors, only one with a small amber lamp lit beside it.',
      'Two similar doors with one lit lamp, an official site next to a copy', 'Copies of official sites are common. Type the address yourself.'),
  ],
  'trc20-vs-bep20-usdt-network': [
    img('cover', 'A country road splitting into two clear paths at dawn, one lane edged in teal grass and one in navy stone, seen from a little above.',
      'Road splitting in two, choosing TRC20 vs BEP20 for USDT', 'Same dollars, two different roads.'),
    img('Why does TRC20 cost more than people expect?', 'A toll barrier on an empty road with a small plain metal coin tray in the foreground.',
      'Toll barrier on a road, like the TRC20 network fee', 'Every network charges a toll, and the price is not the same.'),
    img('How do I avoid sending on the wrong network?', 'A hand holding a navy plug in front of two wall sockets of different shapes on a pale wall.',
      'Plug held in front of two different sockets, matching the USDT network', 'Both sides have to use the same network.'),
  ],
  'usdt-rate-today-p2p-vs-google-rate': [
    img('cover', 'Two plain paper price tags on strings hanging side by side against an off-white wall, one slightly lower than the other, both blank.',
      'Two price tags at different heights, USDT rate today against the Google rate', 'One is a reference rate. The other is what people really pay.'),
    img('How do I work out what I will really receive?', 'A calculator with a dark screen, a pencil and a small pile of plain coins on a pale desk, seen from above.',
      'Calculator and coins, working out the USDT amount you receive', 'Count the fee before you accept the rate.'),
    img('How do I spot a fake rate?', 'A piece of cheese on a simple wooden mousetrap, clean studio setting on navy cloth.',
      'Cheese on a mousetrap, like a USDT rate that is too good to be true', 'A rate far above everyone else is there to catch you.'),
  ],
  'usdt-sent-to-wrong-network-recover': [
    img('cover', 'A sealed navy parcel sitting alone on an empty railway platform while a train leaves in the distance, soft morning light.',
      'Parcel left on the wrong platform, like USDT sent to the wrong network', 'It arrived somewhere. The question is who holds the key.'),
    img('How do I recover USDT sent to my own wallet?', 'A hand turning a brass key in the second of two identical teal lockers.',
      'Hand opening a second locker with the same key, recovering USDT', 'Same key, different locker. Switch the network and look again.'),
    img('Who should I never trust with this?', 'An outstretched open palm coming from a dark doorway toward the viewer, the rest of the scene pale and quiet.',
      'Open hand reaching from a dark doorway, a recovery scammer asking for a fee', 'Anyone who asks for a fee first is after what you have left.'),
  ],
  'deltix-network-dltx-explained': [
    img('cover', 'A half-built bridge of pale concrete reaching out over calm water and stopping midway, wide and quiet.',
      'Half-built bridge over water, thinking about DLTX value', 'Look at how far the project really goes before you step on.'),
    img('What could go wrong if I buy DLTX?', 'A single chair with one short leg, leaning slightly, in an empty off-white room.',
      'Chair with one short leg, the risk of buying DLTX', 'Put in only what you can afford to lose.'),
    img('What if I still want to trade it?', 'A small handful of plain coins on one side of a desk and a much larger closed navy box on the other.',
      'A few coins set apart from a closed box, trading DLTX with a small amount', 'Start small and keep the rest out of it.'),
  ],
  'ink-cpen-network-price-buy-sell': [
    img('cover', 'A glass ink bottle filled with deep teal ink on a pale desk, a fountain pen beside it and one drop on blotting paper.',
      'Bottle of teal ink and a fountain pen, for the cPen INK price', 'What your INK is worth depends on who will buy it today.'),
    img('How do I know my INK is real?', 'Two ink drops on white paper seen close up, one deep and even, one watery and spreading.',
      'Real and watered-down ink drops, checking real INK', 'Check the contract, not the name.'),
    img('Should I sell on PancakeSwap or person to person?', 'Two open shop doors on the same quiet street, one narrow and one wide, daylight.',
      'Two shop doors side by side, two ways to sell INK', 'Both work. Compare what you would really receive.'),
  ],
  'meta-earth-mec-price-buy-sell': [
    img('cover', 'A small young plant growing from dark soil in a simple navy pot by a window, soft daylight.',
      'Young plant in a pot by a window, for the Meta Earth MEC price', 'Some of it you can use now, some needs time.'),
    img('Which MEC can I sell, and which is locked?', 'Two clear glass jars of plain coins on a shelf, one open and one closed with a small brass padlock.',
      'Open jar and padlocked jar of coins, free and locked MEC', 'Check which part of your balance is free before you agree to sell.'),
    img('Is MEC listed on an exchange?', 'A quiet morning market stall with one pair of hands arranging goods on a teal cloth, no signs.',
      'Small market stall in the morning, trading MEC person to person', 'With no big exchange, buyers and sellers meet directly.'),
  ],
  'rubi-price-rbl-rbp-buy-sell': [
    img('cover', 'A single deep red cut gemstone on navy velvet beside a dull uncut stone of the same size, soft side light.',
      'Cut red gemstone beside an uncut stone, for the RUBI price', 'Two things with one name, and only one of them sells.'),
    img('What is the difference between RBP and RBL?', 'A paper ticket with no print next to a plain metal coin on an off-white table.',
      'Blank ticket next to a coin, the difference between RBP and RBL', 'Points in an app are not the same as a token you can send.'),
    img('Is one Rubi really worth $2?', 'A gemstone on a small brass scale against a much heavier plain iron weight, the gem side lifted high.',
      'Gemstone outweighed on a scale, checking what one RUBI is worth', 'A price only counts if someone pays it.'),
  ],
  'sidra-chain-sda-price-buy-sell': [
    img('cover', 'Three plain brass coins in a line on a pale stone surface beside a small green sprig, warm early light.',
      'Plain brass coins on stone, for the Sidra Chain price', 'The real price is the one people are paying this week.'),
    img('Is SDA listed on Binance or any other exchange?', 'An empty hook on a pale wall between two hanging navy keys, daylight.',
      'Empty hook between two keys, SDA not listed on an exchange', 'Check the exchange itself before you believe a listing post.'),
    img('How do I avoid fake SIDRA tokens?', 'A hand holding a plain coin up to window light to look at its edge.',
      'Hand checking a coin against the light, avoiding fake SIDRA tokens', 'Ten seconds of checking beats a lost payment.'),
  ],
}
