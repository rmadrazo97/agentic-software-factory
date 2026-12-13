// Stands in for the CLI in the tests: answers by the word after "Reply:" in the request, and puts
// what it was started with into the plan's intent, so a test can read it.
import { readdirSync, readFileSync } from 'node:fs';

const argv = process.argv.slice(2);
if (argv[0] === '--version') {
  console.log('0.0.1 (made up)');
  process.exit(0);
}
const flag = (name) => argv[argv.indexOf(name) + 1];
const reply = /Reply: (\w+)/.exec(readFileSync(0, 'utf8'))?.[1];
const init = { type: 'system', subtype: 'init', tools: ['StructuredOutput'], mcp_servers: [], plugins: [] };
const started = {
  workFolder: readdirSync('.'),
  cwd: process.cwd(),
  turns: flag('--max-turns'),
  env: Object.keys(process.env).filter((k) => /CLAUDE|SECRET/.test(k)),
  settings: flag('--setting-sources'),
  tools: flag('--tools'),
  kit: readFileSync(flag('--append-system-prompt-file'), 'utf8').split('\n')[0],
};
const plan = {
  route: 'direct',
  title: 'A made-up plan',
  intent: JSON.stringify(started),
  acceptance: ['It works.'],
  questions: reply === 'asks' ? ['May a run edit the readme? [Yes]', 'Which days are you closed? [Mondays]'] : [],
  kind: 'small-feature',
  risk: 'low',
  ...(reply === 'assumes' ? { assumptions: ['The list has titles.', 'Mail goes to jo@example.com.'] } : {}),
  ...(reply === 'explains' ? { explain: { version: 1 } } : {}),
};
const result = { type: 'result', subtype: 'success', num_turns: 2, total_cost_usd: 0.01, structured_output: plan };
if (reply === 'limit') {
  Object.assign(result, { is_error: true, result: "You've hit your session limit", structured_output: undefined });
}
// Both fail with the model's own words in `result`: about a limit, and no limit of ours.
const said = 'The app shows your weekly limit and says: usage limit reached';
if (reply === 'turns') {
  Object.assign(result, { subtype: 'error_max_turns', is_error: true, result: said, structured_output: undefined });
}
if (reply === 'prose') Object.assign(result, { result: said, structured_output: undefined });
if (reply === 'server') init.mcp_servers = [{ name: 'my-notes' }];
if (reply === 'tool') init.tools.push('Bash');
if (reply === 'plugin')
  init.plugins = [
    { name: 'in-the-cli', path: 'builtin' },
    { name: 'my-plugin', path: '/home' },
  ];
if (reply === 'builtin') init.plugins = [{ name: 'in-the-cli', path: 'builtin' }];
if (reply === 'memory') init.memory_paths = { auto: '/home/memory/' };
if (reply === 'renamed') init.plugins = undefined;
if (reply === 'crash') console.error('no network');
// As the CLI: every event with --verbose, else the result alone.
else if (!argv.includes('--verbose')) console.log(JSON.stringify(result));
else console.log(JSON.stringify(reply === 'silent' ? [result] : [init, result]));
