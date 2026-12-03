import { describe, expect, test } from 'claude-code/testing'

import type { Database } from '../types'
import {
  ANALYZE_AFTER,
  DONE_MS,
  OOPS_MS,
  STICKY_MS,
  TAIL_CHARS,
  WAIT_DELAY_MS,
  ASK_CHARS,
  RATIONALE_CHARS,
  UPDATE_CHARS,
  activityFor,
  appendThought,
  badgesOf,
  baseName,
  bubbleLines,
  classifyCall,
  classifyPartial,
  clip,
  columnsOf,
  commandForAsk,
  commandsOf,
  databaseInCode,
  endOf,
  estimatePrompt,
  isJobOver,
  isSameShown,
  isUrgent,
  jobStarted,
  jobStopped,
  languageOfPath,
  looksLikeSql,
  nextChange,
  noteOf,
  partialField,
  programOf,
  readEstimate,
  stepUpdate,
} from './activity'
import type { Facts, Work } from './activity'

/** A call's activity, sentence and badges, as one row of a table. */
const seen = (call: Record<string, unknown> & { tool: string }, scripts?: ReadonlyMap<string, Database>): [string, string, string] => {
  const work = classifyCall(call, scripts)

  return [work.activity, work.label, badgesOf(work).join('+')]
}

const bash = (command: string, scripts?: ReadonlyMap<string, Database>) => seen({ tool: 'Bash', command }, scripts)

const IDLE: Facts = { busy: false, streak: 0, hasResult: false, helpers: 0 }
const BUSY: Facts = { ...IDLE, busy: true }

const work = (call: Record<string, unknown> & { tool: string }): Work => classifyCall(call)

describe('languages', () => {
  test('a file extension names the language', () => {
    for (const [path, language] of [
      ['report.py', 'python'],
      ['/repo/etl/load.PY', 'python'],
      ['analysis.ipynb', 'python'],
      ['src/app.js', 'javascript'],
      ['src/App.jsx', 'javascript'],
      ['tools/build.mjs', 'javascript'],
      ['src/index.ts', 'typescript'],
      ['src/View.tsx', 'typescript'],
      ['models/orders.sql', 'sql'],
      ['deploy.sh', 'shell'],
      ['C:\\work\\run.bash', 'shell'],
      ['main.go', 'code'],
      ['lib.rs', 'code'],
      ['index.html', 'code'],
    ] as const) {
      expect(languageOfPath(path), path).toBe(language)
    }
    for (const path of ['README.md', 'data.csv', 'config.yaml', 'package.json', 'Makefile', '.gitignore', 'notes', '']) {
      expect(languageOfPath(path), path).toBeUndefined()
    }
  })

  test('the last part of a path, on either slash', () => {
    expect(baseName('/repo/src/main.ts')).toBe('main.ts')
    expect(baseName('C:\\work\\etl\\load.py')).toBe('load.py')
    expect(baseName('dir/')).toBe('dir')
    expect(baseName('plain')).toBe('plain')
  })
})

describe('databases', () => {
  test('a client library names the warehouse', () => {
    for (const [code, database] of [
      ['import snowflake.connector\nconn = snowflake.connector.connect()', 'snowflake'],
      ['from snowflake.snowpark import Session', 'snowflake'],
      ['from snowflake.connector.pandas_tools import write_pandas', 'snowflake'],
      ["const snowflake = require('snowflake-sdk')", 'snowflake'],
      ['import snowflake from "snowflake-sdk"', 'snowflake'],
      ['from google.cloud import bigquery\nclient = bigquery.Client()', 'bigquery'],
      ['import google.cloud.bigquery as bq', 'bigquery'],
      ['from google.cloud import storage, bigquery', 'bigquery'],
      ["import { BigQuery } from '@google-cloud/bigquery'", 'bigquery'],
      // The first one named wins.
      ['from google.cloud import bigquery\nimport snowflake.connector', 'bigquery'],
      ['import snowflake.connector\nfrom google.cloud import bigquery', 'snowflake'],
    ] as const) {
      expect(databaseInCode(code), code).toBe(database)
    }
    for (const code of [
      'import pandas as pd',
      'print("it is snowing; a snowflake fell")',
      'from google.cloud import storage',
      '# TODO: move this to bigquery one day',
      'schema = "snowflake_schema"',
      '',
    ]) {
      expect(databaseInCode(code), code).toBeUndefined()
    }
  })

  test('SQL is told by its statements', () => {
    for (const sql of [
      'SELECT id, total FROM orders WHERE total > 10',
      'select *\nfrom `proj.ds.table`',
      'INSERT INTO t VALUES (1)',
      'update orders set total = 0',
      'DELETE FROM t',
      'create or replace table t as select 1 as x from dual',
      'CREATE TEMPORARY VIEW v AS SELECT 1',
      'MERGE INTO a USING b ON a.id = b.id',
      'COPY INTO t FROM @stage',
      'with recent as (select 1) select * from recent',
    ]) {
      expect(looksLikeSql(sql), sql).toBe(true)
    }
    for (const other of ['ls -la', 'select the best option', 'from here on', 'pytest -k update', '']) {
      expect(looksLikeSql(other), other).toBe(false)
    }
  })
})

