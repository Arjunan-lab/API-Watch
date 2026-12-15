import { MongoMemoryReplSet } from 'mongodb-memory-server-core'
import { resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'

export async function replica(directory) {
  const downloadDir = process.env.MONGOMS_DOWNLOAD_DIR || resolve('.cache/mongo')
  const instances = []
  if (directory) {
    await mkdir(directory, { recursive: true })
    instances.push({ dbPath: resolve(directory), port: 27148 })
  }
  return MongoMemoryReplSet.create({
    binary: { version: '8.0.12', downloadDir },
    instanceOpts: instances,
    replSet: {
      count: 1,
      storageEngine: 'wiredTiger',
      ip: '127.0.0.1',
      name: 'apiwatch',
      args: ['--wiredTigerCacheSizeGB', '0.25'],
    },
  })
}
