/**
 * Server-side audit log — append-only JSONL with size-based rotation.
 *
 * Stores governance events (mutations, RBAC denials, login attempts) on the
 * server so they survive client-side localStorage clears and remain
 * independent of client-side state. It is not a tamper-proof central ledger. The format is line-delimited JSON, friendly to grep /
 * awk and to downstream pipelines that tail the file.
 *
 * Rotation is triggered when the active file exceeds {@link MAX_FILE_BYTES};
 * older archives keep their original date in the filename and are evicted
 * past {@link MAX_RETAINED_FILES}.
 */

import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';

export type AuditSeverity = 'info' | 'warning' | 'error';

export interface AuditEventInput {
  actor?: string;
  actor_level?: number;
  entity_type: 'worker' | 'team' | 'manager' | 'human' | 'system';
  entity_name: string;
  action: string;
  details?: string;
  severity?: AuditSeverity;
  source_ip?: string;
}

export interface AuditEventRecord extends AuditEventInput {
  id: string;
  timestamp: number;
  severity: AuditSeverity;
}

export interface AuditQuery {
  from?: number;
  to?: number;
  entityType?: AuditEventInput['entity_type'];
  /** Restrict to events performed by this actor (case-sensitive exact match). */
  actor?: string;
  limit?: number;
}

const DEFAULT_LOG_PATH = path.resolve(process.cwd(), 'logs', 'audit.log.jsonl');
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_RETAINED_FILES = 30;
const DEFAULT_QUERY_LIMIT = 100;
const MAX_QUERY_LIMIT = 1000;

// One writer per log path in the standalone process. Cross-process log sharing
// is unsupported; send each instance's local log to a central audit sink.
const auditGlobal = globalThis as typeof globalThis & {
  __agentteamsAuditQueues?: Map<string, Promise<unknown>>;
};
const writeQueues = auditGlobal.__agentteamsAuditQueues ??= new Map();
function serialize<T>(filePath: string, operation: () => Promise<T>): Promise<T> {
  const previous = writeQueues.get(filePath) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(operation);
  writeQueues.set(filePath, next);
  void next.finally(() => {
    if (writeQueues.get(filePath) === next) writeQueues.delete(filePath);
  }).catch(() => undefined);
  return next;
}

let counter = 0;
function generateId(timestamp: number): string {
  counter = (counter + 1) & 0xffff;
  const rand = Math.floor(Math.random() * 0xffffffff).toString(36);
  return `audit-${timestamp.toString(36)}-${counter.toString(36)}-${rand}`;
}

function resolveLogPath(): string {
  const override = process.env.AGENTTEAMS_AUDIT_LOG_PATH;
  return override && override.length > 0 ? path.resolve(override) : DEFAULT_LOG_PATH;
}

async function ensureDir(filePath: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
}

async function shouldRotate(filePath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath);
    return stat.size >= MAX_FILE_BYTES;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw err;
  }
}

let archiveSequence = 0;
function archiveName(activePath: string): string {
  const timestamp = new Date().toISOString().replace(/:/g, '-');
  const ext = path.extname(activePath);
  const base = activePath.slice(0, -ext.length);
  return `${base}.${timestamp}.${String(++archiveSequence).padStart(10, '0')}.${randomUUID()}${ext}`;
}

async function rotate(filePath: string): Promise<void> {
  if (!(await shouldRotate(filePath))) return;
  // An exclusive hard link cannot replace an existing archive. The write queue
  // serializes rotation with both append and list operations in this process.
  // If unlink fails, remove only our just-created link and report the failure.
  const target = archiveName(filePath);
  await fs.link(filePath, target);
  try {
    await fs.unlink(filePath);
  } catch (error) {
    await fs.unlink(target).catch(() => undefined);
    throw error;
  }
  await pruneArchives(filePath);
}

async function pruneArchives(activePath: string): Promise<void> {
  const dir = path.dirname(activePath);
  const base = path.basename(activePath);
  const ext = path.extname(base);
  const stem = base.slice(0, -ext.length);
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return;
  }
  const archives = entries
    .filter((name) => name.startsWith(`${stem}.`) && name.endsWith(ext) && name !== base)
    .sort();
  if (archives.length <= MAX_RETAINED_FILES) return;
  const toDelete = archives.slice(0, archives.length - MAX_RETAINED_FILES);
  await Promise.all(toDelete.map((name) => fs.unlink(path.join(dir, name)).catch(() => undefined)));
}

