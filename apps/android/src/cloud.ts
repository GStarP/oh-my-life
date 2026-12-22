import { Preferences } from '@capacitor/preferences'
import { createCloudStorage, EMPTY_CLOUD, parseCloud, sameSource, type CloudConfig } from 'ui'

export { EMPTY_CLOUD, parseCloud, sameSource, type CloudConfig }

const storage = createCloudStorage({
  get: async key => (await Preferences.get({ key })).value,
  set: (key, value) => Preferences.set({ key, value }),
})

export const { loadCloudConfig, saveCloudConfig, loadCloudDraft, saveCloudDraft } = storage
