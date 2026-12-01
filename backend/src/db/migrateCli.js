import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { runMigrations } from './migrate.js';

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
const db = new DatabaseSync(config.dbPath);
db.exec('PRAGMA foreign_keys = ON;');
const applied = runMigrations(db);
console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date');
db.close();
