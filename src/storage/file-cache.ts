/** Files up to a total size; what was not read for the longest time goes first (`node-service-kit/storage`). */
export class FileCache {
  /** `directory` belongs to this cache alone; one process uses it at a time. */
  public constructor(
    protected readonly directory: string,
    protected readonly maxBytes: number,
  ) {}

  /** The file stored under the key, if it is there. */
  public get(_key: string): Promise<Buffer | undefined> {
    void _key;
    return Promise.reject(new Error('not implemented'));
  }

  /** Stores a file, whole or not at all; one larger than the whole cache is not kept. */
  public put(_key: string, _bytes: Buffer): Promise<void> {
    void [_key, _bytes];
    return Promise.reject(new Error('not implemented'));
  }
}
