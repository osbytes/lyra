import type { UpdateMode } from '../../../shared/settings'
import type { UpdateStatus } from '../../../shared/types'
import { useUpdateStatus } from '../hooks/useUpdateStatus'
import { ipcErrorMessage } from '../lib/ipcError'
import { notify } from '../lib/toast'
import { Select } from './Controls'
import { Row, Section, type SectionProps } from './SettingsParts'
import { Button } from './ui/button'

const UPDATE_MODES: readonly { value: UpdateMode; label: string }[] = [
  { value: 'auto', label: 'Automatically' },
  { value: 'notify', label: 'Ask first' },
  { value: 'off', label: 'Only when I check' }
]

function modeHint(mode: UpdateMode): string {
  switch (mode) {
    case 'auto':
      return 'New versions download in the background and install the next time Lyra restarts.'
    case 'notify':
      return 'Lyra looks for new versions and asks before downloading one.'
    case 'off':
      return 'Lyra never looks for new versions on its own.'
  }
}

function statusText(status: UpdateStatus | null): string {
  if (!status) return 'Reading the update status…'
  switch (status.state) {
    case 'unavailable':
      return 'This build doesn’t update itself'
    case 'idle':
      return 'Not checked since Lyra started'
    case 'checking':
      return 'Checking for updates…'
    case 'latest':
      return 'Lyra is up to date'
    case 'available':
      return `Version ${status.version} is available`
    case 'downloading':
      return `Downloading the update · ${String(status.percent)}%`
    case 'ready':
      return `Version ${status.version} is ready`
    case 'error':
      return status.message
  }
}

type Action = { label: string; run: () => Promise<void> } | null

/** The one thing worth doing from where the update stands, if anything. */
function action(status: UpdateStatus | null): Action {
  if (!status) return null
  switch (status.state) {
    case 'unavailable':
    case 'checking':
    case 'downloading':
      return null
    case 'idle':
    case 'latest':
      return { label: 'Check now', run: () => window.api.checkForUpdates() }
    case 'error':
      return { label: 'Retry', run: () => window.api.checkForUpdates() }
    case 'available':
      return { label: 'Download', run: () => window.api.startUpdate() }
    case 'ready':
      return { label: 'Restart to update', run: () => window.api.installUpdate() }
  }
}

/** Settings → About → Updates: how Lyra keeps itself current, and where that stands now. */
export function UpdatesSection({ settings, update }: SectionProps) {
  const status = useUpdateStatus()
  const next = action(status)
  return (
    <Section title="Updates">
      <Row label="Install updates" hint={modeHint(settings.updates)}>
        <Select
          label="Install updates"
          value={settings.updates}
          options={UPDATE_MODES}
          onChange={(updates) => void update({ updates })}
        />
      </Row>
      <Row label={statusText(status)} hint="From Lyra’s releases on GitHub.">
        {next ? (
          <Button
            type="button"
            onClick={() => {
              next.run().catch((error: unknown) => {
                notify(ipcErrorMessage(error, 'Couldn’t check for updates.'))
              })
            }}
          >
            {next.label}
          </Button>
        ) : null}
        {/* Announces each step, not every percent of a download. */}
        <span className="visually-hidden" role={status?.state === 'error' ? 'alert' : 'status'}>
          {status?.state === 'downloading' ? 'Downloading the update' : statusText(status)}
        </span>
      </Row>
    </Section>
  )
}