describe('a shell line', () => {
  test('it is cut at its operators, with quotes kept whole and here-documents left out', () => {
    expect(commandsOf('cd app && npm test 2>&1 | tail -5')).toEqual(['cd app', 'npm test 2>&1', 'tail -5'])
    expect(commandsOf('git commit -m "fix; a && b | c"')).toEqual(['git commit -m "fix; a && b | c"'])
    expect(commandsOf("echo 'a;b' ; make test;\n")).toEqual(["echo 'a;b'", 'make test'])
    expect(commandsOf('npm test &')).toEqual(['npm test'])
    expect(commandsOf('npm test || true')).toEqual(['npm test', 'true'])
    expect(commandsOf('npm \\\n  test &> out.log')).toEqual(['npm    test &> out.log'])
    expect(commandsOf("python - <<'EOF'\nnode = tree.root\nprint(node)\nEOF\necho done")).toEqual(["python - <<'EOF'", 'echo done'])
    expect(commandsOf('cat <<-END | psql\nselect 1;\nEND')).toEqual(['cat <<-END', 'psql'])
    expect(commandsOf('')).toEqual([])
  })

  test('a command is its program, past assignments, brackets and wrappers', () => {
    expect(programOf('python3 etl/load.py --day 1')).toEqual({ program: 'python3', args: ['etl/load.py', '--day', '1'] })
    expect(programOf('CI=1 FORCE_COLOR=0 npm test').program).toBe('npm')
    expect(programOf('(node build.js)').program).toBe('node')
    expect(programOf('sudo -E /usr/bin/psql -c "select 1"')).toEqual({ program: 'psql', args: ['-c', 'select 1'] })
    expect(programOf('time env PYTHONPATH=. ./venv/bin/pytest -x').program).toBe('pytest')
    expect(programOf('C:\\Python312\\python.exe run.py').program).toBe('python')
    expect(programOf('"$CLAUDE_CODE_EXECPATH" plugin test companion').program).toBe('$claude_code_execpath')
    expect(programOf('FOO=bar')).toEqual({ program: '', args: [] })
    expect(programOf('')).toEqual({ program: '', args: [] })
  })
})

