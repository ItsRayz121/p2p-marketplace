import { beforeEach, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const m = vi.hoisted(() => ({ claim: vi.fn(), updateAvatar: vi.fn(), upload: vi.fn() }))
vi.mock('@/lib/platformTasks', async (o) => ({ ...(await o<object>()), platformTaskApi: { claim: m.claim } }))
vi.mock('@/lib/api', async (o) => ({ ...(await o<object>()), authApi: { updateAvatar: m.updateAvatar } }))
vi.mock('@/hooks/useFileUpload', () => ({ useFileUpload: () => ({ upload: m.upload, uploading: false, progress: null, error: null }) }))

import { PlatformTaskCard } from '@/components/points/PlatformTaskCard'
import { useAuthStore } from '@/store/auth.store'
import type { UserPlatformTask } from '@/lib/platformTasks'

const task = { id: 't', title: 'Add a profile photo', description: null, url: null, verifyMode: 'profile_photo', rewardType: 'points', rewardPoints: 5, rewardUsdt: null, payoutMode: 'auto', requireKyc: false, endsAt: null, spotsLeft: null, claim: null } as unknown as UserPlatformTask
const user = (avatarUrl: string | null) => ({ id: 'u', role: 'user', avatarUrl }) as never
const show = async (onDone = vi.fn()) => {
  render(<PlatformTaskCard task={task} telegramLinked={false} kycOk={false} onDone={onDone} />)
  await userEvent.click(screen.getByRole('button', { name: /Add a profile photo/ }))
  return onDone
}

beforeEach(() => { vi.clearAllMocks(); m.claim.mockResolvedValue({ status: 'completed' }); m.upload.mockResolvedValue('https://img/a.png'); m.updateAvatar.mockResolvedValue(user('https://img/a.png')) })

it('uploading the photo saves it and claims the reward in one step', async () => {
  useAuthStore.setState({ user: user(null) })
  const onDone = await show()
  await userEvent.upload(screen.getByLabelText('Profile photo'), new File(['x'], 'a.png', { type: 'image/png' }))
  await waitFor(() => expect(onDone).toHaveBeenCalled())
  expect(m.updateAvatar).toHaveBeenCalledWith('https://img/a.png')
  expect(m.claim).toHaveBeenCalledTimes(1)
})
it('does not claim when the photo could not be saved', async () => {
  useAuthStore.setState({ user: user(null) })
  m.updateAvatar.mockRejectedValue(new Error('no'))
  await show()
  await userEvent.upload(screen.getByLabelText('Profile photo'), new File(['x'], 'a.png', { type: 'image/png' }))
  await waitFor(() => expect(m.updateAvatar).toHaveBeenCalled())
  expect(m.claim).not.toHaveBeenCalled()
})
it('someone who already has a photo just claims', async () => {
  useAuthStore.setState({ user: user('https://img/a.png') })
  await show()
  await userEvent.click(screen.getByRole('button', { name: 'Claim reward' }))
  expect(m.claim).toHaveBeenCalledTimes(1)
})
