import { setDisplayMask } from '@hermes/ink'
import { maskAnsi, maskDisplay } from '@hermes/shared/streamer-mode'

import { $uiState } from './uiStore.js'

const STREAMER_MASK = { ansi: maskAnsi, text: maskDisplay } as const

/** Keep Ink's display mask in step with `display.streamer_mode`; returns the unsubscribe. */
export const bindStreamerMode = (): (() => void) => {
  let applied = false

  return $uiState.subscribe(({ streamerMode }) => {
    if (streamerMode !== applied) {
      applied = streamerMode
      setDisplayMask(streamerMode ? STREAMER_MASK : null)
    }
  })
}