describe('a tool call', () => {
  test('writing and editing a file shows its language', () => {
    for (const [call, expected] of [
      [{ tool: 'Write', file_path: '/repo/report.py', content: 'print(1)' }, ['writing', 'Writing Python: report.py', 'python']],
      [{ tool: 'Edit', file_path: 'src/app.js', old_string: 'a', new_string: 'b' }, ['writing', 'Editing JavaScript: app.js', 'javascript']],
      [{ tool: 'MultiEdit', file_path: 'src/view.tsx', edits: [{ old_string: 'a', new_string: 'b' }] }, ['writing', 'Editing TypeScript: view.tsx', 'typescript']],
      [{ tool: 'Write', file_path: 'models/orders.sql', content: 'select 1' }, ['writing', 'Writing SQL: orders.sql', 'sql']],
      [{ tool: 'Write', file_path: 'deploy.sh', content: 'set -e' }, ['writing', 'Writing a shell script: deploy.sh', 'shell']],
      [{ tool: 'Write', file_path: 'main.go', content: 'package main' }, ['writing', 'Writing code: main.go', 'code']],
      [{ tool: 'NotebookEdit', notebook_path: '/nb/explore.ipynb', new_source: 'df.head()' }, ['writing', 'Editing Python: explore.ipynb', 'python']],
      // Prose and data have no badge.
      [{ tool: 'Write', file_path: 'README.md', content: '# Hi' }, ['writing', 'Writing README.md', '']],
      [{ tool: 'Edit', file_path: 'data/config.yaml', old_string: 'a', new_string: 'b' }, ['writing', 'Editing config.yaml', '']],
      // A call whose input has not arrived yet.
      [{ tool: 'Write' }, ['writing', 'Writing a file', '']],
    ] as const) {
      expect(seen(call), call.tool).toEqual([...expected])
    }
  })

  test('code that imports a warehouse client shows the warehouse beside the language', () => {
    for (const [call, expected] of [
      [
        { tool: 'Write', file_path: 'etl/load.py', content: 'import snowflake.connector\nconn = snowflake.connector.connect()' },
        ['writing', 'Writing Python for Snowflake: load.py', 'python+snowflake'],
      ],
      [
        { tool: 'Edit', file_path: 'etl/report.py', old_string: 'x', new_string: 'from google.cloud import bigquery' },
        ['writing', 'Editing Python for BigQuery: report.py', 'python+bigquery'],
      ],
      [
        { tool: 'MultiEdit', file_path: 'src/warehouse.ts', edits: [{ old_string: 'a', new_string: "import { BigQuery } from '@google-cloud/bigquery'" }] },
        ['writing', 'Editing TypeScript for BigQuery: warehouse.ts', 'typescript+bigquery'],
      ],
      [
        { tool: 'Write', file_path: 'src/sf.js', content: "const sf = require('snowflake-sdk')" },
        ['writing', 'Writing JavaScript for Snowflake: sf.js', 'javascript+snowflake'],
      ],
      // Only code counts: notes that mention a library are notes.
      [{ tool: 'Write', file_path: 'notes.md', content: 'import snowflake.connector' }, ['writing', 'Writing notes.md', '']],
      [{ tool: 'Write', file_path: 'q.sql', content: '-- snowflake.connector' }, ['writing', 'Writing SQL: q.sql', 'sql']],
    ] as const) {
      expect(seen(call), call.file_path).toEqual([...expected])
    }
    expect(work({ tool: 'Write', file_path: 'etl/load.py', content: 'import snowflake.connector' }).script).toBe('load.py')
    expect(work({ tool: 'Write', file_path: 'etl/plain.py', content: 'print(1)' }).script).toBeUndefined()
  })

  test('a command shows the language it runs', () => {
    for (const [command, expected] of [
      ['python etl/load.py --day 1', ['running', 'Running Python: load.py', 'python']],
      ['python3 -m http.server 8000', ['running', 'Running Python: http.server', 'python']],
      ['pytest -x tests/', ['running', 'Running Python: pytest', 'python']],
      ['uv run pytest', ['running', 'Running Python: uv run', 'python']],
      ['cd app && CI=1 npm test 2>&1 | tail -20', ['running', 'Running JavaScript: npm test', 'javascript']],
      ['node scripts/build.mjs', ['running', 'Running JavaScript: build.mjs', 'javascript']],
      ['npx jest --coverage', ['running', 'Running JavaScript: npx jest', 'javascript']],
      ['bun run dev', ['running', 'Running JavaScript: bun run', 'javascript']],
      ['deno test', ['running', 'Running JavaScript: deno test', 'javascript']],
      ['npx tsc --noEmit', ['running', 'Running TypeScript: npx tsc', 'typescript']],
      ['tsx scripts/seed.ts', ['running', 'Running TypeScript: seed.ts', 'typescript']],
      ['bash deploy.sh staging', ['running', 'Running a shell script: deploy.sh', 'shell']],
    ] as const) {
      expect(bash(command), command).toEqual([...expected])
    }
  })

  test('a database client shows the database, with SQL when the command holds a statement', () => {
    for (const [command, expected] of [
      ['snowsql -q "select count(*) from orders"', ['querying', 'Running SQL on Snowflake: snowsql', 'sql+snowflake']],
      ['snowsql -f models/orders.sql', ['querying', 'Running SQL on Snowflake: orders.sql', 'sql+snowflake']],
      ['snowsql -c prod', ['querying', 'Querying Snowflake: snowsql', 'snowflake']],
      ['snow sql -q "SELECT 1 FROM dual"', ['querying', 'Running SQL on Snowflake: snow sql', 'sql+snowflake']],
      ["bq query --use_legacy_sql=false 'SELECT name FROM `ds.t` LIMIT 5'", ['querying', 'Running SQL on BigQuery: bq query', 'sql+bigquery']],
      ['bq ls my_dataset', ['querying', 'Querying BigQuery: bq ls', 'bigquery']],
      ['cat q.sql | bq query', ['querying', 'Querying BigQuery: bq query', 'bigquery']],
      ['uv run bq query "select 1 from t"', ['querying', 'Running SQL on BigQuery: uv run', 'sql+bigquery']],
      ['psql -c "select 1 from t"', ['querying', 'Running SQL on a database: psql', 'sql+database']],
      ['sqlite3 app.db ".tables"', ['querying', 'Querying a database: sqlite3', 'database']],
      ['duckdb -c "select * from \'data.parquet\'"', ['querying', 'Running SQL on a database: duckdb', 'sql+database']],
      ['dbt run --select orders', ['querying', 'Querying a database: dbt run', 'database']],
    ] as const) {
      expect(bash(command), command).toEqual([...expected])
    }
  })

  test('a script that talks to a warehouse is a query, with both badges', () => {
    const scripts = new Map<string, Database>([
      ['load.py', 'snowflake'],
      ['report.mjs', 'bigquery'],
    ])
    expect(bash('python etl/load.py', scripts)).toEqual(['querying', 'Querying Snowflake with Python: load.py', 'python+snowflake'])
    expect(bash('cd etl && uv run python load.py --full', scripts)).toEqual(['querying', 'Querying Snowflake with Python: load.py', 'python+snowflake'])
    expect(bash('node report.mjs', scripts)).toEqual(['querying', 'Querying BigQuery with JavaScript: report.mjs', 'javascript+bigquery'])
    // A script the session did not write is run, and no more is known of it.
    expect(bash('python other.py', scripts)).toEqual(['running', 'Running Python: other.py', 'python'])
    // The code is in the command itself.
    expect(bash('python -c "from google.cloud import bigquery; print(bigquery.Client().project)"')).toEqual([
      'querying',
      'Querying BigQuery with Python: python',
      'python+bigquery',
    ])
    expect(bash("python - <<'EOF'\nimport snowflake.connector\nprint(1)\nEOF")).toEqual(['querying', 'Querying Snowflake with Python: python', 'python+snowflake'])
  })

  test('commands that only name a tool are plain commands', () => {
    for (const [command, label] of [
      ['git status', 'Running a command: git status'],
      ['ls -la', 'Running a command: ls'],
      ['cd app && ls', 'Running a command: ls'],
      ['echo snowsql', 'Running a command: echo'],
      ['grep -r "bq query" docs/', 'Running a command: grep'],
      ['git commit -m "run python load.py against snowflake"', 'Running a command: git commit'],
      ['cat python.txt', 'Running a command: cat'],
      ['which node', 'Running a command: which'],
      ['mkdir -p snowflake/bigquery', 'Running a command: mkdir'],
      ['snow --version', 'Running a command: snow'],
      ['bash -c "ls"', 'Running a command: bash'],
      ["python - <<'EOF'\nnode = 1\nEOF", 'Running Python: python'],
      ['', 'Running a command'],
    ] as const) {
      const [activity, text, badges] = bash(command)
      expect(text, command).toBe(label)
      if (!label.startsWith('Running Python')) expect([activity, badges], command).toEqual(['running', ''])
    }
    expect(seen({ tool: 'Bash' })).toEqual(['running', 'Running a command', ''])
  })

  test('an MCP tool of a warehouse server is a query', () => {
    for (const [call, expected] of [
      [{ tool: 'mcp__snowflake__run_query', sql: 'select 1 from t' }, ['querying', 'Running SQL on Snowflake', 'sql+snowflake']],
      [{ tool: 'mcp__snowflake__list_tables' }, ['querying', 'Querying Snowflake: list tables', 'snowflake']],
      [{ tool: 'mcp__plugin_data_Snowflake-Prod__describe_table', table: 'orders' }, ['querying', 'Querying Snowflake: describe table', 'snowflake']],
      [{ tool: 'mcp__bigquery__execute_sql', query: 'SELECT a FROM `p.d.t`' }, ['querying', 'Running SQL on BigQuery', 'sql+bigquery']],
      [{ tool: 'mcp__google_big_query__list_datasets' }, ['querying', 'Querying BigQuery: list datasets', 'bigquery']],
      [{ tool: 'mcp__warehouse__bigquery_query', query: 'select 1 from t' }, ['querying', 'Running SQL on BigQuery', 'sql+bigquery']],
      [{ tool: 'mcp__postgres__query', sql: 'select 1 from t' }, ['querying', 'Running SQL on a database', 'sql+database']],
      [{ tool: 'mcp__Claude_Browser__navigate', url: 'https://example.com' }, ['browsing', 'Browsing the web', '']],
      [{ tool: 'mcp__github__create_issue', title: 'select a name from the list' }, ['working', 'Using github: create issue', '']],
      [{ tool: 'mcp__filesystem__read_file' }, ['working', 'Using filesystem: read file', '']],
    ] as const) {
      expect(seen(call), call.tool).toEqual([...expected])
    }
  })

  test('the other tools each have a sentence', () => {
    for (const [call, expected] of [
      [{ tool: 'Read', file_path: '/repo/src/main.ts' }, ['reading', 'Reading main.ts']],
      [{ tool: 'Read' }, ['reading', 'Reading a file']],
      [{ tool: 'Grep', pattern: 'secret-token' }, ['searching', 'Searching the project']],
      [{ tool: 'Glob', pattern: '**/*.py' }, ['searching', 'Searching the project']],
      [{ tool: 'WebSearch', query: 'private question' }, ['browsing', 'Searching the web']],
      [{ tool: 'WebFetch', url: 'https://docs.example.com/a/b?token=abc' }, ['browsing', 'Reading a web page: docs.example.com']],
      [{ tool: 'WebFetch', url: 'not a url' }, ['browsing', 'Reading a web page']],
      [{ tool: 'Agent', description: 'Survey the repo', prompt: 'long private prompt' }, ['delegating', 'Delegating to a helper: Survey the repo']],
      [{ tool: 'Task' }, ['delegating', 'Delegating to a helper']],
      [{ tool: 'AskUserQuestion' }, ['waiting', 'Waiting on you: it has a question']],
      [{ tool: 'ExitPlanMode' }, ['waiting', 'Waiting on you: a plan to approve']],
      [{ tool: 'TodoWrite' }, ['working', 'Planning the next steps']],
      [{ tool: 'Skill', skill: 'pdf' }, ['working', 'Using a skill: pdf']],
      [{ tool: 'BashOutput' }, ['running', 'Checking a background command']],
      [{ tool: 'SomethingNew' }, ['working', 'Using a tool: SomethingNew']],
    ] as const) {
      expect(seen(call).slice(0, 2), call.tool).toEqual([...expected])
    }
  })

  test('only looking counts toward analyzing, and only queries and script runs leave a result', () => {
    const readOnly = ['Read', 'NotebookRead', 'Grep', 'Glob', 'LS', 'WebFetch', 'WebSearch']
    for (const tool of readOnly) expect(work({ tool }).isReadOnly, tool).toBe(true)
    for (const tool of ['Write', 'Edit', 'Bash', 'Agent', 'TodoWrite', 'mcp__snowflake__run']) expect(work({ tool }).isReadOnly, tool).toBe(false)
    expect(work({ tool: 'Bash', command: 'python x.py' }).isResult).toBe(true)
    expect(work({ tool: 'Bash', command: 'bq ls' }).isResult).toBe(true)
    expect(work({ tool: 'mcp__snowflake__run' }).isResult).toBe(true)
    expect(work({ tool: 'Bash', command: 'git status' }).isResult).toBe(false)
    expect(work({ tool: 'Write', file_path: 'a.py' }).isResult).toBe(false)
  })

  test('a label never carries a command line, a query or a file body', () => {
    const secret = 'hunter2-SECRET'
    const calls: (Record<string, unknown> & { tool: string })[] = [
      { tool: 'Bash', command: `snowsql -q "select * from users where pw = '${secret}'"` },
      { tool: 'Bash', command: `curl -H "Authorization: ${secret}" https://example.com` },
      { tool: 'Bash', command: `PASSWORD=${secret} python load.py --token ${secret}` },
      { tool: 'Write', file_path: 'load.py', content: `import snowflake.connector\npw = "${secret}"` },
      { tool: 'mcp__snowflake__run_query', sql: `select '${secret}' from t` },
      { tool: 'Grep', pattern: secret },
      { tool: 'Bash', command: `grep ${secret} notes.txt` },
      { tool: 'Bash', command: `echo ${secret}` },
      { tool: 'WebFetch', url: `https://example.com/?key=${secret}` },
      { tool: 'WebSearch', query: secret },
      { tool: 'Agent', description: 'Check it', prompt: secret },
    ]
    for (const call of calls) expect(classifyCall(call).label.includes(secret), call.tool).toBe(false)
  })

  test('a subject is one line and cut short', () => {
    expect(clip('a\nb\tc')).toBe('a b c')
    expect(clip('x'.repeat(100)).length).toBe(40)
    expect(clip('x'.repeat(100)).endsWith('…')).toBe(true)
    expect(work({ tool: 'Read', file_path: `/repo/${'n'.repeat(80)}.py` }).label.length).toBeLessThan(60)
  })
})

