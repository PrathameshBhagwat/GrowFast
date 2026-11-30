import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LocalStorageProvider } from './local-storage.provider';

describe('LocalStorageProvider', () => {
  let provider: LocalStorageProvider;
  let originalCwd: string;
  let tempRoot: string;

  beforeEach(async () => {
    originalCwd = process.cwd();
    tempRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'growfast-local-storage-'));
    process.chdir(tempRoot);
    provider = new LocalStorageProvider();
    await provider.onModuleInit();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    process.chdir(originalCwd);
    await fs.promises.rm(tempRoot, { recursive: true, force: true });
  });

  it('stores, resolves local proxy URLs, and deletes an existing file', async () => {
    const key = 'stores/store-1/orders/ord-1/proof.jpg';
    const storedRef = await provider.store(key, Buffer.from('jpeg-data'), 'image/jpeg');

    expect(storedRef).toBe(`uploads/photos/${key}`);
    expect(provider.resolveObjectKey(storedRef)).toBe(`uploads/photos/${key}`);

    const signedProxyUrl = await provider.getAccessUrl(storedRef);
    expect(provider.resolveObjectKey(signedProxyUrl)).toBe(`uploads/photos/${key}`);

    const fullFilePath = path.join(tempRoot, storedRef);
    expect(fs.existsSync(fullFilePath)).toBe(true);

    await provider.delete(storedRef);
    expect(fs.existsSync(fullFilePath)).toBe(false);
  });

  it('treats missing local files (ENOENT) idempotently without throwing', async () => {
    await expect(
      provider.delete('uploads/photos/stores/store-1/orders/ord-1/missing.jpg'),
    ).resolves.not.toThrow();
  });

  it('propagates real filesystem deletion errors (EACCES/EPERM)', async () => {
    const unlinkSpy = jest
      .spyOn(fs.promises, 'unlink')
      .mockRejectedValue(Object.assign(new Error('Permission denied'), { code: 'EACCES' }));

    await expect(
      provider.delete('uploads/photos/stores/store-1/orders/ord-1/locked.jpg'),
    ).rejects.toThrow('Permission denied');
    expect(unlinkSpy).toHaveBeenCalledTimes(1);
  });

  it('ignores external public URLs and path-traversal attempts safely', async () => {
    const unlinkSpy = jest.spyOn(fs.promises, 'unlink');

    expect(
      provider.resolveObjectKey('https://pub-r2.growfast.test/proofs/scenario_b_proof.jpg'),
    ).toBeNull();
    expect(provider.resolveObjectKey('uploads/photos/../../etc/passwd')).toBeNull();
    expect(provider.resolveObjectKey('/api/photos/local/../../etc/passwd?sig=1')).toBeNull();

    await expect(
      provider.delete('https://pub-r2.growfast.test/proofs/scenario_b_proof.jpg'),
    ).resolves.not.toThrow();
    await expect(provider.delete('uploads/photos/../../etc/passwd')).resolves.not.toThrow();
    expect(unlinkSpy).not.toHaveBeenCalled();
  });
});
