import {
  EXPECTED_FIREBASE_PROJECT_ID,
  EXPECTED_FIRESTORE_DATABASE_ID,
  loadLocalEnvForServerDevelopment
} from '../src/services/firebase/serverConfig.ts';
import { runRankingsCleanupRecovery } from '../serverRuntime/rankingsCleanupRecovery.ts';

interface CliArgs {
  hackathonId?: string;
  limit?: number;
  maxTasks?: number;
  confirm: boolean;
  dryRun: boolean;
  projectId: string;
  databaseId: string;
  operatorId?: string;
  help: boolean;
}

function parseCliArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    confirm: false,
    dryRun: false,
    projectId: EXPECTED_FIREBASE_PROJECT_ID,
    databaseId: EXPECTED_FIRESTORE_DATABASE_ID,
    help: false
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      args.help = true;
    } else if (token === '--confirm') {
      args.confirm = true;
    } else if (token === '--dry-run') {
      args.dryRun = true;
    } else if (token === '--hackathon-id' && argv[i + 1]) {
      args.hackathonId = argv[++i];
    } else if (token.startsWith('--hackathon-id=')) {
      args.hackathonId = token.slice('--hackathon-id='.length);
    } else if (token === '--limit' && argv[i + 1]) {
      args.limit = Number(argv[++i]);
    } else if (token.startsWith('--limit=')) {
      args.limit = Number(token.slice('--limit='.length));
    } else if (token === '--max-tasks' && argv[i + 1]) {
      args.maxTasks = Number(argv[++i]);
    } else if (token.startsWith('--max-tasks=')) {
      args.maxTasks = Number(token.slice('--max-tasks='.length));
    } else if (token === '--operator' && argv[i + 1]) {
      args.operatorId = argv[++i];
    } else if (token.startsWith('--operator=')) {
      args.operatorId = token.slice('--operator='.length);
    } else if (token === '--project' && argv[i + 1]) {
      args.projectId = argv[++i];
    } else if (token.startsWith('--project=')) {
      args.projectId = token.slice('--project='.length);
    } else if (token === '--database' && argv[i + 1]) {
      args.databaseId = argv[++i];
    } else if (token.startsWith('--database=')) {
      args.databaseId = token.slice('--database='.length);
    }
  }

  return args;
}

function printUsage(): void {
  console.log(
    [
      'HACKMIND AI PRO — Server-Only Rankings Cleanup Recovery CLI (ADC)',
      '',
      'Usage:',
      '  npm run recover:rankings-cleanup -- [--hackathon-id <ID>] [--limit 1..400] [--max-tasks 1..50] [--dry-run | --confirm]',
      '',
      'Safety Guarantees:',
      `  - Target locked to project "${EXPECTED_FIREBASE_PROJECT_ID}" and database "${EXPECTED_FIRESTORE_DATABASE_ID}".`,
      '  - Dry-run is active by default unless --confirm is explicitly supplied.',
      '  - Uses Google Application Default Credentials (no service account JSON keys).',
      '  - Lease-locked per task against concurrent recovery execution.'
    ].join('\n')
  );
}

async function runCli(): Promise<void> {
  const cli = parseCliArgs(process.argv.slice(2));
  if (cli.help) {
    printUsage();
    return;
  }

  loadLocalEnvForServerDevelopment();

  const summary = await runRankingsCleanupRecovery({
    projectId: cli.projectId,
    databaseId: cli.databaseId,
    hackathonId: cli.hackathonId,
    limit: cli.limit,
    maxTasks: cli.maxTasks,
    confirm: cli.confirm,
    dryRun: cli.dryRun,
    operatorId: cli.operatorId
  });

  console.log(JSON.stringify(summary, null, 2));

  if (summary.outcomes.some((o) => o.status === 'failed')) {
    process.exitCode = 1;
  }
}

runCli().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[runRankingsCleanupRecovery] Failed: ${message}`);
  process.exitCode = 1;
});