describe('a call still streaming', () => {
  test('a field is read once its closing quote has arrived', () => {
    expect(partialField('{"file_path": "/repo/a.py", "content": "impo', 'file_path')).toBe('/repo/a.py')
    expect(partialField('{"file_path": "/repo/a.p', 'file_path')).toBeUndefined()
    expect(partialField('{"command":"echo \\"hi\\" && ls","desc', 'command')).toBe('echo "hi" && ls')
    expect(partialField('{"file_path":"C:\\\\work\\\\a.py"', 'file_path')).toBe('C:\\work\\a.py')
    expect(partialField('', 'file_path')).toBeUndefined()
  })

  test('the call is known by its name first, then by its file or command', () => {
    const shown = (tool: string, json: string) => {
      const found = classifyPartial(tool, json)

      return [found.activity, found.label, badgesOf(found).join('+')]
    }
    expect(shown('Write', '')).toEqual(['writing', 'Writing a file', ''])
    expect(shown('Write', '{"file_path": "/repo/etl/load.py", "content": "import os\\n')).toEqual(['writing', 'Writing Python: load.py', 'python'])
    expect(shown('Write', '{"file_path": "/repo/etl/load.py", "content": "import os\\nimport snowflake.connector\\nconn')).toEqual([
      'writing',
      'Writing Python for Snowflake: load.py',
      'python+snowflake',
    ])
    expect(shown('Write', '{"file_path": "/repo/q.js", "content": "const { BigQuery } = require(\\"@google-cloud/bigquery\\")')).toEqual([
      'writing',
      'Writing JavaScript for BigQuery: q.js',
      'javascript+bigquery',
    ])
    expect(shown('Bash', '{"command": "bq query \\"select 1 from t\\"", "descr')).toEqual(['querying', 'Running SQL on BigQuery: bq query', 'sql+bigquery'])
    expect(shown('Bash', '{"command": "bq que')).toEqual(['running', 'Running a command', ''])
    expect(shown('Read', '{"file_path": "/repo/a.md"')).toEqual(['reading', 'Reading a.md', ''])
    expect(shown('mcp__snowflake__run_query', '{"sql": "select')).toEqual(['querying', 'Querying Snowflake: run query', 'snowflake'])
  })
})

