import '@testing-library/jest-dom/vitest'
import { afterEach } from 'vitest'
import { cleanup, configure } from '@testing-library/react'

// waitFor/findBy default to 1000ms. Under CPU contention (full parallel runs, other work on the same
// machine) slow-but-correct steps such as the encrypted-backup key derivation or a re-render after
// paging exceeded it and failed with "Unable to find an element". A passing assertion still returns
// immediately; only a genuinely missing element now waits the longer ceiling before failing.
configure({ asyncUtilTimeout: 5000 })

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
})
