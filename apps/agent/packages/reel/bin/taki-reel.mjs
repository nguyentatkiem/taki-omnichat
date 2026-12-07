#!/usr/bin/env node
// Lệnh taki-reel (Edit video AI · chế độ Repo GitHub / tool AI). Chạy mã TypeScript của gói bằng tsx — không cần build.
import { register } from 'tsx/esm/api';
register();
await import('../src/cli.ts');
