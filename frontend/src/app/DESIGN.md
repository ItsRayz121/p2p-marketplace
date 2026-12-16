---
version: alpha
name: RupChain home page
description: The public home page of a person-to-person USDT marketplace for Pakistan; calm, exact, and built around one trade confirming step by step.
colors:
  navy: "#0c1a29"        # --navy, brand plate (hero, comparison, closing call, top bar)
  teal: "#22c1c3"        # --teal, on navy: main buttons, "verified / completed" states
  teal-d: "#0b7171"      # --teal-d, the same meaning on light grounds
  ink: "rgb(12 26 41)"   # --ink, text on light
  ink-60: "rgb(12 26 41 / .66)"  # --ink-60, secondary text on light
  line: "rgb(12 26 41 / .09)"    # --line, hairlines and grid gaps
  card: "#ffffff"        # --card
  sat-card: "#102233"    # the example-trade card and comparison table on navy
typography:
  display:
    fontFamily: IBM Plex Sans
    fontSize: 56px       # 50px below 1200, 40px on phones
    fontWeight: 500
    lineHeight: 58.24px
    letterSpacing: -0.04em
  section-title:
    fontFamily: IBM Plex Sans
    fontSize: 48px       # 42px below 1200, 34px on phones
    fontWeight: 500
    lineHeight: 57.6px
    letterSpacing: -0.04em
  closing-title:
    fontFamily: IBM Plex Sans
    fontSize: 64px       # 50px below 1200, 38px on phones
    fontWeight: 500
    lineHeight: 67.84px
    letterSpacing: -0.032em
  body:
    fontFamily: IBM Plex Sans
    fontSize: 18px
    fontWeight: 400
    lineHeight: 29.25px
rounded:
  button: 10px
  pill: 100px
  card: 18px
  panel: 20px
  table: 30px
spacing:
  container: 1280px
  gutter: 32px
  section: 100px         # 80px tablet, 60–64px phone
motion:
  out:
    duration: 600–1120ms
    timingFunction: cubic-bezier(.22, 1, .36, 1)
  spring-small:
    duration: 200ms
    timingFunction: cubic-bezier(.34, 1.56, .64, 1)
components:
  button-primary:
    backgroundColor: "{colors.teal}"
    textColor: "{colors.navy}"
    typography: 16px / 600
    rounded: "{rounded.button}"
    height: 44px
  button-card:
    backgroundColor: "{colors.navy}"
    textColor: "#ffffff"
    typography: 14px / 500
    rounded: "{rounded.pill}"
    height: 36px
---

# RupChain home page

## Overview
The page speaks to people in Pakistan who buy or sell USDT for rupees, many of whom do it today in group chats with strangers. It should feel exact and calm, like a receipt rather than an exchange ad. What carries it is one example trade on the first screen that confirms itself link by link: paid with proof, payment confirmed by the seller's slide, USDT sent and checked on chain, completed. Below it, every section shows the trade room itself (offers, proof in the chat, the transaction hash, the dispute form) instead of describing it.

## Colors
The client's two colours only. Navy is the plate the page opens and closes on (first screen, the comparison, the closing call). Teal means one thing: confirmed, verified, completed, or the main action. It is never used as decoration. On light grounds the darker teal carries the same meaning. Each payment rail (JazzCash, Easypaisa, bank) keeps its own colours inside its official mark only. The tab stages carry four pale tints so each step of a trade has its own room.

## Typography
IBM Plex Sans throughout (self-hosted by next/font): exact, with clear figures for rates and amounts. Headlines are medium weight with about −4 % tracking, white on navy and ink on light. Section titles rise word by word once as they arrive. Figures use tabular numbers inside the trade scenes. Short lines end with a non-breaking space so no single word sits alone.

## Layout
A 1280 px container with 32 px gutters; sections of about 100 px vertical rhythm on desktop. Light and navy sections alternate: navy, light (offers, activity, how a trade works), navy (comparison), light (what it is, products, questions), navy (closing call). The closing call's grid and glow run to the edges; everything else sits in the container.

## Elevation & Depth
Mostly flat, with hairlines. Depth is kept for the objects of a trade: the example-trade card, the scene cards on the tab stages, the comparison's "ours" column in teal relief, and the drawn phones.

## Shapes
10 px for buttons, 100 px pills for card actions and status tags, 18 px for product cards, 20 px for the tab block and trade card, 30 px for the comparison table. The drawn iPhones keep the device's own corners.

## Motion & Micro-interaction
The example trade plays once when 40 % of it is on screen (step rail on a spring, the slide wiped, flooded, spinning, then teal; the hash checked), and Replay plays it again. The four tab scenes advance every 9 s while in view and pause off screen. Titles rise word by word once; the comparison's columns arrive one after the other; the four "what it is" columns rise in turn; product cards lift 2 px under the pointer; the FAQ plus turns into a cross. Nothing loops apart from the calculator's loading pulse. With reduced motion, everything shows its final state at once.

## Voice & Content Strategy
Plain, short, in the words of the product's own screens ("Confirm Payment Received", "I've Received the Crypto — Confirm", "On-chain verified"). Every trust statement comes from `src/lib/claims.ts`. The platform is non-custodial, so the page never says escrow or release. Example figures are labelled as examples and agree with each other (100 USDT at Rs 284.50 = Rs 28,450). Live figures (offers, stats, FAQ) come from the API and are never invented.

## Components
- Main button: teal on navy, 44 px, presses to .98.
- Card action: navy pill with an arrow that turns teal on hover.
- Example-trade card: a step rail, a status line, a slide to confirm, a hash row.
- Tab block: a list of four keyed tabs with progress bars beside a tinted stage, plus Replay.
- Comparison: a dark table, two drawn phones (a group chat and a trade room), lists with crosses and ticks.
- FAQ: native details elements beside a sticky title.

## Do's and Don'ts
- Do keep teal for confirmed states and the main action only.
- Do take every trust sentence from claims.ts and show the real trade room's words.
- Don't say escrow, release, protected or guaranteed: RupChain never holds the money.
- Don't add coins, globes, shields or neon gradients.
- Don't make public pages render per request: the page is cached (revalidate 60 s).
- Don't loop animations or pin sections; one moving story per screen.
