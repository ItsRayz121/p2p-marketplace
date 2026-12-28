import axios, { type AxiosAdapter } from 'axios'

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// TON Center may omit in_msg. @ton/ton 14 declares a required key whose
// value can be undefined. Zod 4 distinguishes that from a missing key.
// Keep the SDK validators and BOC decoder in charge of every other field.
export function tonHistoryAdapter(transport: AxiosAdapter = axios.getAdapter('http')): AxiosAdapter {
  return async config => {
    const response = await transport({ ...config, maxContentLength: 8 * 1024 * 1024 })
    // Axios normally parses JSON after the transport returns.
    const data: unknown = typeof response.data === 'string' ? JSON.parse(response.data) : response.data
    if (isRecord(data) && data.ok === true && Array.isArray(data.result)) {
      for (const tx of data.result) {
        if (isRecord(tx) && !Object.hasOwn(tx, 'in_msg')) tx.in_msg = undefined
      }
    }
    return { ...response, data }
  }
}
