// Reset the login password from the command line, e.g. inside the container:
//   docker exec -it moon-kanban node server/reset-password.js "my new password"
// Omit the password to be prompted for one.
import readline from 'node:readline/promises';
import { dbFile } from './config.js';
import { openDb } from './db.js';
import { createStore } from './store.js';
import { hashPassword, validateCredentials } from './auth.js';

const db = openDb(dbFile());
const store = createStore(db);
const user = store.firstUser();

if (!user) {
  console.log('No account exists yet — open Moon Kanban in your browser to create one.');
  process.exit(0);
}

let password = process.argv[2];
if (!password) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  password = await rl.question(`New password for "${user.username}": `);
  rl.close();
}

const problem = validateCredentials(user.username, password);
if (problem) {
  console.error(problem);
  process.exit(1);
}

store.setPasswordHash(user.id, await hashPassword(password));
store.deleteSessionsForUser(user.id);
db.close();
console.log(`Password for "${user.username}" was reset. All devices have been logged out.`);