describe('the activity', () => {
  const at = 10_000
  const read = work({ tool: 'Read', file_path: 'a.py' })
  const write = work({ tool: 'Write', file_path: 'report.py', content: 'x' })

  test('between turns: idle, done, oops, helpers', () => {
    expect(activityFor(IDLE, at)).toEqual({ activity: 'idle', label: 'Ready when you are', badges: [], isThinking: false })
    expect(activityFor({ ...IDLE, doneAt: at }, at + 1).activity).toBe('done')
    expect(activityFor({ ...IDLE, doneAt: at }, at + DONE_MS).activity).toBe('idle')
    expect(activityFor({ ...IDLE, oopsAt: at }, at + 1).label).toBe('Something went wrong')
    expect(activityFor({ ...IDLE, oopsAt: at }, at + OOPS_MS).activity).toBe('idle')
    expect(activityFor({ ...IDLE, helpers: 2 }, at).label).toBe('2 helpers still working')
    expect(activityFor({ ...IDLE, helpers: 1 }, at).label).toBe('1 helper still working')
    // Done shows first; the helpers after it.
    expect(activityFor({ ...IDLE, helpers: 1, doneAt: at }, at + 1).activity).toBe('done')
    expect(activityFor({ ...IDLE, helpers: 1, doneAt: at }, at + DONE_MS).activity).toBe('delegating')
  })

  test('in a turn: what the stream shows', () => {
    expect(activityFor(BUSY, at).label).toBe('Getting started')
    expect(activityFor({ ...BUSY, phase: { kind: 'thinking', at } }, at)).toEqual({ activity: 'thinking', label: 'Thinking', badges: [], isThinking: true })
    expect(activityFor({ ...BUSY, phase: { kind: 'answering', at } }, at)).toEqual({ activity: 'answering', label: 'Writing the answer', badges: [], isThinking: false })
    expect(activityFor({ ...BUSY, phase: { kind: 'preparing', at, work: write } }, at)).toEqual({
      activity: 'writing',
      label: 'Writing Python: report.py',
      badges: ['python'],
      isThinking: false,
    })
    expect(activityFor({ ...BUSY, helpers: 2 }, at).label).toBe('Delegating to 2 helpers')
  })

  test('a tool call is the activity while it runs, and for a moment after', () => {
    const running: Facts = { ...BUSY, phase: { kind: 'thinking', at }, call: { work: write, at: at + 100, isRunning: true } }
    expect(activityFor(running, at + 60_000).activity).toBe('writing')
    const ended: Facts = { ...running, call: { work: write, at: at + 100, isRunning: false } }
    // Nothing newer from the stream: the call stays.
    expect(activityFor(ended, at + 60_000).activity).toBe('writing')
    // The stream moved on, but the call began a moment ago.
    const thinking: Facts = { ...ended, phase: { kind: 'thinking', at: at + 200 } }
    expect(activityFor(thinking, at + 100 + STICKY_MS - 1).activity).toBe('writing')
    expect(activityFor(thinking, at + 100 + STICKY_MS).activity).toBe('thinking')
    expect(nextChange(thinking, at + 300)).toBe(at + 100 + STICKY_MS)
    expect(nextChange(running, at + 300)).toBeUndefined()
  })

  test('reading several things in a row, and thinking after it, is analyzing', () => {
    const reading = (streak: number): Facts => ({ ...BUSY, streak, call: { work: read, at, isRunning: true } })
    expect(activityFor(reading(ANALYZE_AFTER - 1), at)).toEqual({ activity: 'reading', label: 'Reading a.py', badges: [], isThinking: false })
    expect(activityFor(reading(ANALYZE_AFTER), at)).toEqual({ activity: 'analyzing', label: 'Analyzing: reading a.py', badges: [], isThinking: false })
    const after: Facts = { ...BUSY, streak: ANALYZE_AFTER, phase: { kind: 'thinking', at: at + STICKY_MS } }
    expect(activityFor(after, at + STICKY_MS)).toEqual({ activity: 'analyzing', label: 'Analyzing what it found', badges: [], isThinking: true })
    // The third read in a row is already analyzing while its input streams.
    const preparing: Facts = { ...BUSY, streak: ANALYZE_AFTER - 1, phase: { kind: 'preparing', at, work: read } }
    expect(activityFor(preparing, at).activity).toBe('analyzing')
    // A write in between is no streak.
    expect(activityFor({ ...BUSY, streak: 0, call: { work: write, at, isRunning: true } }, at).activity).toBe('writing')
  })

  test('thinking after a query or a script run is analyzing the results', () => {
    const f: Facts = { ...BUSY, hasResult: true, phase: { kind: 'thinking', at } }
    expect(activityFor(f, at)).toEqual({ activity: 'analyzing', label: 'Analyzing the results', badges: [], isThinking: true })
    expect(activityFor({ ...f, hasResult: false }, at).activity).toBe('thinking')
    // The answer is the answer, whatever came before.
    expect(activityFor({ ...f, phase: { kind: 'answering', at } }, at).activity).toBe('answering')
  })

  test('waiting wins over everything once the delay is past', () => {
    const f: Facts = { ...BUSY, call: { work: write, at, isRunning: true }, waiting: { since: at, label: 'Running a command: git push' } }
    expect(activityFor(f, at + WAIT_DELAY_MS - 1).activity).toBe('writing')
    expect(activityFor(f, at + WAIT_DELAY_MS)).toEqual({
      activity: 'waiting',
      label: 'Waiting for your OK (running a command: git push)',
      badges: [],
      isThinking: false,
    })
    expect(activityFor({ ...f, waiting: { since: at, label: 'Waiting on you: it has a question' } }, at + WAIT_DELAY_MS).label).toBe('Waiting on you: it has a question')
    expect(activityFor({ ...f, waiting: { since: at } }, at + WAIT_DELAY_MS).label).toBe('Waiting on you')
    expect(activityFor({ ...IDLE, waiting: { since: at } }, at + WAIT_DELAY_MS).activity).toBe('waiting')
    expect(nextChange(f, at)).toBe(at + WAIT_DELAY_MS)
  })

  test('delegating counts the helpers once there are several', () => {
    const agent = work({ tool: 'Agent', description: 'Survey the repo' })
    const f: Facts = { ...BUSY, call: { work: agent, at, isRunning: true }, helpers: 1 }
    expect(activityFor(f, at).label).toBe('Delegating to a helper: Survey the repo')
    expect(activityFor({ ...f, helpers: 3 }, at).label).toBe('Delegating to 3 helpers')
  })

  test('how a turn ends', () => {
    expect(endOf('answer', false)).toBe('done')
    expect(endOf('error', false)).toBe('oops')
    expect(endOf('refusal', false)).toBe('oops')
    expect(endOf('answer', true)).toBeUndefined()
    expect(endOf('aborted', false)).toBeUndefined()
  })

  test('only a change between two kinds of work waits', () => {
    expect(isUrgent('thinking', 'reading')).toBe(false)
    expect(isUrgent('writing', 'querying')).toBe(false)
    expect(isUrgent('reading', 'analyzing')).toBe(false)
    expect(isUrgent(undefined, 'thinking')).toBe(true)
    expect(isUrgent('working', 'thinking')).toBe(true)
    expect(isUrgent('idle', 'thinking')).toBe(true)
    expect(isUrgent('thinking', 'waiting')).toBe(true)
    expect(isUrgent('waiting', 'running')).toBe(true)
    expect(isUrgent('writing', 'done')).toBe(true)
    expect(isUrgent('writing', 'oops')).toBe(true)
  })

  test('the next change by time alone', () => {
    expect(nextChange(IDLE, at)).toBeUndefined()
    expect(nextChange({ ...IDLE, doneAt: at }, at + 1)).toBe(at + DONE_MS)
    expect(nextChange({ ...IDLE, oopsAt: at }, at + 1)).toBe(at + OOPS_MS)
    expect(nextChange({ ...IDLE, doneAt: at }, at + DONE_MS)).toBeUndefined()
    expect(nextChange({ ...BUSY, doneAt: at }, at + 1)).toBeUndefined()
  })

  test('the same thing to show is told from another', () => {
    const a = activityFor({ ...BUSY, phase: { kind: 'preparing', at, work: write } }, at)
    expect(isSameShown(a, { ...a, badges: [...a.badges] })).toBe(true)
    expect(isSameShown(a, { ...a, label: 'Writing Python: other.py' })).toBe(false)
    expect(isSameShown(a, { ...a, badges: ['python', 'snowflake'] })).toBe(false)
    expect(isSameShown(a, { ...a, isThinking: true })).toBe(false)
  })
})

