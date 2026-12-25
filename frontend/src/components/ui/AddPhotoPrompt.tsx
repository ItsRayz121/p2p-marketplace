'use client'
import { useRef, useState } from 'react'
import { Camera } from 'lucide-react'
import { authApi } from '@/lib/api'
import { useFileUpload } from '@/hooks/useFileUpload'
import { useAuthStore } from '@/store/auth.store'

/** Shown until the user has a profile photo; picking a file uploads it right here. */
export function AddPhotoPrompt() {
  const { user, setUser } = useAuthStore()
  const inputRef = useRef<HTMLInputElement>(null)
  const { upload, uploading, error } = useFileUpload('avatar')
  const [saveError, setSaveError] = useState<string | null>(null)

  if (!user || user.avatarUrl) return null

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setSaveError(null)
    try {
      setUser(await authApi.updateAvatar(await upload(file)))
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save the photo')
    }
  }

  const message = error ?? saveError
  return (
    <div className="mt-4 border-t border-border pt-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-text-secondary">A photo builds trader trust</p>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={uploading}
          className="inline-flex min-h-9 flex-shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-white transition-colors hover:bg-primary-hover disabled:opacity-60"
        >
          <Camera size={14} aria-hidden />{uploading ? 'Uploading…' : 'Add photo'}
        </button>
      </div>
      {message && <p role="alert" className="mt-1.5 text-xs text-danger">{message}</p>}
      <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" aria-label="Profile photo" className="hidden" onChange={onPick} />
    </div>
  )
}
