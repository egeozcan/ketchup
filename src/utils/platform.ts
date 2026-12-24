/** Whether shortcuts are Cmd's rather than Ctrl's, whose click there is the right button's. */
export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** What a shortcut starts with, before its letter. */
export const MOD_KEY = IS_MAC ? '\u2318' : 'Ctrl+';
