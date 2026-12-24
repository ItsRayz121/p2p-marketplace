import type { Guide } from './types'
import { usdtRateToday } from './usdtRateToday'
import { sellUsdtSafely } from './sellUsdtSafely'
import { notEnoughBnb } from './notEnoughBnb'
import { trc20VsBep20 } from './trc20VsBep20'
import { wrongNetwork } from './wrongNetwork'
import { accountFrozen } from './accountFrozen'
import { fakeUsdt } from './fakeUsdt'
import { addressPoisoning } from './addressPoisoning'
import { sidraContractAddress } from './sidraContractAddress'
import { binanceP2pAfterHack } from './binanceP2pAfterHack'

export type { Guide }

/** To add one: write the file, list it here. The next sync loads it as a draft. */
export const GUIDES: Guide[] = [usdtRateToday, sellUsdtSafely, notEnoughBnb, trc20VsBep20, wrongNetwork, accountFrozen, fakeUsdt, addressPoisoning, sidraContractAddress, binanceP2pAfterHack]