describe('the thought bubble', () => {
  test('the memory keeps the end of the thinking', () => {
    expect(appendThought('abc', 'def')).toBe('abcdef')
    const long = appendThought('x'.repeat(TAIL_CHARS), 'END')
    expect(long.length).toBe(TAIL_CHARS)
    expect(long.endsWith('END')).toBe(true)
  })

  test('lines wrap at spaces and long words break', () => {
    expect(bubbleLines('I should check the schema before writing the query.', 20, 5)).toEqual(['I should check the', 'schema before', 'writing the query.'])
    expect(bubbleLines('abcdefghijklmnopqrstuvwxyz', 10, 5)).toEqual(['abcdefghij', 'klmnopqrst', 'uvwxyz'])
    expect(bubbleLines('a  b\t\tc', 20, 5)).toEqual(['a b c'])
    for (const line of bubbleLines('The quick brown fox jumps over the lazy dog again and again and again.', 12, 20)) {
      expect(columnsOf(line)).toBeLessThanOrEqual(12)
    }
  })

  test('only the last lines show, marked when earlier thinking was left out', () => {
    const lines = bubbleLines('one\ntwo\nthree\nfour\nfive', 20, 3)
    expect(lines).toEqual(['… three', 'four', 'five'])
    expect(bubbleLines('one\ntwo', 20, 3)).toEqual(['one', 'two'])
    // No room for the mark and a space: the mark takes the line's first characters.
    expect(bubbleLines('aaaa\nbbbbbbbbbb\ncccc', 10, 2)).toEqual(['…bbbbbbbb', 'cccc'])
    // Memory that is full was cut somewhere: its first line is marked too.
    const full = bubbleLines(`${'word '.repeat(TAIL_CHARS / 5)}`, 30, 100)
    expect(full[0]?.startsWith('…')).toBe(true)
  })

  test('blank lines and control characters are dropped', () => {
    expect(bubbleLines('First.\n\n\nSecond.\r\nThird.', 20, 5)).toEqual(['First.', 'Second.', 'Third.'])
    expect(bubbleLines('a\u0007b\u001b[31mc', 20, 5)).toEqual(['a b [31mc'])
    expect(bubbleLines('', 20, 5)).toEqual([])
    expect(bubbleLines('   \n  ', 20, 5)).toEqual([])
  })

  test('wide characters count two columns', () => {
    expect(columnsOf('abc')).toBe(3)
    expect(columnsOf('日本語')).toBe(6)
    expect(columnsOf('e\u0301')).toBe(1)
    expect(bubbleLines('日本語のテキストです', 8, 5)).toEqual(['日本語の', 'テキスト', 'です'])
  })

  test('a bubble with no room shows nothing', () => {
    expect(bubbleLines('some thinking', 3, 5)).toEqual([])
    expect(bubbleLines('some thinking', 20, 0)).toEqual([])
  })
})

