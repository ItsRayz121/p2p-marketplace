import pino from 'pino'
import { env } from './env'

const isDev = env.NODE_ENV !== 'production'

// Secrets that must never reach log storage, even when a whole object (request, axios
// error, wallet record) is logged. `*` matches one level, so each key is listed at the
// top level and up to two levels down.
const SECRET_KEYS = [
  'password', 'newPassword', 'currentPassword', 'passwordHash',
  'token', 'accessToken', 'refreshToken', 'idToken', 'apiKey', 'secret', 'clientSecret',
  'twoFaSecret', 'totpCode', 'privateKey', 'mnemonic', 'seed', 'seedPhrase', 'encryptedKey', 'cookie',
]
export const REDACT_PATHS = [
  ...SECRET_KEYS,
  ...SECRET_KEYS.map((k) => `*.${k}`),
  ...SECRET_KEYS.map((k) => `*.*.${k}`),
  'req.headers.authorization', 'req.headers.cookie', 'req.headers["x-totp-code"]', 'req.headers["x-csrf-token"]',
  'headers.authorization', 'headers.Authorization', 'headers.cookie', 'headers["x-api-key"]',
  'err.config.headers.Authorization', 'err.config.headers.authorization', 'err.config.headers["X-API-Key"]',
  'config.headers.Authorization', 'config.headers.authorization',
]

export const logger = pino({
  level: isDev ? 'debug' : 'info',
  redact: { paths: REDACT_PATHS, censor: '[redacted]' },
  ...(isDev && {
    transport: { target: 'pino-pretty', options: { colorize: true, ignore: 'pid,hostname' } },
  }),
  base: { service: 'rupchain-backend' },
})
