import { Logger, NotFoundException } from '@nestjs/common';
import { BlobSASPermissions, BlobServiceClient, ContainerClient } from '@azure/storage-blob';
import { FileGetResult, FilePutResult, FileStorageDriver } from './storage-driver.interface';

/**
 * Azure Blob Storage. Env:
 *   AZURE_STORAGE_CONNECTION_STRING  from the storage account's "Access keys"
 *   AZURE_STORAGE_CONTAINER          default "documents" (private; created if missing)
 *
 * Azure encrypts all blobs at rest by default (Microsoft-managed keys).
 */
export class AzureBlobDriver implements FileStorageDriver {
  readonly driverName = 'azure' as const;
  private readonly logger = new Logger(AzureBlobDriver.name);
  private readonly container: ContainerClient;
  private containerChecked = false;

  constructor() {
    const conn = process.env.AZURE_STORAGE_CONNECTION_STRING;
    if (!conn) throw new Error('STORAGE_PROVIDER=azure requires AZURE_STORAGE_CONNECTION_STRING.');
    this.container = BlobServiceClient.fromConnectionString(conn).getContainerClient(
      process.env.AZURE_STORAGE_CONTAINER || 'documents',
    );
  }

  private async ensureContainer(): Promise<void> {
    if (this.containerChecked) return;
    // No `access` option: the container stays private.
    await this.container.createIfNotExists();
    this.containerChecked = true;
  }

  async put(key: string, body: Buffer, contentType: string, meta?: Record<string, string>): Promise<FilePutResult> {
    await this.ensureContainer();
    const res = await this.container.getBlockBlobClient(key).uploadData(body, {
      blobHTTPHeaders: { blobContentType: contentType },
      // Azure metadata names must be C# identifiers and values ASCII.
      metadata: meta
        ? Object.fromEntries(
            Object.entries(meta).map(([k, v]) => [k.replace(/[^A-Za-z0-9_]/g, '_'), String(v).replace(/[^\x20-\x7E]/g, '?')]),
          )
        : undefined,
    });
    return { key, size: body.length, etag: (res.etag || '').replace(/"/g, '') };
  }

  async get(key: string): Promise<FileGetResult> {
    try {
      const blob = this.container.getBlobClient(key);
      const [body, props] = await Promise.all([blob.downloadToBuffer(), blob.getProperties()]);
      return { body, contentType: props.contentType || 'application/octet-stream' };
    } catch (err: any) {
      if (err?.statusCode === 404) throw new NotFoundException(`Stored object not found: ${key}`);
      throw err;
    }
  }

  async getSignedUrl(key: string, expiresInSec: number): Promise<string> {
    // Works when the connection string carries an account key (the default for "Access keys").
    return this.container.getBlobClient(key).generateSasUrl({
      permissions: BlobSASPermissions.parse('r'),
      expiresOn: new Date(Date.now() + expiresInSec * 1000),
    });
  }

  async delete(key: string): Promise<void> {
    await this.container.getBlobClient(key).deleteIfExists();
  }

  /** Copy then delete. Vault files are at most 25 MB, so a download/upload copy is simple and needs no SAS. */
  async move(fromKey: string, toKey: string): Promise<void> {
    const src = this.container.getBlobClient(fromKey);
    let body: Buffer;
    let contentType: string | undefined;
    try {
      [body, { contentType }] = await Promise.all([src.downloadToBuffer(), src.getProperties()]);
    } catch (err: any) {
      if (err?.statusCode === 404) {
        this.logger.warn(`Source blob missing during move: ${fromKey}`);
        return;
      }
      throw err;
    }
    await this.container.getBlockBlobClient(toKey).uploadData(body, {
      blobHTTPHeaders: { blobContentType: contentType || 'application/octet-stream' },
    });
    await src.deleteIfExists();
  }

  async exists(key: string): Promise<boolean> {
    return this.container.getBlobClient(key).exists();
  }
}
