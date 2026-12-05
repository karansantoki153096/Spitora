import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';

const fileLocks = new Map<string, Promise<unknown>>();

export class CorruptDataError extends Error {
  readonly statusCode = 500;
  readonly filePath: string;
  readonly backupPath: string;

  constructor(filePath: string, backupPath: string, reason: string) {
    super(
      `Data file "${path.basename(filePath)}" is corrupted (${reason}). A backup was saved to "${path.basename(backupPath)}".`
    );
    this.name = 'CorruptDataError';
    this.filePath = filePath;
    this.backupPath = backupPath;
  }
}

export async function withFileLock<T>(
  lockKey: string,
  task: () => Promise<T> | T
): Promise<T> {
  const prev = fileLocks.get(lockKey) ?? Promise.resolve();
  const run = prev.then(
    () => task(),
    () => task()
  );
  const tracked = run.then(
    () => undefined,
    () => undefined
  );
  fileLocks.set(lockKey, tracked);
  tracked.finally(() => {
    if (fileLocks.get(lockKey) === tracked) {
      fileLocks.delete(lockKey);
    }
  });
  return run;
}

export function ensureDir(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

export async function ensureDirAsync(dirPath: string): Promise<void> {
  await fsp.mkdir(dirPath, { recursive: true });
}

export function backupCorruptFile(filePath: string): string {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = `${filePath}.corrupt-${timestamp}`;
  try {
    if (fs.existsSync(filePath)) {
      fs.copyFileSync(filePath, backupPath);
    }
  } catch (copyErr) {
    console.error(`Failed to back up corrupt file ${filePath}:`, copyErr);
  }
  return backupPath;
}

export async function backupCorruptFileAsync(filePath: string): Promise<string> {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = `${filePath}.corrupt-${timestamp}`;
  try {
    await fsp.copyFile(filePath, backupPath);
  } catch (copyErr) {
    console.error(`Failed to back up corrupt file ${filePath}:`, copyErr);
  }
  return backupPath;
}

export function readJsonFileOrThrow<T>(
  filePath: string,
  validator: (parsed: unknown) => parsed is T,
  expectedShapeLabel: string
): T | null {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, 'utf-8');
  } catch (err) {
    const backupPath = backupCorruptFile(filePath);
    throw new CorruptDataError(
      filePath,
      backupPath,
      err instanceof Error ? err.message : 'unreadable file'
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const backupPath = backupCorruptFile(filePath);
    throw new CorruptDataError(
      filePath,
      backupPath,
      err instanceof Error ? err.message : 'invalid JSON'
    );
  }

  if (!validator(parsed)) {
    const backupPath = backupCorruptFile(filePath);
    throw new CorruptDataError(
      filePath,
      backupPath,
      `expected ${expectedShapeLabel}`
    );
  }

  return parsed;
}

export async function readJsonFileOrThrowAsync<T>(
  filePath: string,
  validator: (parsed: unknown) => parsed is T,
  expectedShapeLabel: string
): Promise<T | null> {
  let raw: string;
  try {
    raw = await fsp.readFile(filePath, 'utf-8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return null;
    }
    const backupPath = await backupCorruptFileAsync(filePath);
    throw new CorruptDataError(
      filePath,
      backupPath,
      err instanceof Error ? err.message : 'unreadable file'
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const backupPath = await backupCorruptFileAsync(filePath);
    throw new CorruptDataError(
      filePath,
      backupPath,
      err instanceof Error ? err.message : 'invalid JSON'
    );
  }

  if (!validator(parsed)) {
    const backupPath = await backupCorruptFileAsync(filePath);
    throw new CorruptDataError(
      filePath,
      backupPath,
      `expected ${expectedShapeLabel}`
    );
  }

  return parsed;
}

export function writeFileAtomic(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  ensureDir(dir);
  const tempPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random()
    .toString(36)
    .slice(2, 8)}`;
  fs.writeFileSync(tempPath, content, 'utf-8');
  fs.renameSync(tempPath, filePath);
}

export async function writeFileAtomicAsync(
  filePath: string,
  content: string
): Promise<void> {
  const dir = path.dirname(filePath);
  await ensureDirAsync(dir);
  const tempPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random()
    .toString(36)
    .slice(2, 8)}`;
  await fsp.writeFile(tempPath, content, 'utf-8');
  await fsp.rename(tempPath, filePath);
}

export function writeJsonAtomic(filePath: string, data: unknown): void {
  writeFileAtomic(filePath, JSON.stringify(data, null, 2));
}

export async function writeJsonAtomicAsync(
  filePath: string,
  data: unknown
): Promise<void> {
  await writeFileAtomicAsync(filePath, JSON.stringify(data, null, 2));
}

