import { useEffect, useState } from 'react'
import type { UpdateStatus } from '../../../shared/types'

/** Where Lyra's own update stands, kept current from main. Null until main has answered. */
export function useUpdateStatus(): UpdateStatus | null {
  const [status, setStatus] = useState<UpdateStatus | null>(null)
  useEffect(() => window.api.onUpdateStatus(setStatus), [])
  return status
}
