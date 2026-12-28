import { describe, expect, it } from 'vitest'
import { httpUrl } from '../httpUrl'

describe('httpUrl', () => {
  it.each(['https://example.com/a?b=1', 'http://localhost:3001/x.png', ' https://example.com '])('accepts %s', (v) => {
    expect(httpUrl().safeParse(v).success).toBe(true)
  })
  it.each(['javascript:alert(1)', 'JavaScript://x.com/%0aalert(1)', 'data:text/html,<script>1</script>', 'vbscript:x', 'ftp://x.com', 'nope'])('refuses %s', (v) => {
    expect(httpUrl().safeParse(v).success).toBe(false)
  })
})
