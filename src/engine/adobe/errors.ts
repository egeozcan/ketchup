/**
 * Thrown for a file of Photoshop's (or a part of one) that can't be read: of
 * a kind or version its reader doesn't know, a truncated or inconsistent
 * record, or one past the size limits. Of brush files the message is meant to
 * be shown to the user. Anything else escaping a parser would be a bug in it,
 * which the fuzz tests look for.
 */
export class AdobeParseError extends Error {
  constructor(message: string, /** The whole file is past a limit: reading it stops rather than skipping one record. */ readonly fatal = false) {
    super(message);
    this.name = 'AdobeParseError';
  }
}

/** Limits that keep the descriptors of a hostile or damaged file from using unbounded memory or time. */
export const DESCRIPTOR_LIMITS = {
  /** How deep descriptors may nest. */
  maxDescriptorDepth: 24,
  /** Descriptor values (of every kind) read with one budget. */
  maxDescriptorNodes: 400_000,
  /** Longest text value in a descriptor (UTF-16 units). */
  maxStringLength: 4096,
} as const;
