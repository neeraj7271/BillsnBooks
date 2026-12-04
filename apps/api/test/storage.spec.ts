import { selectedStorageProvider } from '../src/modules/storage/file-storage.service';
import { formatBytes } from '../src/modules/billing/entitlement.service';
import { vaultTrashDays } from '../src/modules/practice/document-vault.service';
import { SettingsService } from '../src/modules/settings/settings.service';

describe('selectedStorageProvider', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });
  const clear = () => {
    for (const k of ['STORAGE_PROVIDER', 'S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY', 'S3_SECRET_KEY']) delete process.env[k];
  };

  it('explicit choice wins', () => {
    clear();
    process.env.S3_ENDPOINT = 'http://minio:9000';
    process.env.STORAGE_PROVIDER = 'azure';
    expect(selectedStorageProvider()).toBe('azure');
    process.env.STORAGE_PROVIDER = 'LOCAL';
    expect(selectedStorageProvider()).toBe('local');
  });
  it('unset: s3 when S3 settings exist (previous behaviour), else local', () => {
    clear();
    expect(selectedStorageProvider()).toBe('local');
    process.env.S3_BUCKET = 'b';
    process.env.S3_ACCESS_KEY = 'k';
    process.env.S3_SECRET_KEY = 's';
    expect(selectedStorageProvider()).toBe('s3');
  });
  it('rejects unknown providers instead of silently using local disk', () => {
    clear();
    process.env.STORAGE_PROVIDER = 'gcs';
    expect(() => selectedStorageProvider()).toThrow(/Unknown STORAGE_PROVIDER/);
  });
});

describe('formatBytes / vaultTrashDays', () => {
  it('formats sizes', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(80009)).toBe('78 KB');
    expect(formatBytes(5 * 1024 ** 2)).toBe('5.0 MB');
    expect(formatBytes(10 * 1024 ** 3)).toBe('10 GB');
  });
  it('trash retention defaults to 30 days', () => {
    delete process.env.VAULT_TRASH_DAYS;
    expect(vaultTrashDays()).toBe(30);
    process.env.VAULT_TRASH_DAYS = '7';
    expect(vaultTrashDays()).toBe(7);
    process.env.VAULT_TRASH_DAYS = 'abc';
    expect(vaultTrashDays()).toBe(30);
    delete process.env.VAULT_TRASH_DAYS;
  });
});

describe('SettingsService.getBrandingAsset key check', () => {
  const companyId = '11111111-2222-4333-8444-555555555555';
  const storage = { get: jest.fn().mockResolvedValue({ body: Buffer.from('x'), contentType: 'image/png' }) };
  const svc = Object.create(SettingsService.prototype) as SettingsService;
  (svc as any).storage = storage;

  it('serves a normal logo key', async () => {
    await expect(svc.getBrandingAsset(companyId, `branding/${companyId}/invoice.logo_url-9f1c.png`)).resolves.toBeDefined();
  });
  it.each([
    [`branding/${companyId}/../../tenant/t/clients/c/vault/secret.pdf`],
    [`branding/${companyId}/sub/dir.png`],
    [`branding/${companyId}/..`],
    [`branding/other-company/logo.png`],
    [`tenant/x/clients/y/vault/z.pdf`],
    [''],
  ])('refuses %s', async (key) => {
    storage.get.mockClear();
    await expect(svc.getBrandingAsset(companyId, key)).rejects.toThrow('Invalid branding asset key');
    expect(storage.get).not.toHaveBeenCalled();
  });
});
