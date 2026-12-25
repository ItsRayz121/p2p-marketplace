'use client'
import { useState, useEffect } from 'react'
import { subscribeToPush, savePushSubscription, unsubscribeFromPush } from '@/lib/push'
import { analytics } from '@/lib/analytics'
import { isTelegramMiniApp } from '@/lib/telegram'
import { Button } from './Button'
import { Hint } from '@/components/ui/Hint'

type PushState = 'loading' | 'unsupported' | 'denied' | 'subscribed' | 'unsubscribed'

export function PushToggle({ compact = false }: { compact?: boolean } = {}) {
  const [state, setState] = useState<PushState>('loading')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      setState('unsupported')
      return
    }
    if (Notification.permission === 'denied') {
      setState('denied')
      return
    }
    navigator.serviceWorker.register('/sw.js').then((reg) =>
      reg.pushManager.getSubscription().then((sub) => {
        setState(sub ? 'subscribed' : 'unsubscribed')
      }),
    ).catch(() => setState('unsubscribed'))
  }, [])

  const handleEnable = async () => {
    setBusy(true)
    try {
      const sub = await subscribeToPush()
      if (sub) {
        await savePushSubscription(sub)
        analytics.pushNotificationSubscribed()
        setState('subscribed')
      } else {
        setState(Notification.permission === 'denied' ? 'denied' : 'unsubscribed')
      }
    } catch {
      // ignore
    } finally {
      setBusy(false)
    }
  }

  const handleDisable = async () => {
    setBusy(true)
    try {
      await unsubscribeFromPush()
      setState('unsubscribed')
    } catch {
      // ignore
    } finally {
      setBusy(false)
    }
  }

  if (state === 'loading') return null
  if (state === 'unsupported') return (
    <p className={compact ? 'whitespace-nowrap text-xs text-text-muted' : 'text-sm text-text-muted'}>
      {/* Telegram's in-app view has no Web Push on some platforms (mostly iOS). */}
      {isTelegramMiniApp() ? 'Off in Telegram, inbox alerts work' : 'Not supported in this browser'}
    </p>
  )
  if (state === 'denied') return (
    <p className={compact ? 'text-xs text-text-muted' : 'text-sm text-text-muted'}>
      {compact ? 'Blocked' : 'Push notifications are blocked'}
      <Hint className="ml-1.5" kind="issue" title="Push is blocked" issueKey="push:denied" fix="Allow notifications for this site in your browser settings, then reload the page.">
        Your browser is blocking notifications from RupChain, so trade alerts can&apos;t reach this device.
      </Hint>
    </p>
  )
  if (state === 'subscribed') return (
    <div className="flex items-center gap-3">
      <span className={compact ? 'text-xs text-success font-medium' : 'text-sm text-success font-medium'}>{compact ? 'Push on' : 'Push notifications enabled'}</span>
      <Button variant="secondary" size="sm" loading={busy} onClick={handleDisable}>Disable</Button>
    </div>
  )
  return (
    <Button size="sm" loading={busy} onClick={handleEnable}>
      {compact ? 'Enable push' : 'Enable push notifications'}
    </Button>
  )
}
