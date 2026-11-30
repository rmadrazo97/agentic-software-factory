#!/usr/bin/env node
import { main } from './program.js';
import { realDeps } from './real-deps.js';

process.exitCode = await main(process.argv.slice(2), realDeps());
