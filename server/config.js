import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const demo = process.argv.includes('--demo') || process.env.ERP_MODE === 'demo';
const mode = demo ? 'demo' : 'live';
const dataDir = path.resolve(root, process.env.DATA_DIR || 'data', mode);

// Demo and live never share a database, upload folder or backup folder.
export const config = {
  mode, demo, dataDir,
  port: Number(process.env.PORT || (demo ? 4100 : 4000)),
  host: process.env.HOST || '127.0.0.1',
  databaseUrl: (demo ? process.env.DEMO_DATABASE_URL : process.env.DATABASE_URL) || '',
  databaseSsl: process.env.DATABASE_SSL === 'true',
  dbDir: process.env.ERP_DB_DIR || path.join(dataDir, 'db'),
  uploadsDir: path.join(dataDir, 'uploads'),
  backupsDir: path.join(process.env.BACKUP_DIR ? path.resolve(process.env.BACKUP_DIR, mode) : path.join(dataDir, 'backups')),
  // A second copy on another disk or a synced folder. Demo data is never copied there.
  backupCopyDir: !demo && process.env.BACKUP_COPY_DIR ? path.resolve(process.env.BACKUP_COPY_DIR) : '',
  backupKeep: Number(process.env.BACKUP_KEEP || 30),
  // Backups share unchanged documents instead of copying them. Needs both folders on one disk.
  backupLink: process.env.BACKUP_LINK === 'true',
  transferToken: (process.env.TRANSFER_TOKEN || '').length >= 32 ? process.env.TRANSFER_TOKEN : '',
  setupCode: process.env.SETUP_CODE || '',
  secureCookies: process.env.SECURE_COOKIES === 'true',
  trustProxy: process.env.TRUST_PROXY === 'true',
  clientIpHeader: (process.env.CLIENT_IP_HEADER || '').toLowerCase(),
  appUrl: process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || '',
  smtp: process.env.SMTP_HOST ? {
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
  } : null,
};
