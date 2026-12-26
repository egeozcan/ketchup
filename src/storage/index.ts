// src/storage/index.ts

// Types (zero runtime)
export type {
  BlobRef,
  ToolSettings,
  SerializedImageData,
  SerializedLayerSnapshot,
  SerializedHistoryEntry,
  SerializedMask,
  SerializedSelectionChange,
  SerializedLayer,
  ProjectMeta,
  ProjectStateRecord,
  ProjectHistoryRecord,
  StampEntry,
  BrushTipMeta,
  UserBrushPreset,
  BrushLibraryStore,
  BlobStore,
  ProjectStore,
  ProjectStateStore,
  ProjectHistoryStore,
  StampStore,
  TimeLapseStore,
  TimeLapseHeader,
  TimeLapseRow,
  RecordHead,
  StepMark,
  FramePlace,
  Palette,
  PaletteColour,
  PaletteStore,
  StorageBackend,
  ProjectServiceOptions,
} from './types.js';

export { createBlobRef } from './types.js';

// Errors (runtime)
export {
  StorageError,
  StorageNotFoundError,
  StorageQuotaError,
  StorageNetworkError,
  StorageConflictError,
  StorageNotSupportedError,
  StorageClosedError,
} from './errors.js';

// Service
export { ProjectService, collectBlobRefsFromEntry } from './project-service.js';

// Context
export { storageBackendContext, projectServiceContext } from './storage-context.js';

// In-memory adapter (embedded hosts, tests)
export { MemoryBackend } from './memory/index.js';

// Default adapter
export { IndexedDBBackend } from './indexeddb/index.js';
export type { IndexedDBBackendOptions } from './indexeddb/index.js';
