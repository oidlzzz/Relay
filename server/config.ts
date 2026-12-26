import { existsSync } from 'node:fs'
export function configuration() {
  if (existsSync('.env')) process.loadEnvFile('.env')
  const env = process.env
  const number = (key: string, fallback: number, min: number, max: number) => {
    const n = Number(env[key] || fallback)
    if (!Number.isInteger(n) || n < min || n > max)
      throw Error('Invalid ' + key + ' (' + min + '-' + max + ')')
    return n
  }
  const baseUrl = (env.OPENAI_BASE_URL || 'https://api.openai.com/v1').trim().replace(/\/+$/, '')
  const url = new URL(baseUrl)
  if (
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))
  ) {
    throw Error(
      'Use HTTPS or a local HTTP server for OPENAI_BASE_URL, without credentials or query parameters.',
    )
  }
  return {
    port: number('RELAY_PORT', 4317, 1, 65535),
    dbPath: env.RELAY_DB || './data/relay.sqlite',
    demo: env.RELAY_DEMO !== '0',
    concurrency: number('RELAY_CONCURRENCY', 2, 1, 8),
    apiKey: env.OPENAI_API_KEY?.trim() || '',
    baseUrl,
    model: env.OPENAI_MODEL?.trim() || 'gpt-4.1-mini',
    timeoutMs: number('RELAY_TIMEOUT_MS', 60000, 1000, 600000),
  }
}
export type Config = ReturnType<typeof configuration>
