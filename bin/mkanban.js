#!/usr/bin/env node
import {main} from '../cli/index.js'

main().catch(error => {
  process.stderr.write((error.code ? error.code + ': ' : '') + error.message + '\n')
  process.exitCode = error.status === 409 ? 3 : 1
})
