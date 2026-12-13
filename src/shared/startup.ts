import type { StartupStatus } from './types';

export const desktopStartup: StartupStatus = {
  mode: 'ordinary', state: 'unsupported', enabled: false, canEnable: false, canDisable: false,
  message: 'Start with Windows is available in the installed app.'
};