/** Serialized append/rotation; exposed for tests. */
export async function appendRawLine(filePath: string, line: string): Promise<void> {
  return serialize(filePath, async () => {
    await ensureDir(filePath);
    await rotate(filePath);
    await fs.appendFile(filePath, line, { encoding: 'utf8', mode: 0o600 });
  });
}

/**
 * Append an audit event. Always safe to call from request handlers; failures
 * are swallowed and logged so an audit write never breaks the upstream
 * mutation flow.
 */
export async function appendAuditEvent(input: AuditEventInput): Promise<AuditEventRecord | undefined> {
  const record: AuditEventRecord = {
    ...input,
    id: generateId(Date.now()),
    timestamp: Date.now(),
    severity: input.severity ?? 'info',
  };
  const line = JSON.stringify(record) + '\n';
  const target = resolveLogPath();
  try {
    await appendRawLine(target, line);
    return record;
  } catch (err) {
    // Keep the undefined return contract (explicit writes return HTTP 500,
    // already-completed upstream mutations must not be retried). Log failure
    // even in production, without leaking event details or file paths.
    const code = (err as NodeJS.ErrnoException).code ?? 'UNKNOWN';
    console.error('[audit-log] write failed; audit record not persisted', { id: record.id, code });
    return undefined;
  }
}

function parseLine(line: string): AuditEventRecord | null {
  if (!line.trim()) return null;
  try {
    const value = JSON.parse(line) as AuditEventRecord;
    if (typeof value.timestamp !== 'number' || typeof value.id !== 'string') return null;
    return value;
  } catch {
    return null;
  }
}

/**
 * List audit events newest-first. Reads the active file plus any
 * retained legacy and uniquely named archives; keeps
 * memory bounded by `query.limit`.
 */
export async function listAuditEvents(query: AuditQuery = {}): Promise<AuditEventRecord[]> {
  const target = resolveLogPath();
  return serialize(target, () => readAuditEvents(target, query));
}

async function readAuditEvents(target: string, query: AuditQuery): Promise<AuditEventRecord[]> {
  const limit = Math.min(Math.max(query.limit ?? DEFAULT_QUERY_LIMIT, 1), MAX_QUERY_LIMIT);
  const from = query.from ?? 0;
  const to = query.to ?? Number.MAX_SAFE_INTEGER;

  const files = await candidateFiles(target);
  const collected: AuditEventRecord[] = [];

  for (const file of files) {
    try {
      const content = await fs.readFile(file, 'utf8');
      const lines = content.split('\n');
      // Files are appended newest-last; iterate backwards and filter each event.
      for (let i = lines.length - 1; i >= 0; i--) {
        const record = parseLine(lines[i]);
        if (!record) continue;
          if (record.timestamp < from) continue;
          if (record.timestamp > to) continue;
          if (query.entityType && record.entity_type !== query.entityType) continue;
          if (query.actor && record.actor !== query.actor) continue;
          collected.push(record);
        if (collected.length >= limit) return collected;
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw err;
    }
  }
  return collected;
}

async function candidateFiles(activePath: string): Promise<string[]> {
  const dir = path.dirname(activePath);
  const base = path.basename(activePath);
  const ext = path.extname(base);
  const stem = base.slice(0, -ext.length);
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return [activePath];
  }
  const archives = entries.filter((name) => name.startsWith(`${stem}.`) && name.endsWith(ext));
  archives.sort();
  // Newest-first across files: the active file holds the newest events,
  // then rotated archives from newest to oldest. Within each file lines are
  // still read back-to-front.
  const ordered = [base, ...archives.filter((n) => n !== base).reverse()];
  // Date in archive names is the rotation time, not the record timestamp.
  // Only filter by individual event timestamps; a historical `to` is not a
  // lower bound and must not hide older archives.
  return ordered.map((name) => path.join(dir, name));
}

/** Test helper: wipe the active log and all rotated archives. */
export async function resetAuditLogForTests(): Promise<void> {
  const target = resolveLogPath();
  try {
    await fs.unlink(target);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  const dir = path.dirname(target);
  const base = path.basename(target);
  const ext = path.extname(base);
  const stem = base.slice(0, -ext.length);
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return;
  }
  await Promise.all(
    entries
      .filter((name) => name.startsWith(`${stem}.`) && name.endsWith(ext))
      .map((name) => fs.unlink(path.join(dir, name)).catch(() => undefined)),
  );
}

/** Test helper: override the log path used by the current process. */
export function setAuditLogPathForTests(filePath: string): void {
  process.env.AGENTTEAMS_AUDIT_LOG_PATH = filePath;
}