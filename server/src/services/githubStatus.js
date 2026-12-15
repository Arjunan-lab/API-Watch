export const githubStatusUrl = 'https://www.githubstatus.com/api/v2/status.json'
export const indicators = ['none', 'minor', 'major', 'critical']

// Keep only GitHub's documented indicator. Measure endpoint availability separately.
export async function githubIndicator(response) {
  if (response.status !== 200 || !response.body) return null
  try {
    const chunks = []
    let size = 0
    for await (const bytes of response.body) {
      size += bytes.byteLength
      if (size > 16384) return null
      chunks.push(bytes)
    }
    const indicator = JSON.parse(Buffer.concat(chunks).toString('utf8'))?.status?.indicator
    return indicators.includes(indicator) ? indicator : null
  } catch {
    // A missing, malformed or timed-out body is not a report of healthy services.
    return null
  }
}
