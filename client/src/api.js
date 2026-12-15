import { createContext, useContext } from 'react'
import { QueryClient, useQuery, useMutation } from '@tanstack/react-query'

export const client = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true, refetchInterval: 5000 } },
})
export const Session = createContext(null)
export const useSession = () => useContext(Session)
export async function request(path, method = 'GET', body, token, signal) {
  let response
  try {
    response = await fetch('/api' + path, {
      method,
      signal,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch (e) {
    if (e.name === 'AbortError') throw e
    throw Error('Cannot reach APIWatch. Check your connection and try again.')
  }
  if (response.status === 401 && token)
    window.dispatchEvent(new CustomEvent('session-expired', { detail: token }))
  const payload = await response.json().catch(() => null)
  if (!response.ok || !payload)
    throw Error(payload?.error?.message || 'The API server is unavailable. Try again shortly.')
  return payload.data
}
export function useRead(path, opts = {}) {
  const { token, user } = useSession()
  return useQuery({
    queryKey: [user.id, path],
    queryFn: ({ signal }) => request(path, 'GET', null, token, signal),
    ...opts,
  })
}
export function useWrite() {
  const { token, user } = useSession()
  return useMutation({
    mutationFn: ({ path, method = 'POST', body }) => request(path, method, body, token),
    onSuccess: (_, action) => invalidateAfterWrite(user.id, action),
  })
}
export function invalidateAfterWrite(userId, action) {
  // Skip the removed monitor while the detail page is still mounted.
  const removedId = action.method === 'DELETE' ? action.path.split('/')[2] : null
  if (removedId) {
    client.removeQueries({
      type: 'inactive',
      queryKey: [userId],
      predicate: (q) => q.queryKey[1].includes(removedId),
    })
  }
  return client.invalidateQueries({
    queryKey: [userId],
    predicate: (q) => !removedId || !q.queryKey[1].includes(removedId),
  })
}
