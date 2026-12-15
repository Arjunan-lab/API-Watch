import { randomBytes } from 'node:crypto'
import { replica } from './mongo.js'
import { start } from '../src/bootstrap.js'
import { githubStatusUrl } from '../src/services/githubStatus.js'

// A dedicated development database. Never read a production URI or credentials.
const db = await replica('.data/db')
await start(
  {
    NODE_ENV: 'development',
    MONGODB_URI: db.getUri('apiwatch'),
    JWT_SECRET: randomBytes(32).toString('hex'),
    ENABLE_DEMO: 'true',
    ALLOW_PUBLIC_URLS: process.env.ALLOW_PUBLIC_URLS ?? 'true',
    CLIENT_ORIGIN: 'http://127.0.0.1:4000',
    APPROVED_ENDPOINTS: process.env.APPROVED_ENDPOINTS ?? 'https://example.com/,' + githubStatusUrl,
  },
  () => db.stop({ doCleanup: false, force: false }),
)
