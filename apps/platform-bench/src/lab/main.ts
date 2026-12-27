import { LabCli } from './cli/lab-cli.ts';

const interruptedCode = 130;

const cli = new LabCli((line) => {
  process.stdout.write(`${line}\n`);
});

const interrupt = (): void => {
  void cli.abort().finally(() => process.exit(interruptedCode));
};

process.on('SIGINT', interrupt);
process.on('SIGTERM', interrupt);
process.on('SIGHUP', interrupt);

try {
  process.exitCode = await cli.execute(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`${String(error)}\n`);
  process.exitCode = 1;
} finally {
  await cli.abort();
}
