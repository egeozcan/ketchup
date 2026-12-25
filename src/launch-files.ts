import type { DrawingApp } from './components/drawing-app.ts';

/** Chromium's queue of what the installed app was opened with (the manifest's `file_handlers`); TypeScript doesn't know it yet. */
interface LaunchQueue {
  setConsumer(consumer: (launch: { files?: readonly { getFile(): Promise<File> }[] }) => void): void;
}

/**
 * Opens what is double-clicked in the system's file manager. The queue holds
 * on to what comes before anyone listens, and the app until it can open it.
 */
export function openLaunchedFiles(app: Pick<DrawingApp, 'openFiles'> | null, queue = (window as { launchQueue?: LaunchQueue }).launchQueue) {
  // An app that is only started has no files.
  queue?.setConsumer(({ files }) => {
    if (files?.length) void app?.openFiles(files);
  });
}