describe('a background job', () => {
  const scripts = new Map<string, Database>()

  test('a command left running starts one, named by its description', () => {
    const started = jobStarted(
      'Bash',
      { command: 'TOKEN=sk-SECRET dbt build --select weekly', description: 'Build the weekly sales pipeline', timeout: 30 * 60_000 },
      { backgroundTaskId: 'bg1', stdout: 'PLANTED-STDOUT-SECRET' },
      scripts,
    )
    expect(started).toEqual({
      id: 'bg1',
      name: 'Build the weekly sales pipeline',
      detail: 'dbt build --select weekly',
      stopInMs: 30 * 60_000,
    })
    expect(started?.detail.includes('sk-SECRET')).toBe(false)
    expect(JSON.stringify(started).includes('PLANTED-STDOUT-SECRET')).toBe(false)
  })

  test('with no description the name is the short label, and a finished command is not a job', () => {
    expect(jobStarted('Bash', { command: 'python3 build.py' }, { backgroundTaskId: 'bg1' })?.name).toBe('Running Python: build.py')
    expect(jobStarted('PowerShell', { command: 'python build.py' }, { backgroundTaskId: 'bg2' })?.name).toBe('Running Python: build.py')
    expect(jobStarted('Bash', { command: 'python3 build.py', description: 'Build it' }, { backgroundTaskId: 'bg1', backgroundEndsWithFinalResponse: true })).toBeUndefined()
    expect(jobStarted('Bash', { command: 'python3 build.py', description: 'Build it' }, { stdout: 'done' })).toBeUndefined()
    expect(jobStarted('Bash', { command: 'python3 build.py' }, 'done')).toBeUndefined()
  })

  test('a monitor and a workflow start one, and a foreground workflow does not', () => {
    expect(jobStarted('Monitor', { description: 'Watch the load', command: 'dbt build', timeout_ms: 1000 }, { taskId: 'm1', timeoutMs: 5000 })).toEqual({
      id: 'm1',
      name: 'Watch the load',
      detail: 'dbt build',
      stopInMs: 5000,
    })
    expect(jobStarted('Monitor', { command: 'dbt build' }, { taskId: 'm2', persistent: true, timeoutMs: 5000 })?.stopInMs).toBeUndefined()
    expect(jobStarted('Monitor', {}, { taskId: 'm3' })?.name).toBe('Checking a background command')
    const flow = jobStarted('Workflow', {}, { status: 'async_launched', taskId: 'w1', workflowName: 'weekly sales', summary: 'Build the weekly sales pipeline', runId: 'run-1' })
    expect(flow).toEqual({ id: 'w1', name: 'weekly sales', detail: 'Build the weekly sales pipeline', runId: 'run-1' })
    expect(jobStarted('Workflow', {}, { status: 'remote_launched', taskId: 'w2', summary: 'Nightly load' })?.name).toBe('Nightly load')
    expect(jobStarted('Workflow', {}, { status: 'error', taskId: 'w3', workflowName: 'weekly sales' })).toBeUndefined()
  })

  test('a leading assignment is left out of the question, and the command is cut', () => {
    expect(commandForAsk('TOKEN=sk-SECRET PASSWORD="a b" dbt build')).toBe('dbt build')
    expect(commandForAsk("A='x y' B=2 python3 build.py")).toBe('python3 build.py')
    expect(commandForAsk('TOKEN=only-a-secret')).toBe('')
    expect(commandForAsk(`${'x'.repeat(ASK_CHARS + 20)}`).length).toBe(ASK_CHARS)
    expect(commandForAsk(`${'x'.repeat(ASK_CHARS + 20)}`).endsWith('…')).toBe(true)
  })

  test('what ends a job, and what an update says', () => {
    expect(jobStopped('TaskStop', { task_id: 'bg1' })).toBe('bg1')
    expect(jobStopped('TaskStop', { shell_id: 'sh1' })).toBe('sh1')
    expect(jobStopped('Bash', { task_id: 'bg1' })).toBeUndefined()
    expect(isJobOver('completed')).toBe(true)
    expect(isJobOver('failed')).toBe(true)
    expect(isJobOver('killed')).toBe(true)
    expect(isJobOver('running')).toBe(false)
    expect(isJobOver(undefined)).toBe(false)
    expect(noteOf('Loaded 3 of 12 tables\nPLANTED-STDOUT-SECRET')).toBe('Loaded 3 of 12 tables')
    expect(noteOf(`${'n'.repeat(UPDATE_CHARS + 10)}\nmore`).length).toBe(UPDATE_CHARS)
    expect(stepUpdate('Load the region totals', 2)).toBe('step 2 · Load the region totals')
    expect(stepUpdate(undefined, 0)).toBe('step 0')
    expect(stepUpdate('Just the agent', undefined)).toBe('Just the agent')
  })

  test('the question names the work, and the reply is a time left or none', () => {
    const prompt = estimatePrompt('Build the weekly sales pipeline', 'dbt build --select weekly')
    expect(prompt.includes('Build the weekly sales pipeline')).toBe(true)
    expect(prompt.includes('dbt build --select weekly')).toBe(true)
    expect(prompt.includes('{"minutes"')).toBe(true)
    expect(readEstimate('{"minutes":25,"rationale":"A weekly load of this size is usually about half an hour."}')).toEqual({
      minutes: 25,
      rationale: 'A weekly load of this size is usually about half an hour.',
    })
    expect(readEstimate('Sure. {"minutes": null, "rationale": "no idea"}')).toBe('none')
    expect(readEstimate('{"minutes": -1, "rationale": "done"}')).toBe('none')
    expect(readEstimate('{"minutes": "25", "rationale": "soon"}')).toBe('none')
    expect(readEstimate('not json')).toBe('none')
    const long = readEstimate(`{"minutes": 5, "rationale": "${'r'.repeat(RATIONALE_CHARS + 10)}"}`)
    expect(long).not.toBe('none')
    if (long !== 'none') expect(long.rationale.length).toBe(RATIONALE_CHARS)
  })

  test('an idle session with a job shows that job, and a helper still comes first', () => {
    const at = 1_000
    expect(activityFor({ ...IDLE, job: 'Build the weekly sales pipeline · about 25m left' }, at)).toEqual({
      activity: 'running',
      label: 'Build the weekly sales pipeline · about 25m left',
      badges: [],
      isThinking: false,
    })
    expect(activityFor({ ...IDLE, helpers: 1, job: 'Build the weekly sales pipeline · about 25m left' }, at).label).toBe('1 helper still working')
    expect(activityFor({ ...IDLE, doneAt: at, job: 'Build the weekly sales pipeline · about 25m left' }, at).label).toBe('Done')
    expect(activityFor(IDLE, at).label).toBe('Ready when you are')
  })
})
