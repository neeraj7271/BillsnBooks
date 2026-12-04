import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { FileGetResult, FilePutResult, FileStorageDriver } from './storage-driver.interface';
import { LocalDiskDriver } from './local-disk.driver';
import { S3Driver } from './s3.driver';
import { AzureBlobDriver } from './azure-blob.driver';

/**
 * STORAGE_PROVIDER = local | s3 | azure. When unset: s3 if S3 settings are
 * present (the previous behaviour), otherwise local disk.
 */
export function selectedStorageProvider(): 'local' | 's3' | 'azure' {
  const explicit = (process.env.STORAGE_PROVIDER || '').toLowerCase();
  if (explicit === 'local' || explicit === 's3' || explicit === 'azure') return explicit;
  if (explicit) throw new Error(`Unknown STORAGE_PROVIDER '${process.env.STORAGE_PROVIDER}' (use local, s3 or azure).`);
  const hasS3Config = Boolean(
    process.env.S3_ENDPOINT || (process.env.S3_BUCKET && process.env.S3_ACCESS_KEY && process.env.S3_SECRET_KEY),
  );
  return hasS3Config ? 's3' : 'local';
}

@Injectable()
export class FileStorageService implements FileStorageDriver, OnModuleInit {
  private readonly logger = new Logger(FileStorageService.name);
  private readonly driver: FileStorageDriver;

  constructor() {
    const provider = selectedStorageProvider();
    this.driver = provider === 's3' ? new S3Driver() : provider === 'azure' ? new AzureBlobDriver() : new LocalDiskDriver();
  }

  get driverName(): 's3' | 'azure' | 'local' {
    return this.driver.driverName;
  }

  onModuleInit() {
    this.logger.log(
      `FileStorageService initialized with driver=${this.driver.driverName}` +
        (this.driver.driverName === 's3'
          ? ` (bucket=${process.env.S3_BUCKET || 'documents'}, endpoint=${process.env.S3_ENDPOINT || 'aws'})`
          : this.driver.driverName === 'azure'
            ? ` (container=${process.env.AZURE_STORAGE_CONTAINER || 'documents'})`
            : ` (dir=${process.env.LOCAL_STORAGE_DIR || './storage'})`),
    );
    if (this.driver.driverName === 'local' && process.env.NODE_ENV === 'production') {
      this.logger.warn(
        'Files are being stored on this server\'s local disk in production. They are not encrypted at rest, not shared ' +
          'between servers and lost if the server is replaced. Set STORAGE_PROVIDER=s3 or azure.',
      );
    }
  }

  put(key: string, body: Buffer, contentType: string, meta?: Record<string, string>): Promise<FilePutResult> {
    return this.driver.put(key, body, contentType, meta);
  }

  get(key: string): Promise<FileGetResult> {
    return this.driver.get(key);
  }

  getSignedUrl(key: string, expiresInSec = 300): Promise<string> {
    return this.driver.getSignedUrl(key, expiresInSec);
  }

  delete(key: string): Promise<void> {
    return this.driver.delete(key);
  }

  move(fromKey: string, toKey: string): Promise<void> {
    return this.driver.move(fromKey, toKey);
  }

  exists(key: string): Promise<boolean> {
    return this.driver.exists(key);
  }
}
