import { fileURLToPath } from 'node:url';
import { open } from './src/db.mjs';
import { createApp } from './src/app.mjs';
import { rulesBrain } from './src/rules.mjs';
import { claudeBrain, wantsClaude } from './src/claude.mjs';
import { toolbox } from './src/tools.mjs';

const { PORT = '4870', HOST = '127.0.0.1', AGENTFLOW_PASSWORD = '', AGENTFLOW_DATA } = process.env;
if (!/^(localhost|127\.0\.0\.1|::1)$/.test(HOST) && AGENTFLOW_PASSWORD.length < 12) { console.error('To open AgentFlow to other computers, set AGENTFLOW_PASSWORD to at least 12 characters.'); process.exit(1); }
const db = open(AGENTFLOW_DATA || fileURLToPath(new URL('./data/agentflow.db', import.meta.url)));
let brain = rulesBrain({ db }), brainProblem = null;
if (wantsClaude()) try { brain = await claudeBrain({ db, tools: () => toolbox(db) }); } catch (e) { brainProblem = 'Claude could not be started, so the built-in rules are running instead.'; console.error(e.message); }
const app = createApp({ db, brain, brainProblem, host: HOST, password: AGENTFLOW_PASSWORD });
app.server.listen(+PORT, HOST, () => console.log(`AgentFlow is at http://${HOST === '127.0.0.1' ? 'localhost' : HOST}:${PORT} (${brain.id === 'rules' ? 'built-in rules, no Claude key found' : brain.id})`));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, async () => { await app.close(); db.close(); process.exit(0); });
